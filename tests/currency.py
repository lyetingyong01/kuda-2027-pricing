"""在 Chromium 中检验马币与人民币切换。运行 python tests/currency.py http://127.0.0.1:3000/"""

import argparse
from decimal import Decimal
import re
import shutil
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ORDERS = (("S", "bag", "1000"), ("M", "wrap", "2000"), ("L", "box", "500"))
FIELDS = {"shelf": "1000", "returns": "100", "label": "25", "repack": "35", "pickup": "43",
          "volume": "1.5", "age": "85", "days": "10"}


def compact(text):
    return re.sub(r"\s+", "", text)


def money(page, selector, expected):
    text = compact(page.locator(selector).inner_text())
    assert text == expected, f"{selector} 实际 {text}，应为 {expected}"


def check_width(page, width):
    assert page.evaluate("innerWidth") == width
    overflow = page.evaluate("""() => {
        const limit = document.documentElement.clientWidth;
        return Array.from(document.querySelectorAll(
            'html, body, header, #prices, #calculator, input, button, select, summary, table, #total'
        )).filter(el => {
            const b = el.getBoundingClientRect();
            return b.width && b.height && (b.right > limit + 1 || b.left < -1 ||
                (!el.matches('input,select') && el.scrollWidth > el.clientWidth + 1));
        }).map(el => el.id || el.tagName);
    }""")
    assert not overflow, f"{width}px 横向溢出 {overflow}"


def set_rate(page, value):
    field = page.locator("#exchange-rate")
    field.fill(value)
    field.blur()
    assert Decimal(field.input_value()) == Decimal(value)
    assert Decimal(page.locator("#summary-rate").input_value()) == Decimal(value)


def summary_rates(page, initial):
    top = page.locator("#exchange-rate")
    summary = page.locator("#summary-rate")
    for value in ("0", "-1", "100", "1.1234567", "1e1", ""):
        summary.fill(value)
        summary.blur()
        assert Decimal(summary.input_value()) == Decimal(top.input_value()) == initial
    summary.fill("1.61")
    summary.press("Enter")
    assert Decimal(top.input_value()) == Decimal("1.61")
    money(page, "#total", "¥7,177.78")
    summary.fill("1.59")
    summary.press("Escape")
    assert Decimal(summary.input_value()) == Decimal(top.input_value()) == Decimal("1.61")
    page.locator("#summary-restore").click()
    assert Decimal(summary.input_value()) == Decimal(top.input_value()) == initial


def check_tables(page):
    expected = (("0.96", "1.28", "1.60"), ("1.28", "1.60", "1.92"), ("1.44", "1.76", "2.08"),
                ("1.92", "2.24", "2.56"), ("2.88", "3.20", "3.52"))
    rows = page.locator("#packs tr")
    expect(rows).to_have_count(len(expected))
    for i, prices in enumerate(expected):
        cells = rows.nth(i).locator("td").all_inner_texts()[-3:]
        assert tuple(compact(cell).removeprefix("¥") for cell in cells) == prices, cells
    for section, prices in (("#tiers", ("免费", "¥1.60", "¥3.20", "¥8.00")),
                            ("#extras", ("免费", "¥0.16", "¥3.20", "¥0.24", "¥0.48",
                                         "¥0.80", "免费", "单独报价"))):
        cells = page.locator(section + " tr td:last-child").all_inner_texts()
        for expected, actual in zip(prices, cells, strict=True):
            assert expected in compact(actual), (expected, actual)
    print("通过人民币价目表  15 项出库价格、4 档仓储和 8 项服务")


def fill_orders(page):
    for i, (weight, pack, qty) in enumerate(ORDERS[1:], 1):
        page.locator("#add-order").click()
        row = page.locator(".order").nth(i)
        row.locator(".weight").select_option(weight)
        row.locator(".pack").select_option(pack)
        row.locator(".qty").fill(qty)
    for section in ("#services", "#storage"):
        if not page.locator(section).evaluate("el => el.open"):
            page.locator(section + " summary").click()
    for field, value in FIELDS.items():
        page.locator("#" + field).fill(value)
    page.locator("#days").blur()
    for i, (unit, subtotal) in enumerate((("1.28", "1,280.00"), ("1.76", "3,520.00"), ("3.52", "1,760.00"))):
        row = page.locator(".order").nth(i)
        assert compact(row.locator(".unit-price").inner_text()) == "¥" + unit
        assert compact(row.locator(".subtotal").inner_text()) == "¥" + subtotal
    for key, fee in (("outbound", "6,560.00"), ("shelf", "160.00"), ("returns", "320.00"),
                     ("other", "57.20"), ("storage", "36.00")):
        money(page, "#fee-" + key, "¥" + fee)
    for value in ("¥12.00", "¥24.00"):
        assert value in compact(page.locator("#breakdown").inner_text())
    money(page, "#total", "¥7,133.20")


def check_inputs(page):
    expect(page.locator(".order")).to_have_count(len(ORDERS))
    for i, values in enumerate(ORDERS):
        row = page.locator(".order").nth(i)
        for key, value in zip((".weight", ".pack", ".qty"), values, strict=True):
            expect(row.locator(key)).to_have_value(value)
    for field, value in FIELDS.items():
        expect(page.locator("#" + field)).to_have_value(value)


def check_quote(text):
    content = compact(text)
    assert re.search(r"1MYR[=＝≈]1\.60*CNY", content), content
    for fee in ("¥1.28", "¥1,280.00", "¥3,520.00", "¥1,760.00", "¥6,560.00",
                "¥160.00", "¥320.00", "¥12.00", "¥24.00", "¥36.00", "¥7,133.20"):
        assert fee in content, f"报价缺少 {fee}\n{text}"


def check_exports(page):
    page.locator("#copy").click()
    page.wait_for_function("async () => (await navigator.clipboard.readText()).includes('CNY')")
    check_quote(page.evaluate("navigator.clipboard.readText()"))
    page.evaluate("window.print = () => { window.printCalled = true }")
    page.locator("#print").click()
    page.wait_for_function("window.printCalled === true")
    pdf = page.pdf(format="A4", print_background=True)
    plain = subprocess.run(["pdftotext", "-layout", "-", "-"], input=pdf,
                           stdout=subprocess.PIPE, check=True).stdout.decode("utf-8")
    check_quote(plain)
    print("通过复制和打印  真实剪贴板及 A4 PDF 均含 CNY、汇率和完整报价")


def exercise(page, width):
    money(page, "#total", "RM800.00")
    check_width(page, width)
    page.locator("#currency-cny").click()
    rate = page.locator("#exchange-rate")
    expect(rate).to_be_visible()
    expect(page.locator("#currency-cny")).to_have_attribute("aria-pressed", "true")
    initial = Decimal(rate.input_value())
    assert initial > 0
    set_rate(page, "1.61")
    # 1.288 元的展示单价四舍五入到 1.29，但 1000 单应由 RM800 整体换算。
    money(page, ".unit-price", "¥1.29")
    money(page, "#total", "¥1,288.00")
    set_rate(page, "1.6")
    money(page, ".unit-price", "¥1.28")
    money(page, "#total", "¥1,280.00")
    if width == 1440:
        check_tables(page)
    check_width(page, width)
    fill_orders(page)
    check_width(page, width)
    if width == 1440:
        check_exports(page)
    page.locator("#currency-myr").click()
    check_inputs(page)
    money(page, "#total", "RM4,458.25")
    money(page, "#fee-storage", "RM22.50")
    assert "¥" not in page.locator("#prices").inner_text()
    check_width(page, width)
    page.locator("#currency-cny").click()
    check_inputs(page)
    assert Decimal(rate.input_value()) == Decimal("1.6")
    money(page, "#total", "¥7,133.20")
    page.locator("#toggle-currency").click()
    expect(page.locator("#currency-myr")).to_have_attribute("aria-pressed", "true")
    money(page, "#total", "RM4,458.25")
    page.locator("#toggle-currency").click()
    expect(page.locator("#currency-cny")).to_have_attribute("aria-pressed", "true")
    money(page, "#total", "¥7,133.20")
    set_rate(page, "1.59" if initial != Decimal("1.59") else "1.61")
    page.locator("#restore-rate").click()
    assert Decimal(rate.input_value()) == initial
    summary_rates(page, initial)
    check_inputs(page)
    check_width(page, width)
    print(f"通过 {width}px  汇率 1.6 合计 ¥7,133.20，切回 RM4,458.25，保留输入并可恢复默认汇率，无溢出")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    url = parser.parse_args().url
    errors, external = [], []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
        print(f"Chromium {browser.version}  {url}")
        for width in (1440, 375, 390):
            context = browser.new_context(viewport={"width": width, "height": 844}, locale="zh-CN",
                                          is_mobile=width < 600, has_touch=width < 600,
                                          permissions=["clipboard-read", "clipboard-write"])
            page = context.new_page()
            page.set_default_timeout(5000)
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.on("request", lambda req: external.append(req.url) if
                    urlsplit(req.url).netloc not in ("", urlsplit(url).netloc) else None)
            response = page.goto(url, timeout=30000)
            assert response and response.status == 200
            expect(page.locator("#currency-cny")).to_be_visible()
            page.evaluate("document.fonts.ready")
            exercise(page, width)
            assert 'currency=CNY' in page.url
            page.reload()
            expect(page.locator('#currency-cny')).to_have_attribute('aria-pressed', 'true')
            page.locator('#currency-myr').click()
            assert 'currency=' not in page.url
            money(page, "#total", "RM800.00")
            context.close()
        browser.close()
    assert not errors, errors
    assert not external, external
    print("通过汇率精度  RM0.80 按汇率 1.61 显示 ¥1.29，1000 单合计 ¥1,288.00，未累加单价舍入差额")


if __name__ == "__main__":
    main()
