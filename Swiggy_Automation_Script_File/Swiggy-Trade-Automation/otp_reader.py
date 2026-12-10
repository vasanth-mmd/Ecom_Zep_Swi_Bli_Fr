"""
otp_reader.py

Reads OTP from Outlook Desktop using pywin32 / COM.

Behavior:
    1. Connects to Outlook Desktop via COM (MAPI).
    2. Discovers all Inbox folders across configured accounts/stores,
       prioritizing the target account (e.g. trade@milkymist.com).
    3. Finds recent, matching OTP emails (received within max_age_sec or
       arriving in real-time during polling).
    4. Extracts 4-6 digit OTPs with precision (avoiding years/order IDs).
    5. Marks processed OTP emails as read and tracks their EntryIDs so they
       are never reused on retries.
    6. Polls Outlook every 2 seconds until an OTP is found or timeout occurs.

Supports:
    - Swiggy Instamart: 6-digit OTP (e.g., from no-reply@swiggy.in)
    - Zepto: 4-digit OTP
"""

import datetime
import logging
import re
import time

import pythoncom
import win32com.client 

import settings as app_settings


logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

OL_FOLDER_INBOX = 6
OL_MAIL_ITEM_CLASS = 43

POLL_INTERVAL_SEC = 2
DEFAULT_MAX_AGE_SEC = 600  # 10 minutes (matching Swiggy OTP validity)

# Track used Outlook mail EntryIDs to prevent reusing the same OTP across attempts
_USED_ENTRY_IDS = set()

# Regex patterns
OTP_PATTERN = re.compile(r"\b(\d{4,6})\b")

SPECIFIC_PATTERNS = [
    re.compile(
        r"(?:portal\s+is|otp\s+is|code\s+is|passcode\s+is|is)\s*[:\-]?\s*(\b\d{4,6}\b)",
        re.IGNORECASE,
    ),
    re.compile(
        r"(?:otp|verification\s+code|one[- ]time\s+(?:password|code)|passcode)\s*[:\-]?\s*(\b\d{4,6}\b)",
        re.IGNORECASE,
    ),
    re.compile(
        r"(\b\d{4,6}\b)\s+is\s+your\s+(?:login\s+)?(?:otp|code|verification|passcode)",
        re.IGNORECASE,
    ),
]


# ---------------------------------------------------------------------------
# OTP extraction
# ---------------------------------------------------------------------------

def _extract_otp_from_text(text: str) -> str | None:
    """
    Extract a 4-6 digit OTP from email text with contextual matching.
    """
    if not text:
        return None

    # 1. Check explicit contextual patterns (e.g., "Portal is: 785267", "OTP is: 123456")
    for pattern in SPECIFIC_PATTERNS:
        match = pattern.search(text)
        if match:
            val = match.group(1)
            # Skip likely 4-digit years unless explicitly in an OTP sentence
            if len(val) == 4 and val in ("2024", "2025", "2026", "2027", "2028"):
                continue
            return val

    # 2. Window search around OTP keywords
    lowered = text.lower()
    keyword_positions = [
        match.start()
        for match in re.finditer(
            r"otp|verification code|one[- ]time code|passcode|login otp",
            lowered,
        )
    ]

    if keyword_positions:
        for position in keyword_positions:
            window = text[max(0, position - 80): position + 200]

            # Prefer 6-digit (Swiggy) then 4-digit (Zepto)
            m6 = re.search(r"\b(\d{6})\b", window)
            if m6:
                return m6.group(1)

            m4 = re.search(r"\b(\d{4})\b", window)
            if m4:
                val = m4.group(1)
                if val not in ("2024", "2025", "2026", "2027", "2028"):
                    return val

    # 3. Fallback: look for 6-digit numbers in the body
    m6 = re.search(r"\b(\d{6})\b", text)
    if m6:
        return m6.group(1)

    return None


# ---------------------------------------------------------------------------
# Outlook inbox discovery
# ---------------------------------------------------------------------------

def _get_all_inboxes(target_account: str | None = None) -> list:
    """
    Return all Outlook Inbox folders across configured stores/accounts.

    Priority:
        1. target_account (e.g. trade@milkymist.com)
        2. Known accounts (e.g. vasanth@milkymist.com)
        3. default Outlook Inbox
        4. remaining Outlook stores
    """
    outlook = win32com.client.Dispatch("Outlook.Application")
    namespace = outlook.GetNamespace("MAPI")

    inboxes = []
    seen = set()

    targets = []
    if target_account:
        targets.append(target_account.lower().strip())
    targets.extend(["trade@milkymist.com", "vasanth@milkymist.com"])

    # 1. Search stores matching target accounts
    for store in namespace.Stores:
        try:
            display_name = getattr(store, "DisplayName", "") or ""
            store_name = display_name.lower()

            if any(target in store_name for target in targets):
                root = store.GetRootFolder()
                for folder in root.Folders:
                    folder_name = (getattr(folder, "Name", "") or "").lower()
                    if folder_name in ("inbox", "incoming"):
                        key = str(getattr(folder, "EntryID", display_name))
                        if key not in seen:
                            seen.add(key)
                            inboxes.append(folder)
                            logger.info("Found targeted Outlook inbox: %s", display_name)
        except Exception as err:
            logger.debug("Could not inspect Outlook store: %s", err)

    # 2. Add default Outlook Inbox
    try:
        default_inbox = namespace.GetDefaultFolder(OL_FOLDER_INBOX)
        key = str(getattr(default_inbox, "EntryID", "default"))
        if key not in seen:
            seen.add(key)
            inboxes.append(default_inbox)
    except Exception as err:
        logger.debug("Could not get default Outlook Inbox: %s", err)

    # 3. Add remaining stores
    for store in namespace.Stores:
        try:
            display_name = getattr(store, "DisplayName", "") or ""
            root = store.GetRootFolder()
            for folder in root.Folders:
                folder_name = (getattr(folder, "Name", "") or "").lower()
                if folder_name in ("inbox", "incoming"):
                    key = str(getattr(folder, "EntryID", display_name))
                    if key not in seen:
                        seen.add(key)
                        inboxes.append(folder)
        except Exception as err:
            logger.debug("Could not inspect remaining Outlook store: %s", err)

    return inboxes


# ---------------------------------------------------------------------------
# Mail filtering
# ---------------------------------------------------------------------------

def _mail_matches(item, sender_filter: str | None = None) -> bool:
    """
    Determine whether an Outlook mail item matches OTP email criteria.
    """
    try:
        if getattr(item, "Class", None) != OL_MAIL_ITEM_CLASS:
            return False

        sender = (
            getattr(item, "SenderEmailAddress", "")
            or getattr(item, "SenderName", "")
            or ""
        ).lower()

        subject = (getattr(item, "Subject", "") or "").lower()
        body = (getattr(item, "Body", "") or "").lower()
        combined = f"{sender} {subject} {body}"

        # Must match general OTP keywords
        otp_keywords = (
            "swiggy",
            "instamart",
            "zepto",
            "otp",
            "verification code",
            "passcode",
            "one-time",
            "login otp",
        )
        if not any(keyword in combined for keyword in otp_keywords):
            return False

        # Optional sender/service filter
        if sender_filter:
            sf = sender_filter.lower().strip()
            if sf in ("instamart", "swiggy"):
                if not ("swiggy" in combined or "instamart" in combined):
                    return False
            elif sf not in combined:
                return False

        return True

    except Exception:
        return False


# ---------------------------------------------------------------------------
# Main OTP function
# ---------------------------------------------------------------------------

def fetch_latest_otp(
    sender_filter: str | None = None,
    target_account: str | None = None,
    mark_as_read: bool = True,
    timeout_sec: int | None = None,
    max_age_sec: int = DEFAULT_MAX_AGE_SEC,
) -> str | None:
    """
    Poll Outlook Desktop via PyWin32 COM for a valid OTP email.

    Args:
        sender_filter:
            Optional substring to match (e.g. "instamart", "swiggy", "zepto").
        target_account:
            Optional target mailbox (e.g. "trade@milkymist.com").
        mark_as_read:
            Mark the OTP email as read after extracting it.
        timeout_sec:
            Maximum number of seconds to wait (defaults to OTP_WAIT_TIMEOUT_SEC or 60s).
        max_age_sec:
            Maximum age in seconds for an existing OTP email (default 600s / 10 mins).

    Returns:
        OTP string if found, None if timed out.
    """
    if timeout_sec is not None:
        wait_timeout = int(timeout_sec)
    else:
        wait_timeout = app_settings.get_int("OTP_WAIT_TIMEOUT_SEC", 60)

    if wait_timeout <= 0:
        wait_timeout = 60

    deadline = time.time() + wait_timeout

    # Initialize COM in this thread
    try:
        pythoncom.CoInitialize()
    except Exception as err:
        logger.error("CoInitialize failed: %s", err)
        return None

    try:
        inboxes = _get_all_inboxes(target_account)
        if not inboxes:
            logger.error("No Outlook Inbox found in Outlook Desktop.")
            return None

        logger.info(
            "Polling %d Outlook inbox(es) for OTP email (filter=%r, timeout=%ss)...",
            len(inboxes),
            sender_filter,
            wait_timeout,
        )

        while time.time() < deadline:
            candidates = []

            for inbox in inboxes:
                try:
                    items = inbox.Items
                    items.Sort("[ReceivedTime]", True)
                    item = items.GetFirst()

                    count = 0
                    while item is not None and count < 30:
                        count += 1
                        try:
                            entry_id = str(getattr(item, "EntryID", "") or "")

                            # Skip if this email was already consumed
                            if entry_id and entry_id in _USED_ENTRY_IDS:
                                item = items.GetNext()
                                continue

                            if _mail_matches(item, sender_filter):
                                recv_time = getattr(item, "ReceivedTime", None)

                                # Check age of email
                                if recv_time is not None:
                                    try:
                                        recv_naive = recv_time.replace(tzinfo=None)
                                        now_naive = datetime.datetime.now()
                                        age_seconds = (now_naive - recv_naive).total_seconds()
                                        if age_seconds > max_age_sec:
                                            # Emails older than max_age_sec are expired
                                            item = items.GetNext()
                                            continue
                                    except Exception:
                                        pass

                                body = getattr(item, "Body", "") or ""
                                otp = _extract_otp_from_text(body)

                                if otp:
                                    candidates.append(
                                        (
                                            recv_time,
                                            entry_id,
                                            otp,
                                            item,
                                            getattr(item, "Subject", ""),
                                        )
                                    )

                        except Exception:
                            pass

                        item = items.GetNext()

                except Exception as err:
                    logger.debug("Error reading Outlook inbox: %s", err)

            # If matching candidates found, select the newest one
            if candidates:
                # Sort newest received time first
                candidates.sort(
                    key=lambda c: (c[0] if c[0] is not None else ""),
                    reverse=True,
                )

                recv_time, entry_id, otp, item, subject = candidates[0]

                if entry_id:
                    _USED_ENTRY_IDS.add(entry_id)

                logger.info(
                    "NEW OTP found via Outlook Desktop: %s (Subject: %r, Received: %s)",
                    otp,
                    subject,
                    recv_time,
                )

                if mark_as_read:
                    try:
                        item.UnRead = False
                        item.Save()
                    except Exception as err:
                        logger.warning("Could not mark OTP email as read: %s", err)

                return otp

            # Sleep before next poll
            remaining = deadline - time.time()
            if remaining <= 0:
                break

            time.sleep(min(POLL_INTERVAL_SEC, remaining))

        logger.warning(
            "Timed out waiting for OTP email in Outlook Desktop after %ss",
            wait_timeout,
        )
        return None

    finally:
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass