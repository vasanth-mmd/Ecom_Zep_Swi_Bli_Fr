"""
Sheet      : City_Code_Mapping
Dimensions : 35 rows x 3 cols (values, trimmed)
Source     : Direct-Trade-Automation (Zepto).xlsx
"""
import datetime

SHEET_NAME = 'City_Code_Mapping'
ROW_COUNT = 35
COL_COUNT = 3

BLOCK_COUNT = 1

# ---- TABLE: columns A:C ----
TABLE_SCHEMA = [{'column': 'A', 'header': 'DC Code', 'type': 'str', 'formula': None},
 {'column': 'B', 'header': 'Vendor Code', 'type': 'str', 'formula': None},
 {'column': 'C', 'header': 'City', 'type': 'str', 'formula': None}]

TABLE_HEADERS = ['DC Code', 'Vendor Code', 'City']

TABLE_ROWS = [   # one list per row, same order as TABLE_HEADERS
    ['HAM5', '4O8VA', 'Ahmedabad'],
    ['HBL8', 'RN6XX', 'Bangalore'],
    ['HKA2', 'RN6XX', 'Bangalore'],
    ['HKA2', 'BN7IF', 'Bangalore'],
    ['HCI3', 'RN6XX', 'Bangalore'],
    ['HKR3', 'RN6XX', 'Bangalore'],
    ['HKR3', 'BN7IF', 'Bangalore'],
    ['HKA3', 'RN6XX', 'Bangalore'],
    ['HKA3', 'BN7IF', 'Bangalore'],
    ['HPN8', 'RN6XX', 'Bangalore'],
    ['HKR1', 'RN6XX', 'Bangalore'],
    ['HKR1', 'BN7IF', 'Bangalore'],
    ['HBL4', 'RN6XX', 'Bangalore'],
    ['HBL4', 'BN7IF', 'Bangalore'],
    ['HMA1', 'ZD4I1', 'Chennai'],
    ['HCI3', 'ZD4I1', 'Chennai'],
    ['HHY8', 'ZD4I1', 'Chennai'],
    ['HNR4', '8Z6N0', 'Delhi'],
    ['HHR6', '8Z6N0', 'Delhi'],
    ['HDL2', '8Z6N0', 'Delhi'],
    ['HHY8', 'VR9BR', 'Hyderabad'],
    ['HCC1', 'KBPMY', 'Kolkata'],
    ['HCC1', '56EQU', 'Kolkata'],
    ['HCC7', 'KBPMY', 'Kolkata'],
    ['HCC7', '56EQU', 'Kolkata'],
    ['HBO6', 'OMLOY', 'Mumbai'],
    ['HMH7', 'OMLOY', 'Mumbai'],
    ['HAD1', 'OMLOY', 'Mumbai'],
    ['HPN8', 'OMLOY', 'Mumbai'],
    ['HMV3', 'OMLOY', 'Mumbai'],
    ['HMH4', 'OMLOY', 'Mumbai'],
    ['UPN1', 'XY6VH', None],
    ['HPN8', 'XY6VH', None],
    ['UPN2', 'XY6VH', None],
]


def table_records():
    """Rows as list of dicts."""
    return [dict(zip(TABLE_HEADERS, r)) for r in TABLE_ROWS]
