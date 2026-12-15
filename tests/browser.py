"""在真实 Chromium 中验收计费页面。

需安装 Python Playwright、Chromium 和 Poppler 的 pdftotext。
示例：python tests/browser.py http://127.0.0.1:3000 --artifacts ../qa
"""

import argparse
from pathlib import Path
import re
import shutil
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


PACKS = ("own", "bag", "wrap", "column", "box")
RATES = {"S": (60, 80, 90, 120, 180), "M": (80, 100, 110, 140, 200),
         "L": (100, 120, 130, 160, 220)}
EXTRAS = ("shelf", "returns", "label", "repack", "pickup")
STORAGE = ("volume", "age", "days")
CASES = (("S", "bag", 1000), ("M", "wrap", 2000), ("L", "box", 500))


def amount(cents):
    """预期值直接用整数分格式化，独立于网页的计算函数。"""
    return f"{cents // 100:,}.{cents % 100:02d}"


def quoted(text):
    compact = re.sub(r"\s+", "", text)
    for item in ("KUDA", "2027", "快递袋", "气泡膜", "纸箱", "上架", "退货",
                 "贴标", "包装", "自提", "仓储", "预计"):
        assert item in compact, f"报价缺少 {item!r}\n{text}"
    for cents in (80000, 220000, 110000, 10000, 20000, 2250, 445825):
        value = amount(cents).replace(",", "")
        assert value in compact.replace(",", ""), f"报价缺少 {value}\n{text}"


def open_page(context, url, errors, requests):
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.on("request", lambda request: requests.append(request.url))
    response = page.goto(url, wait_until="load", timeout=30000)
    assert response and response.status == 200, f"HTTP {response.status if response else '?'}"
    assert urlsplit(page.url).netloc == urlsplit(url).netloc, page.url
    expect(page.locator("#prices")).to_be_visible()
    expect(page.locator("#calculator")).to_be_visible()
    expect(page.locator("#calculator .order")).to_have_count(1)
    page.evaluate("document.fonts.ready")
    return page


def order(page, index, weight, pack, qty):
    row = page.locator("#calculator .order").nth(index)
    row.locator("select.weight").select_option(weight)
    row.locator("select.pack").select_option(pack)
    row.locator("input.qty").fill(str(qty))
    unit = amount(RATES[weight][PACKS.index(pack)])
    expect(row.locator(".unit-price")).to_contain_text(unit)


def check_fee(page, name, cents):
    selector = "#total" if name == "total" else "#fee-" + name
    expect(page.locator(selector)).to_have_text(re.compile(
        r"^\s*RM\s*" + re.escape(amount(cents)) + r"\s*$"))


def toggle(page, opened=True):
    for section in ("services", "storage"):
        panel = page.locator("#" + section)
        if panel.evaluate("node => node.open") != opened:
            panel.locator("summary").click()
        expect(panel).to_have_js_property("open", opened)


def fill_fields(page, fields, values):
    for field, value in zip(fields, values, strict=True):
        page.locator("#" + field).fill(str(value))


def add_group(page, index):
    page.locator("#add-order").click()
    expect(page.locator("#calculator .order")).to_have_count(index + 1)
    order(page, index, *CASES[index])


def check_width(page, width):
    overflow = page.evaluate("""() => {
        const problems = [];
        const max = document.documentElement.clientWidth;
        for (const element of document.querySelectorAll(
            'html,body,#prices,#calculator,table,input,button,select,summary,#total')) {
            const rect = element.getBoundingClientRect();
            if (!rect.width || !rect.height) continue;
            if (rect.left < -1 || rect.right > max + 1 ||
                (!element.matches('input,select') && element.scrollWidth > element.clientWidth + 1)) {
                problems.push([element.id || element.tagName,
                    rect.left, rect.right, element.scrollWidth, element.clientWidth]);
            }
        }
        return problems;
    }""")
    assert not overflow, f"{width}px 横向溢出 {overflow}"


def desktop_layout(page):
    check_width(page, 1440)
    left, right = (page.locator(k).bounding_box() for k in ("#prices", "#calculator"))
    assert left["x"] + left["width"] <= right["x"] + 1, (left, right)
    assert abs(left["y"] - right["y"]) < 48, (left, right)
    fraction = left["width"] / (left["width"] + right["width"])
    assert 0.52 <= fraction <= 0.58, f"价格表宽度占比 {fraction:.2%}"
    print(f"通过 13  桌面 1440px 双栏 {fraction:.1%} / {1 - fraction:.1%}")


def published_prices(page):
    header = re.sub(r"\s+", "", page.locator("header").inner_text())
    for phrase in ("KUDA快马海外仓", "2027年收费标准", "马来西亚备货仓·电商一件代发",
                   "免费卸货", "首30天免仓储费", "不限商品件数"):
        assert phrase in header, phrase
    rows = page.locator("#packs tr")
    expect(rows).to_have_count(5)
    for i, pack in enumerate(("自备包材", "快递袋", "气泡膜", "气泡柱", "纸箱")):
        row = rows.nth(i)
        expect(row).to_contain_text(pack)
        cells = row.locator("td").all_inner_texts()[-3:]
        assert [c.replace("RM", "").strip() for c in cells] == [
            amount(RATES[key][i]) for key in ("S", "M", "L")
        ], (pack, cells)
    tiers = page.locator("#tiers tr").all_inner_texts()
    assert len(tiers) == 4 and all(
        rate in tiers[i] for i, rate in enumerate(("免费", "1.00", "2.00", "5.00"))
    ), tiers
    extras = page.locator("#extras tr").all_inner_texts()
    for label, value in (("卸货", "免费"), ("上架", "0.10"), ("退货", "2.00"), ("贴标", "0.15"),
                         ("换包装", "0.30"), ("退仓自提", "0.50"), ("多件", "免费"), ("组装", "单独报价")):
        assert any(label in row and value in row for row in extras), (label, value, extras)
    expect(page.locator("footer li")).to_have_count(7)
    print("通过价目  顶部说明、15 个出库价格、4 档仓储、8 项服务及页尾说明")


def mobile_layout(browser, url, width, errors, requests):
    context = browser.new_context(viewport={"width": width, "height": 844},
                                  is_mobile=True, has_touch=True, locale="zh-CN")
    page = open_page(context, url, errors, requests)
    assert page.evaluate("innerWidth") == width, "请检查手机 viewport 设置及页面宽度"
    check_width(page, width)
    left, right = (page.locator(k).bounding_box() for k in ("#prices", "#calculator"))
    assert (left["y"] + left["height"] <= right["y"] + 1 or
            right["y"] + right["height"] <= left["y"] + 1), (left, right)
    assert min(left["width"], right["width"]) > 0.8 * width, (left, right)
    add_group(page, 1)
    add_group(page, 2)
    toggle(page)
    fill_fields(page, EXTRAS, (1000, 100, 25, 35, 43))
    fill_fields(page, STORAGE, ("1.5", 85, 10))
    check_fee(page, "total", 445825)
    check_width(page, width)
    context.close()
    print(f"通过 12  手机 {width}px 初始及展开三组订单后均为上下布局，无横向溢出")


def copy_and_print(page, artifacts):
    toggle(page, opened=False)
    page.locator("#copy").click()
    page.wait_for_function("async () => (await navigator.clipboard.readText()).length > 0")
    clipboard = page.evaluate("navigator.clipboard.readText()")
    if artifacts:
        (artifacts / "clipboard.txt").write_text(clipboard, encoding="utf-8")
    quoted(clipboard)
    print("通过 10  实际读取剪贴板，核对三组订单、各项服务、仓储和总价")
    # 拦截系统对话框，确认按钮会调用打印，再用 Chromium 生成真实 A4 PDF。
    page.evaluate("window.print = () => { window.printCalled = true }")
    page.locator("#print").click()
    page.wait_for_function("window.printCalled === true")
    pdf = page.pdf(format="A4", print_background=True, display_header_footer=False)
    if artifacts:
        (artifacts / "quote.pdf").write_bytes(pdf)
    plain = subprocess.run(["pdftotext", "-layout", "-", "-"], input=pdf,
                           stdout=subprocess.PIPE, check=True).stdout.decode("utf-8")
    quoted(plain)
    assert "复制报价" not in plain, "打印页应去除操作按钮"
    print(f"通过 11  已触发打印并核对 A4 PDF 报价内容，共 {plain.count(chr(12))} 页")


def check_reset(page):
    page.locator("#reset").click()
    row = page.locator("#calculator .order")
    expect(row).to_have_count(1)
    expect(row.locator("select.weight")).to_have_value("S")
    expect(row.locator("select.pack")).to_have_value("bag")
    expect(row.locator("input.qty")).to_have_value("1000")
    for field in EXTRAS + STORAGE:
        assert float(page.locator("#" + field).input_value() or 0) == 0, field
    check_fee(page, "outbound", 80000)
    for field in ("shelf", "returns", "other", "storage"):
        check_fee(page, field, 0)
    check_fee(page, "total", 80000)
    print("通过 09  恢复一组 S 级快递袋 1000 单，其他输入与费用清零")


def invalid_inputs(page):
    toggle(page)
    for selector in (".order input.qty", *("#" + name for name in EXTRAS + STORAGE)):
        field = page.locator(selector)
        invalid = ["-3", "1e2", "abc"]
        if selector != "#volume":
            invalid.append("2.5")
        for value in invalid:
            field.fill("4")
            field.fill(value)
            field.blur()
            result = field.input_value()
            pattern = r"\d*(?:\.\d+)?" if selector == "#volume" else r"\d*"
            assert re.fullmatch(pattern, result), f"{selector} 接受无效值 {value!r} → {result!r}"
            assert "NaN" not in page.locator("#total").inner_text()
        field.fill("0")
    check_fee(page, "total", 0)
    print("通过校验  数量、天数及体积不接受负数、科学计数或字母，件数及天数不保留小数")


def calculator(page, artifacts):
    for idx, (weight, pack, _) in enumerate(CASES, start=1):
        order(page, 0, weight, pack, 1000)
        expected = (80000, 110000, 220000)[idx - 1]
        check_fee(page, "outbound", expected)
        check_fee(page, "total", expected)
        print(f"通过 {idx:02d}  {weight} 级 1000 单 RM {amount(expected)}")
    for weight, prices in RATES.items():
        for pack, cents in zip(PACKS, prices, strict=True):
            order(page, 0, weight, pack, 3)
            check_fee(page, "total", 3 * cents)
    print("通过费率  全部 15 组重量与包材组合的单价与合计")
    order(page, 0, "S", "bag", 0)
    toggle(page)
    for idx, (name, qty, expected) in enumerate((("shelf", 1000, 10000), ("returns", 100, 20000)), start=4):
        field = page.locator("#" + name)
        field.fill(str(qty))
        check_fee(page, name, expected)
        check_fee(page, "total", expected)
        print(f"通过 {idx:02d}  {'上架' if idx == 4 else '退货'} {qty} 件 RM {amount(expected)}")
        field.fill("0")
    for field, cents in (("label", 15), ("repack", 30), ("pickup", 50)):
        page.locator("#" + field).fill("17")
        check_fee(page, "other", 17 * cents)
        check_fee(page, "total", 17 * cents)
        page.locator("#" + field).fill("0")
    print("通过增值  逐项核对贴标、换包装和退仓自提")
    for days, charge in ((0, 0), (30, 0), (31, 1), (60, 30), (90, 60), (91, 62),
                         (180, 240), (181, 245), (200, 340)):
        fill_fields(page, STORAGE, (1, 0, days))
        check_fee(page, "storage", charge * 100)
        check_fee(page, "total", charge * 100)
    print("通过 06  仓储 1 CBM 已核对 9 个库龄点，200 天 RM 340.00")
    for volume, age, days, cents in ((1, 85, 10, 1500), (1, 30, 0, 0), (1, 179, 2, 700),
                                    ("0.33", 89, 2, 99), (2, 20, 180, 68000)):
        fill_fields(page, STORAGE, (volume, age, days))
        check_fee(page, "storage", cents)
        check_fee(page, "total", cents)
    print("通过 07  当前 85 天再存 10 天 RM 15.00，已核对跨档和小数体积")
    fill_fields(page, STORAGE, (0, 0, 0))
    order(page, 0, *CASES[0])
    add_group(page, 1)
    add_group(page, 2)
    check_fee(page, "outbound", 410000)
    check_fee(page, "total", 410000)
    fill_fields(page, EXTRAS, (1000, 100, 25, 35, 43))
    fill_fields(page, STORAGE, ("1.5", 85, 10))
    check_fee(page, "other", 3575)
    check_fee(page, "total", 445825)
    check_width(page, 1440)
    print("通过 08  三组出库合计 RM 4,100.00，含增值和仓储总计 RM 4,458.25")
    copy_and_print(page, artifacts)
    order(page, 1, "M", "wrap", 2500)
    check_fee(page, "outbound", 465000)
    page.locator(".order").nth(1).locator("button.remove-order").click()
    expect(page.locator("#calculator .order")).to_have_count(2)
    check_fee(page, "outbound", 190000)
    check_fee(page, "total", 225825)
    print("通过修改  独立修改后出库 RM 4,650.00，删除中间订单后出库 RM 1,900.00")
    check_reset(page)
    invalid_inputs(page)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument("--artifacts", type=Path, help="保存实际复制的报价和打印的 PDF")
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    errors, requests = [], []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
        print(f"Chromium {browser.version}  {args.url}")
        context = browser.new_context(viewport={"width": 1440, "height": 1000}, locale="zh-CN",
                                      permissions=["clipboard-read", "clipboard-write"])
        page = open_page(context, args.url, errors, requests)
        desktop_layout(page)
        published_prices(page)
        calculator(page, args.artifacts)
        context.close()
        for width in (375, 390):
            mobile_layout(browser, args.url, width, errors, requests)
        browser.close()
    assert not errors, errors
    external = {url for url in requests if url.startswith(("http:", "https:"))
                and urlsplit(url).netloc != urlsplit(args.url).netloc}
    assert not external, f"发现外部资源 {external}"
    print("通过资源  页面没有 JavaScript 异常或外部资源请求")


if __name__ == "__main__":
    main()
