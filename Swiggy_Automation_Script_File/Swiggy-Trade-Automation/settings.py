"""
settings.py

Fetches non-account configuration (IMAP credentials, Zepto URL,
headless flag, timeouts) from the "Settings" tab of the Google Sheet,
via the same Apps Script Web App used for account credentials.

Only APPSCRIPT_URL and APPSCRIPT_TOKEN remain hardcoded in config.py -
everything else lives in the sheet and is fetched here, once per run,
and cached in memory.

Settings sheet format (tab name: "Settings"):
    Key                     | Value
    ------------------------|----------------------------------
    ZEPTO_LOGIN_URL         | https://brands.zepto.co.in/login
    HEADLESS                | true
    OTP_WAIT_TIMEOUT_SEC    | 90
    OTP_PREFETCH_WAIT_SEC   | 15
    OTP_CONFIRM_DELAY_SEC   | 25
    OTP_MAX_ATTEMPTS        | 3

Note: OTP reading no longer uses IMAP - see otp_reader.py, which
drives the local Outlook Desktop app directly via COM (pywin32).
"""

import logging

import requests

from config import APPSCRIPT_URL, APPSCRIPT_TOKEN

logger = logging.getLogger(__name__)

REQUEST_TIMEOUT = (10, 60)  # (connect, read) - see sheets.py

_cache = None  # populated on first call, reused for the rest of the run


def _fetch():
    global _cache
    if _cache is not None:
        return _cache

    response = None
    try:
        response = requests.get(
            APPSCRIPT_URL,
            params={"token": APPSCRIPT_TOKEN},
            allow_redirects=True,
            timeout=REQUEST_TIMEOUT,
        )

        if "accounts.google.com" in response.url:
            logger.error(
                "Apps Script redirected while fetching settings to a Google login page (%s). Redeploy the web app and ensure 'Who has access' is set to 'Anyone'.",
                response.url,
            )
            _cache = {}
            return _cache

        response.raise_for_status()

        content_type = response.headers.get("content-type", "")
        if "json" not in content_type.lower():
            snippet = response.text[:500].replace("\n", " ").strip()
            logger.error(
                "Apps Script returned non-JSON settings response (status %s, content-type %s): %s",
                response.status_code,
                content_type or "unknown",
                snippet,
            )
            _cache = {}
            return _cache

        data = response.json()
    except (requests.RequestException, ValueError) as err:
        logger.error("Failed to fetch settings from sheet: %s", err)
        _cache = {}
        return _cache

    if not data.get("success"):
        logger.error("Apps Script error fetching settings: %s", data.get("message"))
        _cache = {}
        return _cache

    _cache = data.get("settings", {}) or {}
    return _cache


def get(key: str, default=None):
    """Get a single setting by key, as a string. Falls back to `default`
    if the key is missing from the sheet, so a missing optional setting
    doesn't crash the whole run."""
    value = _fetch().get(key)
    if value in (None, ""):
        return default
    return str(value)


def get_bool(key: str, default: bool = False) -> bool:
    value = get(key, None)
    if value is None:
        return default
    return value.strip().lower() in ("true", "1", "yes")


def get_int(key: str, default: int) -> int:
    value = get(key, None)
    if value is None:
        return default
    try:
        return int(value)
    except ValueError:
        logger.warning("Setting %s is not a valid int (%r), using default %s", key, value, default)
        return default


def require(key: str) -> str:
    """Like get(), but raises loudly if missing - use for settings the
    app genuinely can't run without (e.g. IMAP credentials)."""
    value = get(key, None)
    if value is None:
        raise RuntimeError(
            f"Missing required setting '{key}' in the Settings sheet tab. "
            f"Add a row: Key='{key}', Value=<the real value>."
        )
    return value
