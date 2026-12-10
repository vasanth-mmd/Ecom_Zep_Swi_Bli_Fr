"""
setup_outlook_session.py

Run this once (and again any time otp_reader_web.py reports the saved
session has expired):

    py setup_outlook_session.py

It opens a real, visible Chromium window at outlook.office.com. Log in
by hand - including any MFA/2FA prompt - the same way you would in
your normal browser. Once your inbox is on screen, come back to this
terminal and press Enter. The logged-in session (cookies + local
storage, NOT your password) is saved to:

    credentials/outlook_session.json

otp_reader_web.py reuses that file for every OTP poll afterwards, so
this is the only step that needs a human at the keyboard.
"""

import os

from playwright.sync_api import sync_playwright

from config import BASE_DIR

SESSION_PATH = os.path.join(BASE_DIR, "credentials", "outlook_session.json")


def main():
    os.makedirs(os.path.dirname(SESSION_PATH), exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=False)
        context = browser.new_context()
        page = context.new_page()
        target_url = "https://outlook.cloud.microsoft/mail/inbox"
        print(f"Navigating to {target_url} ...")
        page.goto(target_url, wait_until="domcontentloaded")

        print(
            "\n=======================================================\n"
            "Log into Outlook Web in the browser window that just opened\n"
            "(including any MFA/2FA prompt).\n"
            "Once your inbox (emails) is visible on screen, return here\n"
            "and press ENTER...\n"
            "=======================================================\n"
        )
        input()

        context.storage_state(path=SESSION_PATH)
        browser.close()

    print(f"\nSUCCESS: Saved logged-in Outlook session to {SESSION_PATH}")
    print("otp_reader_web.py will use this session automatically for reading OTPs.\n")



if __name__ == "__main__":
    main()
