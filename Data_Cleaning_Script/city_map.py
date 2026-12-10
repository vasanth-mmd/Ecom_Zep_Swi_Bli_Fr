"""
Sheet      : City_Map
Dimensions : 81 rows x 2 cols (values, trimmed)
Source     : Direct-Trade-Automation (Zepto).xlsx
"""
import datetime

SHEET_NAME = 'City_Map'
ROW_COUNT = 81
COL_COUNT = 2

BLOCK_COUNT = 1

# ---- TABLE: columns A:B ----
TABLE_SCHEMA = [{'column': 'A', 'header': 'Del Location', 'type': 'str', 'formula': None},
 {'column': 'B', 'header': 'City', 'type': 'str', 'formula': None}]

TABLE_HEADERS = ['Del Location', 'City']

TABLE_ROWS = [   # one list per row, same order as TABLE_HEADERS
    ['CHN-DRY-MH2-THIRUVALLUR', 'Chennai'],
    ['AHM-DRY-MH-KHEDA', 'AHMEDABAD'],
    ['MUM-DRY-MH-SHAKTI', 'Mumbai'],
    ['CHN-COLD-MH-PALAVAYAL', 'Chennai'],
    ['KOC-Cold-MH-Matsypuri', 'Kochi'],
    ['KTPL_BLR-COLD-FMCG-MH-NELAMANGLA', 'Bengaluru'],
    ['BLR-DRY-MH-SUMADHURA', 'Bengaluru'],
    ['BLR-MYLAPURA MH', 'Bengaluru'],
    ['BLR-Nelamangala-DRYMH', 'Bengaluru'],
    ['KTPL_HYD-COLD-MH-RAJABOLLARAM', 'Hyderabad'],
    ['HYD-DRY-MH2-KANDLAKOYA', 'Hyderabad'],
    ['KTPL_PUN-COLD-FMCG-MH-Perne', 'Pune'],
    ['BLR-DRY-MH-Sumadhura2', 'Bengaluru'],
    ['CHN-DRY MH', 'Chennai'],
    ['MUM-Cold-MH-Palava Usatane-FMCG', 'Mumbai'],
    ['KTPL_AHD-COLD-FMCG-MH-Haryala', 'AHMEDABAD'],
    ['KWPL_HYD-FRESH-MH-Patancheru', 'Hyderabad'],
    ['MUM-COLD-MH5', 'Mumbai'],
    ['HYD-FRESH MH', 'Hyderabad'],
    ['KWPL_HYD-FRESH-MH-Gundlapochampally', 'Hyderabad'],
    ['HYD-MH 3', 'Hyderabad'],
    ['MUM-DRY-MH3', 'Mumbai'],
    ['PUN-DRY-MH2-KOREGAON', 'Pune'],
    ['MUM-Cold-MH-Taloja Vavanje', 'Mumbai'],
    ['CHN-PONNERI_DRY_MH', 'Chennai'],
    ['BLR-COLD-MH', 'Bengaluru'],
    ['HYD-BDE-MH-YAMJAL', 'Hyderabad'],
    ['Viz IM1 Cold', 'Visakhapatnam'],
    ['AHM DHLY Cold', 'AHMEDABAD'],
    ['MUM IM4 COLD', 'MUMBAI'],
    ['MUM COLD FNV', 'MUMBAI'],
    ['CBE COLDSTAR', 'COIMBATORE'],
    ['Bangalore FNV2', 'Bengaluru'],
    ['CHE COLD IM2', 'CHENNAI'],
    ['Koc IM1 Cold', 'KOCHI'],
    ['POL FNV1 SG', 'Pollachi'],
    ['Mundka Coldstar', 'DELHI'],
    ['HYD FNV1 SG', 'HYDERABAD'],
    ['BLR FNV1 SG', 'Bengaluru'],
    ['Goa IM1 Cold', 'Goa'],
    ['BLR IM4', 'Bengaluru'],
    ['Chennai Fnv2', 'CHENNAI'],
    ['HYD FNV2 SG', 'HYDERABAD'],
    ['BHU COLDSTAR', 'BHUBANESWAR'],
    ['KOL FNV1 SG', 'KOLKATA'],
    ['BLR Coldstar', 'Bengaluru'],
    ['GOA IM1', 'Goa'],
    ['CBE Ecom', 'COIMBATORE'],
    ['Kolkata Ecom', 'KOLKATA'],
    ['HYD IM6 Cold', 'HYDERABAD'],
    ['Viz IM1', 'Visakhapatnam'],
    ['KOL IM2 COLD', 'KOLKATA'],
    ['CHE AMB IM2', 'CHENNAI'],
    ['BLR IM1', 'Bengaluru'],
    ['HYD IM1', 'HYDERABAD'],
    ['PUN Delhivery', 'PUNE'],
    ['NCR FnV', 'Delhi'],
    ['CHN ECOM', 'CHENNAI'],
    ['BLR IM2 COLD', 'Bengaluru'],
    ['KOH FNV1 SG', 'KOCHI'],
    ['CBE Ecom Cold', 'COIMBATORE'],
    ['HYD IM3 COLD', 'HYDERABAD'],
    ['PUN Coldstar2', 'PUNE'],
    ['PUNE FnV', 'PUNE'],
    ['BLR Ecom2', 'Bengaluru'],
    ['HYD IM5', 'HYDERABAD'],
    ['NOI IM1 Cold', 'NOIDA'],
    ['HYD Coldstar', 'HYDERABAD'],
    ['NGP COLDSTAR', 'NAGPUR'],
    ['AHM Delhivery', 'AHMEDABAD'],
    ['TVM FNV SG', 'Trivandrum'],
    ['Kolkata Cold', 'KOLKATA'],
    ['VJA FNV1 SG', 'Vijayawada'],
    ['BLR DHL', 'Bengaluru'],
    ['GGN TCI Cold', 'GURGAON'],
    ['HYD IM2', 'HYDERABAD'],
    ['IND COLDSTAR', 'INDORE'],
    ['KOL COLDSTAR 2', 'KOLKATA'],
    ['NOI IM1 Cold', 'NOIDA'],
    ['NAG IM1', 'NAGPUR'],
]


def table_records():
    """Rows as list of dicts."""
    return [dict(zip(TABLE_HEADERS, r)) for r in TABLE_ROWS]
