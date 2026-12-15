"""Run against npm run demo with MARKET_ID empty."""
import re
import shutil
from datetime import datetime, timezone
from playwright.sync_api import expect, sync_playwright

DEMO_TIME = datetime(2026, 12, 15, 12, 0, 1, tzinfo=timezone.utc)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1440, "height": 960})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.set_fixed_time(DEMO_TIME)
    page.goto("http://localhost:5173/")

    def click(name):
        page.get_by_role("button", name=name, exact=True).last.click()

    click("Use demo wallet")
    page.get_by_text("How settlement and refunds work").click()
    page.get_by_text("After 24 hours without settlement", exact=False).wait_for()
    page.locator("#amount").fill("0")
    assert page.get_by_role("button", name="Protect BTC").is_disabled()
    page.locator("#amount").fill("100")
    page.get_by_text("Max slippage").click()
    page.get_by_label("Slippage % (0–20)").fill("21")
    page.get_by_text("Set slippage between 0% and 20%.").wait_for()
    page.get_by_label("Slippage % (0–20)").fill("0")
    page.locator(".result b").first.wait_for()
    click("Protect BTC")
    page.locator(".feedback.success").get_by_text("Demo position opened", exact=False).wait_for()
    click("Dismiss")
    expect(page.locator(".feedback")).to_have_count(0)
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
    page.get_by_text("Capital at risk", exact=True).wait_for()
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
    page.close()

    # Freeze the quote window so orders in a group always share one expiry.
    for width in (1440, 375, 320):
        page = browser.new_page(viewport={"width": width, "height": 810})
        page.set_default_timeout(6000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.clock.set_fixed_time(DEMO_TIME)
        page.goto("http://localhost:5173/")

        def state():
            return page.evaluate("JSON.parse(localStorage.getItem('strikeline-local-1'))")

        def check_balances(locked, owed, fees, wallet):
            saved = state()
            pool = saved["pool"]
            for actual, expected in (
                (pool["locked"], locked), (pool["owed"], owed),
                (pool["fees"], fees), (saved["wallet"], wallet),
                (pool["cash"], 15000 - wallet),
            ):
                assert abs(actual - expected) < 1e-7, (actual, expected)

        click("Use demo wallet")
        click("Protect BTC")
        click("Trade")
        click("Predict")
        click("Above")
        click("Decrease strike")
        click("Decrease strike")
        click("Buy Above")
        trades = state()["trades"]
        assert len(trades) == 2 and trades[0]["strike"] == trades[1]["strike"]
        fees = sum(t["cost"] for t in trades)
        check_balances(200, 0, fees, 10000 - fees)
        click("Choose outcome")
        dialog = page.get_by_role("dialog")
        dialog.get_by_text("2 open positions", exact=False).wait_for()
        assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth")
        price = dialog.get_by_label("Closing price in USD")
        apply = dialog.get_by_role("button", name="Apply closing price")
        for bad in ("", "0", "-1", "1000000001", "1.23456789"):
            price.fill(bad)
            assert apply.is_disabled(), bad
        click("−5%")
        assert float(price.input_value()) < trades[0]["strike"]
        click("+5%")
        assert float(price.input_value()) > trades[0]["strike"]
        click("At strike")
        assert float(price.input_value()) == trades[0]["strike"]
        assert dialog.locator(".scenario-preview strong").first.inner_text() == "$100.00"
        click("Apply closing price")
        assert all(t["close"] == t["strike"] for t in state()["trades"])
        assert "No payout" in page.locator(".position").first.inner_text()
        check_balances(100, 100, fees, 10000 - fees)
        click("Redeem $100")
        check_balances(0, 0, fees, 10100 - fees)

        # A timeout must leave the prior win and redemption intact.
        for _ in range(2):
            click("Trade")
            click("Buy Above")
        open_trades = state()["trades"][:2]
        refunds = sum(t["cost"] for t in open_trades)
        click("Choose outcome")
        click("Simulate timeout")
        check_balances(refunds, refunds, fees, 10100 - fees - refunds)
        assert all(t["voided"] for t in state()["trades"][:2])
        page.reload()
        click("Use demo wallet")
        click("Portfolio")
        click("Ready")
        refund = page.get_by_role("button", name=re.compile(r"^Refund \$"))
        assert refund.count() == 2
        refund.first.click()
        remaining = open_trades[1]["cost"]
        check_balances(remaining, remaining, fees, 10100 - fees - remaining)
        refund.click()
        assert refund.count() == 0
        check_balances(0, 0, fees, 10100 - fees)
        click("History")
        assert page.get_by_text("Refunded", exact=True).count() == 2
        history = page.locator(".history-total")
        expect(history).to_contain_text("1 won · 1 lost · 2 refunded")
        expected = 100 - fees
        sign = "−" if expected < 0 else "+" if expected > 0 else ""
        expect(history.locator("strong")).to_have_text(f"{sign}${abs(expected):.2f}")
        picker = page.get_by_label("History asset")
        picker.select_option("ETH")
        expect(page.locator(".position")).to_have_count(0)
        expect(page.get_by_text("No positions in this view.")).to_be_visible()
        picker.select_option("BTC")
        expect(page.locator(".position")).to_have_count(4)
        assert page.evaluate("document.documentElement.scrollWidth") == width
        click("Leaderboard")
        assert page.locator(".board tbody tr td").nth(2).inner_text() == "2"
        click("Trade")
        click("Protect BTC")
        assert state()["trades"][0]["expiry"] > open_trades[0]["expiry"]
        # Another expiry for BTC stays open when the first one settles.
        click("Trade")
        click("4h")
        click("Predict")
        click("Range")
        click("Buy Range")
        click("Choose outcome")
        price.fill("47000.1234567")
        click("Apply closing price")
        separate, custom = state()["trades"][:2]
        assert custom["close"] == 47000.1234567
        assert "close" not in separate and separate["expiry"] != custom["expiry"]
        click("Choose outcome")
        click("At strike")
        payout = dialog.locator(".scenario-preview strong").first
        assert payout.inner_text() == "$0.00"
        price.fill(str(separate["upper"]))
        assert payout.inner_text() == "$100.00"
        click("Apply closing price")
        assert state()["trades"][0]["close"] == separate["upper"]
        assert page.evaluate("document.documentElement.scrollWidth") == width
        assert not errors, errors
        # Model other wallets using most of the global budget.
        page.evaluate("""() => localStorage.setItem("strikeline-local-1", JSON.stringify({
            pool: {cash: 1000, shares: 1000, locked: 498, owed: 0, fees: 0},
            wallet: 10000, balance: 100, trades: []
        }))""")
        page.reload()
        click("Use demo wallet")
        page.get_by_text("allows up to 2 more contracts", exact=False).wait_for()
        assert page.get_by_role("button", name="Protect BTC").is_disabled()
        page.locator("#amount").fill("2")
        expect(page.get_by_role("button", name="Protect BTC")).to_be_enabled()
        click("Vault")
        click("Withdraw")
        page.locator("#qty").fill("10")
        page.get_by_text("Reduce the withdrawal", exact=False).wait_for()
        assert page.get_by_role("button", name="Withdraw", exact=True).last.is_disabled()
        click("Use max")
        click("Withdraw")
        page.get_by_text("Demo withdrawal complete").wait_for()
        assert state()["pool"]["cash"] == 996
        click("Trade")
        page.get_by_text("allows up to 0 more contracts", exact=False).wait_for()
        assert not errors, errors
        page.close()
    browser.close()
    print("Desktop and mobile demo flows passed")
