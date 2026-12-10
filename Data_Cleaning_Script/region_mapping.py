"""
Sheet      : Region_Mapping
Dimensions : 39 rows x 2 cols (values, trimmed)
Source     : Direct-Trade-Automation (Zepto).xlsx
"""
import datetime

SHEET_NAME = 'Region_Mapping'
ROW_COUNT = 39
COL_COUNT = 2

BLOCK_COUNT = 1

# ---- TABLE: columns A:B ----
TABLE_SCHEMA = [{'column': 'A', 'header': 'City', 'type': 'str', 'formula': None},
 {'column': 'B', 'header': 'Region', 'type': 'str', 'formula': None}]

TABLE_HEADERS = ['City', 'Region']

TABLE_ROWS = [   # one list per row, same order as TABLE_HEADERS
    ['Bengaluru', 'South'],
    ['Bangalore', 'South'],
    ['Delhi', 'North'],
    ['Pune', 'West'],
    ['Visakhapatnam', 'South'],
    ['Chennai', 'South'],
    ['Hyderabad', 'South'],
    ['Coimbatore', 'South'],
    ['Noida', 'North'],
    ['Gurgaon', 'North'],
    ['Goa', 'West'],
    ['Kolkata', 'East'],
    ['Kochi', 'South'],
    ['Ahmedabad', 'West'],
    ['Ahemdabad', 'West'],
    ['Indore', 'West'],
    ['Sonipat', 'North'],
    ['Bhopal', 'North'],
    ['CENTRAL GOA', 'West'],
    ['MUMBAI', 'West'],
    ['Pollachi', 'South'],
    ['NAGPUR', 'West'],
    ['Vijayawada', 'South'],
    ['Trivandrum', 'South'],
    ['LUCKNOW', 'North'],
    ['BHUBANESWAR', 'East'],
    ['CHANDIGARH', 'North'],
    ['GUWAHATI', 'East'],
    ['Hapur', 'North'],
    ['THIRUVALLUR', 'South'],
    ['Ludhiana', 'North'],
    ['Rajpura', 'North'],
    ['Surat', 'West'],
    ['nashik', 'South'],
    ['Hubli', 'South'],
    ['Ghaziabad', 'North'],
    ['Jhajjar', 'North'],
    ['Patna', 'North'],
]


def table_records():
    """Rows as list of dicts."""
    return [dict(zip(TABLE_HEADERS, r)) for r in TABLE_ROWS]
