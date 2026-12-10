import os
# pyrefly: ignore [missing-import]

# pyrefly: ignore [missing-import]
from playwright.sync_api import sync_playwright
from download import (
    _dismiss_popup_if_present, _first_visible,
    PROMO_POPUP_MARKERS, REPORT_ISSUE_POPUP_MARKERS,
    PORTAL_SWITCHER_SELECTORS, SUPPLY_PORTAL_OPTION_SELECTORS,
    SUPPLY_PORTAL_MARKERS, BULK_DOWNLOAD_SELECTORS
)

session_file = os.path.join("logs", "session_trade_milkymist.com.json")
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(storage_state=session_file, viewport={"width": 1440, "height": 900})
    page = context.new_page()
    page.goto("https://partner.instamart.in/instamart/sales-insights", wait_until="domcontentloaded")
    page.wait_for_timeout(3000)

    # 1. Dismiss promo if present
    _dismiss_popup_if_present(page, PROMO_POPUP_MARKERS, "Brand Portal Promo")
    page.wait_for_timeout(1000)

    # 2. Switch to Supply Portal
    switcher, _ = _first_visible(page, PORTAL_SWITCHER_SELECTORS, 5000)
    if switcher:
        switcher.click()
        page.wait_for_timeout(500)
        option, _ = _first_visible(page, SUPPLY_PORTAL_OPTION_SELECTORS, 5000)
        if option:
            option.click()
            page.wait_for_timeout(4000)

    # 3. Dismiss Report an Issue if present
    _dismiss_popup_if_present(page, REPORT_ISSUE_POPUP_MARKERS, "Report an Issue")
    page.wait_for_timeout(1000)

    print("Current URL:", page.url)

    # 4. Click Bulk Download
    bulk_btn, _ = _first_visible(page, BULK_DOWNLOAD_SELECTORS, 5000)
    print("Bulk download found:", bool(bulk_btn))
    if bulk_btn:
        bulk_btn.click()
        page.wait_for_timeout(2000)

    # 5. Look for the modal
    modal_header, _ = _first_visible(page, ['text="Set Filters for Download"'], 5000)
    print("Modal header found:", bool(modal_header))

    # Locate the Date Range dropdown inside the modal
    # It sits inside the Set Filters for Download modal and has text "Last 30 Days" or "Last 60 Days" or "Last 7 Days"
    date_control = page.locator(
        'xpath=//*[contains(text(),"Set Filters for Download")]/ancestor::*[self::div or self::section][position()<=4]//*[contains(text(),"Last 30 Days") or contains(text(),"Last 7 Days") or contains(text(),"Last 60 Days")][last()]'
    )
    if not date_control.count():
        date_control = page.locator('xpath=//*[contains(text(),"Set Filters for Download")]/following::*[contains(text(),"Last 30 Days") or contains(text(),"Last 7 Days") or contains(text(),"Last 60 Days")][1]')

    print("Date control count:", date_control.count())
    if date_control.count():
        print("Date control tag:", date_control.evaluate("el => el.tagName"))
        print("Date control text:", date_control.inner_text())
        print("Date control box:", date_control.bounding_box())
        
        # Click the date control to open the dropdown
        date_control.click()
        page.wait_for_timeout(1000)

        # Look for 'Last 60 Days' in the opened dropdown menu
        opt_60 = page.locator('text="Last 60 Days"')
        print("Last 60 Days count:", opt_60.count())
        for i in range(opt_60.count()):
            node = opt_60.nth(i)
            print(f"  Option {i}: visible={node.is_visible()}, box={node.bounding_box()}, tag={node.evaluate('el => el.tagName')}")
            if node.is_visible() and node.bounding_box() and node.bounding_box()["y"] > 200:
                print(f"Clicking option {i}...")
                node.click()
                break

        page.wait_for_timeout(1000)
        print("Date control text AFTER selection:", date_control.inner_text())
        page.screenshot(path="logs/screenshots/scratch_set_filters_success.png")

    browser.close()
