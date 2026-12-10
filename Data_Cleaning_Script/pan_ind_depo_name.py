"""
Sheet      : pan_Ind_Depo_Name
Dimensions : 76 rows x 4 cols (values, trimmed)
Source     : Direct-Trade-Automation (Zepto).xlsx
"""
import datetime

SHEET_NAME = 'pan_Ind_Depo_Name'
ROW_COUNT = 76
COL_COUNT = 4

BLOCK_COUNT = 1

# ---- TABLE: columns A:D ----
TABLE_SCHEMA = [{'column': 'A', 'header': 'DEPOT_ID', 'type': 'str', 'formula': None},
 {'column': 'B', 'header': 'DEPO_NAME', 'type': 'str', 'formula': None},
 {'column': 'C', 'header': 'STATE', 'type': 'str', 'formula': None},
 {'column': 'D', 'header': 'City', 'type': 'str', 'formula': None}]

TABLE_HEADERS = ['DEPOT_ID', 'DEPO_NAME', 'STATE', 'City']

TABLE_ROWS = [   # one list per row, same order as TABLE_HEADERS
    ['BLRCSL', 'BLR Cold Star Depo - BLRCSL', 'KARNATAKA', 'Bangalore'],
    ['HOLHE', 'Theni Depo - HOLHE', 'TAMIL NADU', 'Theni'],
    ['CHNSLL', 'Snowman Chennai - CHNSLL', 'TAMIL NADU', 'Chennai'],
    ['ASRFF', 'Assam Depo - ASRFF', 'ASSAM', 'Assam'],
    ['APBLC', 'Snowman Vijayawada - APBLC', 'ANDHRA PRADESH', 'Vijayawada'],
    ['BLRSLL', 'Snowman Bangalore - BLRSLL', 'KARNATAKA', 'Bangalore'],
    ['MPGSE', 'Bhopal Depo', 'MADHYA PRADESH', 'Bhopal'],
    ['PEREXPO', 'HO - Export Warehouse', 'TAMIL NADU', 'Erode'],
    ['MHOJA', 'Nasik Depo - MHOJA', 'MAHARASTHRA', None],
    ['PBICY', 'Punjab Depo - PBICY', 'PUNJAB', 'Punjab'],
    ['GJRUE', 'Surat Depo - GJRUE', 'GUJARAT', 'Surat'],
    ['MHCHE', 'Chordia Depo', 'MAHARASTHRA', None],
    ['APSSM', 'Tirupati Depo - APSSM', 'ANDHRA PRADESH', 'Tirupati'],
    ['APAMF', 'Vijayawada Depo - APAMF', 'ANDHRA PRADESH', 'Vijayawada'],
    ['APSVF', 'Vizag Depo - APSVF', 'ANDHRA PRADESH', '     '],
    ['BLRPHY', 'Bangalore Depo - BLRPHY', 'KARNATAKA', 'Bangalore'],
    ['CHNCWI', 'Carryware Depo - CHNCWI', 'TAMIL NADU', 'Chennai'],
    ['CHNHCC', 'Hima Depo - CHNHCC', 'TAMIL NADU', 'Chennai'],
    ['CHNKSF', 'K Square Depo - CHNKSF', 'TAMIL NADU', 'Chennai'],
    ['DLGL', 'Delhi Depo - DLGL', 'DELHI', 'Delhi'],
    ['GOAPHY', 'Goa Depo - GOAPHY', 'GOA', 'Goa'],
    ['HOASA', 'Vellore Depo - HOASA', 'TAMIL NADU', 'Vellore'],
    ['HOATA', 'Tirunelveli Depo - HOATA', 'TAMIL NADU', 'Tirunelveli'],
    ['HOSBN', 'Madurai Depo - HOSBN', 'TAMIL NADU', 'Madurai'],
    ['HYDDE', 'Sudhiasha Depo - HYDDE', 'TELANGANA', None],
    ['HYDPHY', 'Hyderabad Depo - HYDPHY', 'TELANGANA', 'Hyderabad'],
    ['KLRERN', 'Ernakulam Depo - KLRERN', 'KERALA', 'Ernakulam'],
    ['MHBFT', 'Barakat Depo - MHBFT', 'MAHARASTHRA', None],
    ['MHPHY', 'Pune Depo - MHPHY', 'MAHARASTHRA', 'Pune'],
    ['MHTALO', 'Taloja Depo - MHTALO', 'MAHARASTHRA', 'Mumbai'],
    ['MPPHY', 'Indore Depo - MPPHY', 'MADHYA PRADESH', 'Indore'],
    ['PERPHY', 'HO - PERPHY', 'TAMIL NADU', 'Erode'],
    ['TVMPHY', 'Trivandram Depo - TVMPHY', 'KERALA', 'Trivandram'],
    ['WBPHY', 'Kolkata Depo - WBPHY', 'WEST BENGAL', 'Kolkata'],
    ['CHNSIP', 'Sunethra Depo', 'TAMIL NADU', 'Chennai'],
    ['MHLFF', 'Kolhapur Depo - MHLLF', 'MAHARASTHRA', None],
    ['WBBKCS', 'Siliguri Depo Fresh - WBBKCS', 'WEST BENGAL', None],
    ['WBBKDS', 'Siliguri Depo Dry - WBBKDS', 'WEST BENGAL', None],
    ['APSVA', 'Anathapur Depo - APSVA', 'TELANGANA', 'Anathapur'],
    ['GJVJI', 'Gujarat Depo - GJVJI', 'GUJARAT', 'Gujarat'],
    ['KLRFRO', 'Malappuram ICD Depo - KLRFRO', 'KERALA', None],
    ['KLRDEN', 'Cochin ICD Depo - KLRDEN', 'KERALA', 'Cochi'],
    ['CHNSAISH', 'Chn Saish Depo - CHNSAISH', 'TAMIL NADU', 'Chennai'],
    ['HODEV', 'Kumbakonam Depo - HODEV', 'TAMIL NADU', 'Kumbakonam'],
    ['ODSRA', 'Odisha Depo - ODSRA', 'ODISHA', None],
    ['HOSSS', 'Thiruvanamalai Depo - HOSSS', 'TAMIL NADU', 'Thiruvanamalai'],
    ['CHNCCG', 'Chn Chengalpattu Depo - CHNCCG', 'TAMIL NADU', 'Chengalpattu'],
    ['KLRKAN', 'Kannur ICD Depo - KLRKAN', 'KERALA', 'Kannur'],
    ['PBBNR', 'Banur Depo - PBBNR', 'PUNJAB', None],
    ['HOVVC', 'Cbe ICD Depo - HOVVC', 'TAMIL NADU', 'Coimbatore'],
    ['PLRMRC', 'Chithode Parlour - PLRMRC', 'TAMIL NADU', None],
    ['PLRAHE', 'Ashoknagar Parlour - PLRAHE', 'TAMIL NADU', None],
    ['PERPLR', 'HO Parlour - PERPLR', 'TAMIL NADU', 'Erode'],
    ['PLRSNE', 'Erode Parlour - PLRSNE', 'TAMIL NADU', ' '],
    ['KLRSIBI', 'Trivandram ICD Depo - KLRSIBI', 'KERALA', 'Trivandram'],
    ['APROE', 'Vizag Rohit Depo - APROE', 'ANDHRA PRADESH', None],
    ['MHTUL', 'Aurangabad Depo - MHTUL', 'MAHARASTHRA', None],
    ['HOTVR', 'Salem Depo - HOTVR', 'TAMIL NADU', 'Salem'],
    ['HOSKE', 'Trichy Depo - HOSKE', 'TAMIL NADU', 'Trichy'],
    ['BLRVFB', 'Blr Vardan Depo - BLRVFB', 'KARNATAKA', None],
    ['KLRKOZ', 'Kozhikode Frozen Depo - KLRKOZ', 'KERALA', 'Kozhikode'],
    ['APSPA', 'Nandyal Depo - APSPA', 'TELANGANA', None],
    ['KARSGV', 'Mangalore Depo - KARSGV', 'KARNATAKA', None],
    ['HOSLL', 'Snowman Cbe - HOSLL', 'TAMIL NADU', 'Coimbatore'],
    ['CHNMVA', 'Chn Madhavaram Depo - CHNMVA', 'TAMIL NADU', 'Chennai'],
    ['KARPXF', 'Hubli Depo - KARPXF', 'KARNATAKA', None],
    ['BLRNHA', 'Nakshatra Depo - BLRNHA', 'KARNATAKA', 'Bangalore'],
    ['APJYB', 'Tirupathi ICD Depo - APJYB', 'ANDHRA PRADESH', 'Tirupathi'],
    ['BLRFSI', 'Bangalore ICD Depo - BLRFSI', 'KARNATAKA', 'Bangalore'],
    ['APVIV', 'VIV Depo - APVIV', 'ANDHRA PRADESH', None],
    ['KLRMRM', 'Kannur Depo - KLRMRM', 'KERALA', 'kannur'],
    ['KLRPTS', 'Palakkad Depo - KLRPTS', 'KERALA', 'Palakkad'],
    ['UPMUE', 'Lucknow Depo - UPMUE', 'UTTAR PRADESH', 'Lucknow'],
    ['HYDME', 'Hyderabad Depo - HYDME', 'TELANGANA', 'Hyderabad'],
    ['HYDAW', 'Hyd Ajay Depo - HYDAW', 'TELANGANA', 'Hyderabad'],
]


def table_records():
    """Rows as list of dicts."""
    return [dict(zip(TABLE_HEADERS, r)) for r in TABLE_ROWS]
