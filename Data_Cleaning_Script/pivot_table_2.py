"""
Sheet      : Pivot Table 2
Dimensions : 41 rows x 4 cols (values, trimmed)
Source     : Direct-Trade-Automation (Zepto).xlsx
"""
import datetime

SHEET_NAME = 'Pivot Table 2'
ROW_COUNT = 41
COL_COUNT = 4

# Raw cell grid (values), row 1 = first sheet row.
GRID = [
    ['Del Location', '(Multiple Items)', None, None],
    ['Status', 'COMPLETED', None, None],
    [None, None, None, None],
    [None, None, '', None],
    ['PO Date', 'SKU Desc', 'SUM of Qty', 'SUM of GRN Quantity'],
    [datetime.datetime(2026, 7, 1, 12, 23), 'Milky Mist Skyr - 1 pc (100 g)', 900, 900],
    [datetime.datetime(2026, 7, 2, 12, 7), 'Milky Mist Skyr - 1 pc (100 g)', 1548, 1548],
    [datetime.datetime(2026, 7, 4, 12, 2), 'Milky Mist Skyr - 1 pc (100 g)', 396, 396],
    [datetime.datetime(2026, 7, 5, 12, 42), 'Milky Mist Skyr - 1 pc (100 g)', 1260, 1260],
    [datetime.datetime(2026, 7, 6, 13, 15), 'Milky Mist Skyr - 1 pc (100 g)', 1008, 1008],
    [datetime.datetime(2026, 7, 8, 12, 46), 'Milky Mist Skyr - 1 pc (100 g)', 900, 900],
    [datetime.datetime(2026, 7, 9, 12, 51), 'Milky Mist Skyr - 1 pc (100 g)', 1728, 1728],
    [datetime.datetime(2026, 7, 10, 12, 36), 'Milky Mist Skyr - 1 pc (100 g)', 540, 540],
    [datetime.datetime(2026, 7, 12, 12, 12), 'Milky Mist Skyr - 1 pc (100 g)', 1656, 1656],
    [datetime.datetime(2026, 7, 13, 12, 48), 'Milky Mist Skyr - 1 pc (100 g)', 1116, 1116],
    [datetime.datetime(2026, 7, 14, 12, 25), 'Milky Mist Skyr - 1 pc (100 g)', 216, 216],
    [datetime.datetime(2026, 7, 15, 12, 41), 'Milky Mist Skyr - 1 pc (100 g)', 648, 648],
    [datetime.datetime(2026, 7, 16, 12, 26), 'Milky Mist Skyr - 1 pc (100 g)', 2268, 1404],
    [datetime.datetime(2026, 7, 17, 12, 21), 'Milky Mist Skyr - 1 pc (100 g)', 252, 252],
    [datetime.datetime(2026, 7, 19, 12, 38), 'Milky Mist Skyr - 1 pc (100 g)', 864, 864],
    [datetime.datetime(2026, 7, 20, 12, 37), 'Milky Mist Skyr - 1 pc (100 g)', 1728, 1728],
    [datetime.datetime(2026, 7, 22, 12, 44), 'Milky Mist Skyr - 1 pc (100 g)', 252, 252],
    [datetime.datetime(2026, 7, 23, 12, 12), 'Milky Mist Skyr - 1 pc (100 g)', 1404, 1404],
    [datetime.datetime(2026, 7, 24, 12, 7), 'Milky Mist Skyr - 1 pc (100 g)', 1368, 1368],
    [datetime.datetime(2026, 7, 27, 12, 24), 'Milky Mist Skyr - 1 pc (100 g)', 1656, 1656],
    [datetime.datetime(2026, 7, 28, 12, 40), 'Milky Mist Skyr - 1 pc (100 g)', 540, 540],
    [datetime.datetime(2026, 7, 30, 12, 56), 'Milky Mist Skyr - 1 pc (100 g)', 720, 720],
    [datetime.datetime(2026, 7, 31, 12, 14), 'Milky Mist Skyr - 1 pc (100 g)', 1980, 1980],
    [datetime.datetime(2026, 8, 1, 12, 42), 'Milky Mist Skyr - 1 pc (100 g)', 36, 36],
    [datetime.datetime(2026, 8, 2, 12, 22), 'Milky Mist Skyr - 1 pc (100 g)', 108, 108],
    [datetime.datetime(2026, 8, 3, 12, 57), 'Milky Mist Skyr - 1 pc (100 g)', 1296, 1296],
    [datetime.datetime(2026, 8, 4, 12, 22), 'Milky Mist Skyr - 1 pc (100 g)', 1116, 1116],
    [datetime.datetime(2026, 8, 6, 12, 57), 'Milky Mist Skyr - 1 pc (100 g)', 900, 900],
    [datetime.datetime(2026, 8, 7, 11, 46), 'Milky Mist Skyr - 1 pc (100 g)', 1476, 1475],
    [datetime.datetime(2026, 8, 8, 12, 18), 'Milky Mist Skyr - 1 pc (100 g)', 900, 900],
    [datetime.datetime(2026, 8, 10, 11, 48), 'Milky Mist Skyr - 1 pc (100 g)', 1224, 1224],
    [datetime.datetime(2026, 8, 11, 12, 11), 'Milky Mist Skyr - 1 pc (100 g)', 1404, 1404],
    [datetime.datetime(2026, 8, 12, 13, 24), 'Milky Mist Skyr - 1 pc (100 g)', 1008, 1008],
    [datetime.datetime(2026, 8, 13, 13, 24), 'Milky Mist Skyr - 1 pc (100 g)', 324, 324],
    [datetime.datetime(2026, 8, 14, 12, 20), 'Milky Mist Skyr - 1 pc (100 g)', 1692, 1692],
    ['Grand Total', None, 36432, 35567],
]

