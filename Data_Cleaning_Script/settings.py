"""
Sheet      : Settings
Dimensions : 2 rows x 2 cols (values, trimmed)
Source     : Direct-Trade-Automation (Zepto).xlsx
"""
import datetime

SHEET_NAME = 'Settings'
ROW_COUNT = 2
COL_COUNT = 2

BLOCK_COUNT = 1

# ---- TABLE: columns A:B ----
TABLE_SCHEMA = [{'column': 'A', 'header': 'Key', 'type': 'str', 'formula': None},
 {'column': 'B', 'header': 'Value', 'type': 'str', 'formula': None}]

TABLE_HEADERS = ['Key', 'Value']

TABLE_ROWS = [   # one list per row, same order as TABLE_HEADERS
    ['DUMP_KEY_COLUMNS', 'PO No.,SKU'],
]


def table_records():
    """Rows as list of dicts."""
    return [dict(zip(TABLE_HEADERS, r)) for r in TABLE_ROWS]
