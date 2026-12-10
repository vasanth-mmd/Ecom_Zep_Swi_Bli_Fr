import os
# pyrefly: ignore [missing-import]
from playwright.sync_api import sync_playwright

session_file = os.path.join("logs", "session_trade_milkymist.com.json")
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(storage_state=session_file, viewport={"width": 1440, "height": 900})
    page = context.new_page()
    page.goto("https://partner.instamart.in/im-vendor/po-dashboard", wait_until="domcontentloaded")
    page.wait_for_timeout(3000)

    print("Page URL:", page.url)

    # Dismiss any popup if present
    for marker in ['text="Report an Issue"', 'text=/is now live!?/i']:
        m = page.locator(marker).first
        if m.count() and m.is_visible():
            page.keyboard.press("Escape")
            page.wait_for_timeout(500)

    # Click Bulk Download
    bulk_btn = page.locator('text="Bulk Download"').first
    print("Bulk download found:", bulk_btn.is_visible())
    bulk_btn.click()
    page.wait_for_timeout(1500)

    # Find the modal
    modal_title = page.locator('text="Set Filters for Download"').first
    print("Modal title visible:", modal_title.is_visible())

    # Find the date range trigger inside the modal
    # In the modal, find the element displaying the current date range
    trigger = page.locator(
        'xpath=//*[contains(text(),"Set Filters for Download")]/following::*[contains(text(),"Last 30 Days") or contains(text(),"Last 7 Days") or contains(text(),"Last 60 Days")][1]'
    )
    print("Trigger found count:", trigger.count())
    if trigger.count():
        print("Trigger initial text:", trigger.inner_text())
        print("Clicking trigger to open dropdown...")
        trigger.click()
        page.wait_for_timeout(800)

        # Find "Last 60 Days" option in the open menu
        opt = page.locator('xpath=//*[text()="Last 60 Days" or normalize-space()="Last 60 Days"]').last
        print("Option found count:", opt.count(), "visible:", opt.is_visible())
        if opt.count() and opt.is_visible():
            print("Clicking Last 60 Days...")
            opt.click()
            page.wait_for_timeout(800)

        print("Trigger text after selection:", trigger.inner_text())

        # Screenshot the result
        page.screenshot(path="logs/screenshots/scratch_dropdown_selected.png")
        print("Saved screenshot to logs/screenshots/scratch_dropdown_selected.png")

    browser.close()
