"""本机隔离测试环境专用，会新增发布和恢复记录。

从环境变量 KUDA_TEST_PASSWORD 读取临时管理员密码。
运行 python tests/admin.py http://127.0.0.1:3100
"""

import argparse
from decimal import Decimal
import os
import re
import secrets
import shutil
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def local_url(value):
    if not re.fullmatch(r"https?://(?:127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5}/?", value):
        raise argparse.ArgumentTypeError("改价测试仅可指定本机回环地址和端口，禁止指向生产站点。")
    return value.rstrip("/")


def new_context(browser, origin, width):
    ctx = browser.new_context(viewport={"width": width, "height": 900}, is_mobile=width < 600,
                              has_touch=width < 600, locale="zh-CN", service_workers="block")
    ctx.set_default_timeout(8000)
    ctx.route("**/*", lambda route: route.continue_() if
              route.request.url.startswith(origin + "/") else route.abort())
    return ctx


def prices(ctx, origin):
    response = ctx.request.get(origin + "/api/prices", max_redirects=0,
                               headers={"Cache-Control": "no-cache"})
    assert response.status == 200, f"获取价格失败，HTTP {response.status}"
    result = response.json()
    assert isinstance(result["version"], int) and isinstance(result["config"], dict)
    return result


def next_version(ctx, origin, previous):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        data = prices(ctx, origin)
        if data["version"] > previous:
            return data
        time.sleep(0.2)
    raise AssertionError(f"未发现高于 v{previous} 的已发布版本")


def layout(page, width):
    assert page.evaluate("innerWidth") == width
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{width}px 页面横向溢出"


def login(ctx, origin, password, width):
    page = ctx.new_page()
    page.goto(origin + "/admin")
    expect(page.locator("#password")).to_be_visible()
    layout(page, width)
    if urlsplit(page.url).netloc != urlsplit(origin).netloc:
        raise RuntimeError("管理页发生跨站跳转，已停止测试。")
    expect(page.locator("#login")).to_be_enabled()
    page.locator("#password").fill(password)
    page.locator("#login").click()
    expect(page.locator("#admin")).to_be_visible()
    expect(page.locator("#baseS")).to_be_visible()
    layout(page, width)
    return page


def logout(page):
    page.locator("#logout").click()
    expect(page.locator("#password")).to_be_visible()
    page.reload()
    expect(page.locator("#password")).to_be_visible()
    expect(page.locator("#login")).to_be_enabled()
    expect(page.locator("#admin")).to_be_hidden()


def rm(cents):
    return f"{cents // 100:,}.{cents % 100:02d}"


def verify_customer(page, config, first=False):
    # 保持打开的匿名客户页重新取得价格，并核对价目表和实际计算。
    page.bring_to_front()
    page.evaluate("""() => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
    }""")
    expect(page.locator("#price-status")).to_be_hidden(timeout=12000)
    unit = config["baseS"] + config["bag"]
    expect(page.locator(".unit-price")).to_contain_text(rm(unit), timeout=12000)
    expect(page.locator("#packs tr").first.locator("td").first).to_contain_text(rm(config["baseS"]))
    expect(page.locator("#tiers tr").nth(1)).to_contain_text(rm(config["rate2"]))
    expect(page.locator("#extras tr").nth(1)).to_contain_text(rm(config["shelf"]))
    if config["announcement"]:
        expect(page.locator("#announcement")).to_be_visible()
        expect(page.locator("#announcement")).to_have_text(config["announcement"])
    for selector in ("#services", "#storage"):
        if not page.locator(selector).evaluate("el => el.open"):
            page.locator(selector + " summary").click()
    for name, value in ((".qty", 1000), ("#shelf", 100), ("#volume", 1),
                        ("#age", config["freeDays"]), ("#days", 10)):
        if first:
            page.locator(name).fill(str(value))
        else:
            expect(page.locator(name)).to_have_value(str(value))
    outbound, shelf, storage = unit * 1000, config["shelf"] * 100, config["rate2"] * 10
    total = outbound + shelf + storage
    for key, cents in (("#fee-outbound", outbound), ("#fee-shelf", shelf),
                       ("#fee-storage", storage), ("#total", total)):
        expect(page.locator(key)).to_have_text(re.compile(r"RM\s*" + re.escape(rm(cents)) + "$"))
    layout(page, 390)
    print(f"匿名客户页已核对单价 RM {rm(unit)}，含上架和仓储合计 RM {rm(total)}")


def edit(admin, marker):
    admin.locator("#baseS").fill("0.61")
    expect(admin.locator("#preview tbody tr").first).to_contain_text("0.61")
    for tab, key, value in (("storage", "rate2", "1.25"), ("services", "shelf", "0.11"),
                            ("content", "announcement", marker)):
        admin.locator("#tab-" + tab).click()
        admin.locator("#" + key).fill(value)


def restore(admin, guest, origin, original, marker):
    latest = prices(guest, origin)
    initial = original["version"]
    if latest["version"] == initial:
        return
    if latest["config"]["announcement"] != marker:
        raise RuntimeError("检测到其他版本变动，已停止自动恢复。请核对隔离环境的版本历史。")
    admin.bring_to_front()
    admin.locator("#history").click()
    admin.locator(f'#versions button[data-restore="{initial}"]').click()
    admin.locator("#confirm-restore").click()
    restored = next_version(guest, origin, latest["version"])
    assert restored["config"] == original["config"], "恢复后配置与测试前不一致"
    print(f"已从历史恢复测试前最高版本 v{initial}，新版本 v{restored['version']} 全部字段一致")


def run(browser, origin, password):
    guest = new_context(browser, origin, 390)
    original = prices(guest, origin)
    config = original["config"]
    if config["baseS"] != 60 or config["freeDays"] <= 0 or config["end2"] < config["freeDays"] + 10:
        raise RuntimeError("本地数据不符合预期的测试起点，未修改。")
    customer = guest.new_page()
    customer.goto(origin + "/")
    verify_customer(customer, config, first=True)
    desktop = new_context(browser, origin, 1440)
    admin = login(desktop, origin, password, 1440)
    assert Decimal(admin.locator("#baseS").input_value()) == Decimal("0.60")
    marker = "本地验收 " + secrets.token_hex(5)
    edit(admin, marker)
    assert prices(guest, origin) == original, "草稿不应直接影响客户"
    try:
        admin.locator("#publish").click()
        published = next_version(guest, origin, original["version"])
        expected = dict(config, baseS=61, rate2=125, shelf=11, announcement=marker)
        assert published["config"] == expected, "发布字段与预期不一致"
        print(f"登录与发布通过，v{published['version']} 的四项修改已生效")
        verify_customer(customer, expected)
    finally:
        restore(admin, guest, origin, original, marker)
    verify_customer(customer, config)
    assert marker not in customer.locator("body").inner_text(), "页面仍有测试公告"
    logout(admin)
    desktop.close()
    mobile = new_context(browser, origin, 375)
    admin = login(mobile, origin, password, 375)
    assert Decimal(admin.locator("#baseS").input_value()) == Decimal("0.60")
    for tab in ("storage", "services", "content", "outbound"):
        admin.locator("#tab-" + tab).click()
        layout(admin, 375)
    admin.locator("#history").click()
    expect(admin.locator("#versions button[data-restore]").first).to_be_visible()
    layout(admin, 375)
    admin.locator("#close-history").click()
    logout(admin)
    mobile.close()
    guest.close()
    print("桌面、手机管理页以及独立客户页面通过，退出后刷新仍需登录")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", type=local_url)
    origin = parser.parse_args().origin
    password = os.environ.pop("KUDA_TEST_PASSWORD", "")
    if not password:
        parser.error("请通过环境变量 KUDA_TEST_PASSWORD 传入本地测试密码。")
    os.environ.pop("DEBUG", None)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
            run(browser, origin, password)
            browser.close()
    except Exception as exc:
        raise SystemExit(f"管理测试失败 {type(exc).__name__} {str(exc).replace(password, '[隐藏]')}") from None


if __name__ == "__main__":
    main()
