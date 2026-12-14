"""Run against npm run demo with MARKET_ID empty."""
import shutil
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1440, "height": 960})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("http://localhost:5173/")

    def click(name):
        page.get_by_role("button", name=name, exact=True).last.click()

    click("Use demo wallet")
    page.locator("#amount").fill("0")
    assert page.get_by_role("button", name="Protect BTC").is_disabled()
    page.locator("#amount").fill("100")
    page.get_by_text("Max slippage").click()
    page.get_by_label("Slippage % (0–20)").fill("21")
    page.get_by_text("Set slippage between 0% and 20%.").wait_for()
    page.get_by_label("Slippage % (0–20)").fill("0")
    page.locator(".result b").first.wait_for()
    click("Protect BTC")
    click("Open")
    click("Simulate expiry")
    click("Ready")
    click("Redeem $100")
    click("History")
    page.locator(".position").get_by_text("Redeemed", exact=True).wait_for()
    click("Leaderboard")
    score = page.locator(".board tbody tr")
    assert score.count() == 1
    assert score.locator("td").nth(2).inner_text() == "1"
    assert score.locator("td").last.inner_text().startswith("+")
    click("Vault")
    click("Deposit")
    click("Withdraw")
    page.locator("#qty").fill("5000")
    page.get_by_text("Amount exceeds your share balance.").wait_for()
    click("Use all")
    assert 0 < float(page.locator("#qty").input_value()) < 5000
    page.locator("#qty").fill("1")
    click("Withdraw")
    page.get_by_text("Demo withdrawal complete").wait_for()
    click("Trade")
    page.set_viewport_size({"width": 375, "height": 810})
    click("Predict")
    click("Range")
    click("Buy Range")
    page.get_by_text("BTC · Range", exact=False).wait_for()
    assert page.evaluate("document.documentElement.scrollWidth") == 375
    click("Leaderboard")
    assert score.locator("td").nth(2).inner_text() == "1"
    assert page.evaluate("document.documentElement.scrollWidth") == 375
    click("Vault")
    click("Withdraw")
    page.get_by_text("Withdrawing now", exact=False).wait_for()
    assert page.evaluate("document.documentElement.scrollWidth") == 375
    click("Trade")
    page.locator(".pair").click()
    click("Stellar")
    page.get_by_text("$0.1235", exact=False).first.wait_for()
    assert page.evaluate("document.documentElement.scrollWidth") == 375
    assert not errors, errors
    browser.close()
    print("Desktop and mobile demo flows passed")
