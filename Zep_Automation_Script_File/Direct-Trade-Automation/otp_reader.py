"""
otp_reader.py

Reads the OTP from the local Outlook Desktop app via COM automation
(pywin32), not IMAP or an API. This works because the machine running
this automation already has Outlook installed and signed into the
mailbox that receives Zepto's OTP emails - no OAuth app registration,
no Azure setup, no IMAP/basic-auth policy to fight with.

Requirements:
  - Outlook Desktop installed and configured with the target mailbox
    (Exchange, Microsoft 365, or otherwise - COM automation drives
    whatever Outlook itself is signed into).
  - Outlook does not need to be manually open first; COM will launch
    it if needed, but it must be launchable in the same interactive
    Windows session this script runs in (a headless service/session
    with no desktop will not work).
  - `pip install pywin32`
"""

import logging
import re
import time

import pythoncom
import win32com.client

import settings as app_settings

logger = logging.getLogger(__name__)

# Exactly 4 digits - matches the fixed-width OTP format Zepto sends.
OTP_PATTERN = re.compile(r"\b(\d{4})\b")

OL_FOLDER_INBOX = 6
OL_MAIL_ITEM_CLASS = 43


def _get_inbox():
    """Connects to the local Outlook Desktop app via COM and returns
    the default Inbox folder. Launches Outlook if it isn't running."""
    outlook = win32com.client.Dispatch("Outlook.Application")
    namespace = outlook.GetNamespace("MAPI")
    return namespace.GetDefaultFolder(OL_FOLDER_INBOX)


def _extract_otp_from_text(text: str):
    """
    Pull the 4-digit OTP out of an email body. Prefers digits that
    appear near the word "otp" / "code" / "verification" to avoid
    false positives from unrelated numbers (order IDs, phone numbers).
    """
    if not text:
        return None

    lowered = text.lower()
    keyword_positions = [
        m.start() for m in re.finditer(r"otp|verification code|one[- ]time code|passcode", lowered)
    ]

    if keyword_positions:
        for pos in keyword_positions:
            window = text[max(0, pos - 50): pos + 150]
            match = OTP_PATTERN.search(window)
            if match:
                return match.group(1)

    match = OTP_PATTERN.search(text)
    return match.group(1) if match else None


def _get_newest_unread(inbox):
    """
    Returns the newest unread mail item in the Inbox, or None if there
    isn't one. Sorts newest-first and returns on the first unread hit
    instead of scanning the whole folder.
    """
    items = inbox.Items
    items.Sort("[ReceivedTime]", True)  # True = descending, newest first

    item = items.GetFirst()
    while item is not None:
        try:
            if item.Class == OL_MAIL_ITEM_CLASS and item.UnRead:
                return item
        except Exception:
            pass
        item = items.GetNext()
    return None


def fetch_latest_otp(sender_filter: str = None, mark_as_read: bool = True):
    """
    Poll the Outlook Desktop Inbox for the newest unread email, extract
    a 4-digit OTP from it, and return that OTP.

    Flow:
      OTP email arrives -> Outlook Inbox receives it -> this reads the
      newest unread email -> extracts the 4-digit OTP -> returns it.

    Args:
        sender_filter: optional substring to match the sender address
                       (e.g. "zepto.co.in") to avoid grabbing an OTP
                       meant for a different service. Emails that don't
                       match are left unread and skipped.
        mark_as_read: mark the email read once its OTP has been read,
                      so the next poll doesn't return the same OTP
                      again. Defaults to True.

    Returns the OTP string, or None if nothing found before timeout.
    """
    wait_timeout = app_settings.get_int("OTP_WAIT_TIMEOUT_SEC", 90)
    deadline = time.time() + wait_timeout

    pythoncom.CoInitialize()
    try:
        try:
            inbox = _get_inbox()
        except Exception as err:
            logger.error("Failed to connect to Outlook Desktop via COM: %s", err)
            return None

        while time.time() < deadline:
            try:
                item = _get_newest_unread(inbox)
                if item is not None:
                    if sender_filter:
                        sender = (item.SenderEmailAddress or item.SenderName or "")
                        if sender_filter.lower() not in sender.lower():
                            item = None

                if item is not None:
                    otp = _extract_otp_from_text(item.Body)
                    if otp:
                        logger.info("OTP found via Outlook Desktop: %s", otp)
                        if mark_as_read:
                            try:  
                                item.UnRead = False
                                item.Save()
                            except Exception as err:
                                logger.warning("Could not mark OTP email as read: %s", err)
                        return otp

            except Exception as err:
                logger.error("Outlook COM error while polling for OTP: %s", err)

            time.sleep(5)

        logger.warning("Timed out waiting for OTP email after %s seconds", wait_timeout)
        return None
    finally:
        pythoncom.CoUninitialize()
