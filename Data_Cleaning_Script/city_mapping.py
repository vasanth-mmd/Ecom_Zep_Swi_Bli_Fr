"""
Sheet      : City_Mapping
Dimensions : 40 rows x 4 cols (values, trimmed)
Source     : Direct-Trade-Automation (Zepto).xlsx
"""
import datetime

SHEET_NAME = 'City_Mapping'
ROW_COUNT = 40
COL_COUNT = 4

BLOCK_COUNT = 1

# ---- TABLE: columns A:D ----
TABLE_SCHEMA = [{'column': 'A', 'header': 'Del Location', 'type': 'str', 'formula': None},
 {'column': 'B', 'header': 'City', 'type': 'str', 'formula': None},
 {'column': 'C', 'header': 'Depo', 'type': 'str', 'formula': None},
 {'column': 'D', 'header': 'State', 'type': 'str', 'formula': None}]

TABLE_HEADERS = ['Del Location', 'City', 'Depo', 'State']

TABLE_ROWS = [   # one list per row, same order as TABLE_HEADERS
    ['MUM-DRY-MH-SHAKTI', 'Mumbai', 'Taloja Depo', 'MAHARASTHRA'],
    ['MUM-Cold-MH-Palava Usatane-FMCG', 'Mumbai', 'Taloja Depo', 'MAHARASTHRA'],
    ['MUM-COLD-MH5', 'Mumbai', 'Taloja Depo', 'MAHARASTHRA'],
    ['MUM-DRY-MH3', 'Mumbai', 'Taloja Depo', 'MAHARASTHRA'],
    ['MUM-Cold-MH-Taloja Vavanje', 'Mumbai', 'Taloja Depo', 'MAHARASTHRA'],
    ['CHN-DRY-MH2-THIRUVALLUR', 'Chennai', 'Sunethra Depo - Chennai', 'TAMIL NADU'],
    ['CHN-COLD-MH-PALAVAYAL', 'Chennai', 'Sunethra Depo - Chennai', 'TAMIL NADU'],
    ['CHN-DRY MH', 'Chennai', 'Sunethra Depo - Chennai', 'TAMIL NADU'],
    ['CHN-PONNERI_DRY_MH', 'Chennai', 'Sunethra Depo', 'TAMIL NADU'],
    ['KWPL_HYD-FRESH-MH-Patancheru', 'Hyderabad', 'Sudhiksha Depo', 'TELANGANA'],
    ['KTPL_PUN-COLD-FMCG-MH-Perne', 'Pune', 'Pune Depo', 'MAHARASTHRA'],
    ['PUN-DRY-MH2-KOREGAON', 'Pune', 'Pune Depo', 'MAHARASTHRA'],
    ['KTPL_HYD-COLD-MH-RAJABOLLARAM', 'Hyderabad', 'Hyderabad Depo', 'TELANGANA'],
    ['HYD-DRY-MH2-KANDLAKOYA', 'Hyderabad', 'Hyderabad Depo', 'TELANGANA'],
    ['HYD-FRESH MH', 'Hyderabad', 'Hyderabad Depo', 'TELANGANA'],
    ['KWPL_HYD-FRESH-MH-Gundlapochampally', 'Hyderabad', 'Hyderabad Depo', 'TELANGANA'],
    ['HYD-MH 3', 'Hyderabad', 'Hyderabad Depo', 'TELANGANA'],
    ['HYD-BDE-MH-YAMJAL', 'Hyderabad', 'Hyderabad Depo', 'TELANGANA'],
    ['KTPL_BLR-COLD-FMCG-MH-NELAMANGLA', 'Bangalore', 'HO Depo', 'TAMIL NADU'],
    ['BLR-DRY-MH-SUMADHURA', 'Bangalore', 'HO Depo', 'TAMIL NADU'],
    ['BLR-MYLAPURA MH', 'Bangalore', 'HO Depo', 'TAMIL NADU'],
    ['BLR-Nelamangala-DRYMH', 'Bangalore', 'HO Depo', 'TAMIL NADU'],
    ['BLR-DRY-MH-Sumadhura2', 'Bangalore', 'HO Depo', 'TAMIL NADU'],
    ['BLR-COLD-MH', 'Bangalore', 'HO Depo', 'TAMIL NADU'],
    ['AHM-DRY-MH-KHEDA', 'Ahemdabad', 'Gujarat Depo', 'GUJARAT'],
    ['KTPL_AHD-COLD-FMCG-MH-Haryala', 'Ahemdabad', 'Gujarat Depo', 'GUJARAT'],
    ['KOC-Cold-MH-Matsypuri', 'Kochi', 'Deneha Depo', 'KERALA'],
    ['KIRA-Pudur_Hyd_MH_Dry', 'Hyderabad', 'Hyderabad Depo', 'TELANGANA'],
    ['KTPL-KOL-DRY-MH NEW', 'KOLKATA', None, None],
    ['KTPL-GGN_FMCG_COLD MH-TAJ NAGAR', 'GURGAON', None, None],
    ['KTPL_Noida-COLD-FMCG-MH-Dadri', 'NOIDA', None, None],
    ['JJR-DRY-MH-LUHARI', 'DELHI', None, None],
    ['KOL-COLD-MH-SANKRAIL', 'KOLKATA', None, None],
    ['KIRA_KOL-DRY-TCI1-MH', 'KOLKATA', None, None],
    ['FBD-DRY-MH', 'DELHI', None, None],
    ['KIRA-GUR-DRY-MH-Silani', 'GURGAON', None, None],
    ['MUM-COLD-MILK MH-VADPE_1', 'Mumbai', None, None],
    ['KTPL_Noida-COLD-FMCG-MH-Dadri', 'Noida', None, None],
    ['COI-DRY-MH-SULUR', 'Coimbatore', None, None],
]


def table_records():
    """Rows as list of dicts."""
    return [dict(zip(TABLE_HEADERS, r)) for r in TABLE_ROWS]
