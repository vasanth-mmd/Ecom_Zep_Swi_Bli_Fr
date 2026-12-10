"""
Build the "Data_Source" rows of the Swiggy and Zepto trade sheets from their raw "Dump_Data" tab.

Each trade's Google Sheet has a "Dump_Data" tab (the portal PO report, written by the
automation) and a "Data_Source" tab built from it with formulas. This script reproduces
those formulas in plain Python, so Data_Source can be built without the sheet, and lists
every PO line that did not map. The website runs the same rules (src/lib/dump-cleaner.ts)
on the same mapping files (mappings/<trade>/*.json) and shows the same issues on its
"Mapping Check" page.

ZEPTO - Direct-Trade-Automation sheet, Data_Source formulas (row n):
  A PO Number      =Dump_Data!A{n}                                  PO No.
  B Po Date        =VLOOKUP(A,Dump_Data!A:B,2,0)                    first PO Date of that PO
  C Month          =TEXT(B,"mmmm")                                  full month name
  D Po Expiry Date =VLOOKUP(A,Dump_Data!A:AA,27,0)                  first PO Expiry Date of that PO
  E City           =VLOOKUP(Dump_Data!G{n},City_Mapping!A:B,2,0)    Del Location -> City
  F SKU Code       =Dump_Data!I{n}                                  SKU (UUID)
  G SKU Name       =VLOOKUP(F,Dump_Data!I:K,3,0)                    first SKU Desc of that SKU
  H Category       =VLOOKUP(G,Category_Mapping!A:B,2,0)             SKU Name -> Category
  I PO Qty         =XLOOKUP(R,Dump_Data!AB{n},Dump_Data!T{n},1,0)   Qty (same row)
  J Po Value       =XLOOKUP(...Dump_Data!W{n}...)/10^5              Total Amount / 1,00,000 (lakhs)
  K PO Status      =XLOOKUP(...Dump_Data!C{n}...)                   Status (same row)
  L GRN Qty        =XLOOKUP(...Dump_Data!Z{n}...)                   GRN Quantity (same row)
  M GRN Value      =J/I*L
  N Trade          "ZEPTO"
  O Region         =VLOOKUP(E,Region_Mapping!A:B,2,0)               City -> Region
  P MMD Item Code  =VLOOKUP(F,Sku_Itemcode_Mapping!A:D,3,0)         SKU -> MMD Item Code
  Q MMD SKU name   =VLOOKUP(P,Sku_Itemcode_Mapping!C:D,2,0)         MMD Item Code -> MMD SKU name
  R Key            =CONCATENATE(A,F)

SWIGGY - Swiggy Trade Automation sheet, Data_Source formulas (row n):
  A PO Number      =Dump_Data!A{n}                                  PoNumber
  B Po Date        =VLOOKUP(A,Dump_Data!A:F,6,0)                    first PoCreatedAt of that PO
  C Month          =TEXT(B,"mmmm")
  D Po Expiry Date =VLOOKUP(A,Dump_Data!A:X,24,0)                   first PoExpiryDate of that PO
  E City           =VLOOKUP(Dump_Data!D{n},City_Map!A:B,2,0)        FacilityName -> City
  F SKU Code       =Dump_Data!L{n}                                  SkuCode
  G SKU Name       =VLOOKUP(F,Dump_Data!L:M,2,0)                    first SkuDescription of that SKU
  H Category       =VLOOKUP(G,Category_Mapping!A:B,2,0)             SKU Name -> Category
  I PO Qty         =XLOOKUP(R,Dump_Data!AD{n},Dump_Data!O{n},1,0)   OrderedQty (same row)
  J Po Value       =XLOOKUP(...Dump_Data!T{n}...)/10^5              PoLineValueWithTax / 1,00,000 (lakhs)
  K PO Status      =VLOOKUP(A,Dump_Data!A:H,8,0)                    first Status of that PO
  L GRN Qty        =XLOOKUP(...Dump_Data!P{n}...)                   ReceivedQty (same row)
  M GRN Value      =J/I*L
  N Trade          "Swiggy"
  O Region         =VLOOKUP(E,Region_Mapping!A:B,2,0)               City -> Region
  P MMD Item Code  =VLOOKUP(F,Sku_Itemcode_Mapping!A:C,3,0)         SkuCode -> MMD Item Code
  Q MMD SKU name   =VLOOKUP(F,Sku_Itemcode_Mapping!A:D,4,0)         SkuCode -> MMD SKU name
  R Key            =CONCATENATE(A,F)

Rules for both trades:
  - VLOOKUP exact match: upper/lower case and outer spaces ignored, the FIRST matching row
    wins, a match on an empty cell gives 0, a missing key gives #N/A.
  - "first ... of that PO / SKU" lookups scan Dump_Data in its own order, like the sheet.
  - One output row per PO + SKU: a line repeated in Dump_Data keeps its latest copy (the
    sheets' Data_Source counted such lines twice). Removed copies are listed.

Mappings - edit these files, then run the script again (the website reads the same files):
  mappings/zepto/city_mapping.json            Del Location  -> City
  mappings/zepto/category_mapping.json        SKU Name      -> Category
  mappings/zepto/region_mapping.json          City          -> Region
  mappings/zepto/sku_itemcode_mapping.json    SKU           -> MMD Item Code, MMD SKU name
  mappings/swiggy/city_map.json               FacilityName  -> City
  mappings/swiggy/category_mapping.json       SKU Name      -> Category
  mappings/swiggy/region_mapping.json         City          -> Region
  mappings/swiggy/sku_itemcode_mapping.json   SkuCode       -> MMD Item Code, MMD SKU name

Usage:
  py build_data_source.py                              both trades, Dump_Data read live from the Google Sheets
  py build_data_source.py --trade swiggy               one trade
  py build_data_source.py --trade zepto --input data   portal report .csv files in data/ (oldest first)
  py build_data_source.py --trade zepto --input a.csv b.csv
  py build_data_source.py --trade zepto --input "Direct-Trade-Automation (Zepto).xlsx"   (its Dump_Data tab)

Output: output/<Trade>_Data_Source.xlsx with the sheets
  Data_Source   the 18 cleaned columns
  Unmapped      one line per value to map: field, value, rows, POs, mapping file, row to add
  Issues        every PO line with a problem and which field(s) did not map
  Duplicates    repeated PO + SKU lines that were removed
"""
import argparse
import collections
import csv
import datetime
import glob
import io
import json
import os
import re
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
MAPPING_DIR = os.path.join(HERE, 'mappings')
OUT_DIR = os.path.join(HERE, 'output')

NA = '#N/A'
DIV0 = '#DIV/0!'
MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
          'August', 'September', 'October', 'November', 'December']
MONTH_ABBR = {m[:3].lower(): i + 1 for i, m in enumerate(MONTHS)}

HEADERS = ['PO Number', 'Po Date', 'Month', 'Po Expiry Date', 'City', 'SKU Code', 'SKU Name',
           'Category', 'PO Qty', 'Po Value', 'PO Status', 'GRN Qty', 'GRN Value', 'Trade',
           'Region', 'MMD Item Code', 'MMD SKU name', 'Key']

# Per trade: where Dump_Data lives, which Dump_Data columns feed Data_Source, and the
# two formula differences between the sheets. Keep in step with TRADE_RULES in
# src/lib/dump-cleaner.ts.
TRADES = {
    'zepto': {
        'label': 'Zepto',
        'trade_value': 'ZEPTO',
        'sheet_id': '1dXEg6SYvpADRy6xWFQuULfFelEsJe3bkQeSCZNHtNFw',
        'dump_gid': '943219720',
        'cols': {'po': 'PO No.', 'date': 'PO Date', 'status': 'Status', 'city_key': 'Del Location',
                 'sku': 'SKU', 'sku_desc': 'SKU Desc', 'qty': 'Qty', 'value': 'Total Amount',
                 'grn': 'GRN Quantity', 'expiry': 'PO Expiry Date'},
        'status_rule': 'same_row',        # K: this row's Status
        'mmd_name_rule': 'by_mmd_code',   # Q: VLOOKUP(MMD Item Code, Sku_Itemcode_Mapping!C:D)
        'files': {'city': 'city_mapping.json', 'category': 'category_mapping.json',
                  'region': 'region_mapping.json', 'sku': 'sku_itemcode_mapping.json'},
    },
    'swiggy': {
        'label': 'Swiggy',
        'trade_value': 'Swiggy',
        'sheet_id': '13QX1hkm1-MePcPYocFzU-27T2DSZHCW9Ae0BWsVmlZA',
        'dump_gid': '1729934727',
        'cols': {'po': 'PoNumber', 'date': 'PoCreatedAt', 'status': 'Status', 'city_key': 'FacilityName',
                 'sku': 'SkuCode', 'sku_desc': 'SkuDescription', 'qty': 'OrderedQty',
                 'value': 'PoLineValueWithTax', 'grn': 'ReceivedQty', 'expiry': 'PoExpiryDate'},
        'status_rule': 'first_of_po',     # K: first Status of that PO
        'mmd_name_rule': 'by_sku',        # Q: VLOOKUP(SkuCode, Sku_Itemcode_Mapping!A:D, 4)
        'files': {'city': 'city_map.json', 'category': 'category_mapping.json',
                  'region': 'region_mapping.json', 'sku': 'sku_itemcode_mapping.json'},
    },
}


# ---------------------------------------------------------------- spreadsheet semantics

def is_blank(v):
    return v is None or (isinstance(v, str) and v.strip() == '')


def as_text(v):
    """How CONCATENATE (and a lookup key) renders a cell."""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return '' if v is None else str(v).strip()


def lookup_key(v):
    return as_text(v).lower()


def cell(v):
    """A reference that lands on an empty cell returns 0."""
    return 0 if is_blank(v) else v


def to_number(v):
    if isinstance(v, (int, float)):
        return v
    s = '' if v is None else str(v).strip().replace(',', '')
    if not s:
        return 0
    try:
        n = float(s)
    except ValueError:
        return 0
    return int(n) if n.is_integer() and 'e' not in s.lower() and '.' not in s else n


class Lookup:
    """VLOOKUP(x, range, col, 0): first match wins, missing -> #N/A."""

    def __init__(self, rows, key_col, value_col):
        self._map = {}
        for r in rows:
            if len(r) <= max(key_col, value_col) or is_blank(r[key_col]):
                continue
            self._map.setdefault(lookup_key(r[key_col]), r[value_col])

    def __call__(self, value):
        if is_blank(value) or value == NA:
            return NA
        k = lookup_key(value)
        return cell(self._map[k]) if k in self._map else NA


# ---------------------------------------------------------------- dates

NUMERIC_DATE = re.compile(r'^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b')


def _ymd(y, m, d):
    try:
        return datetime.date(y, m, d) if y >= 1900 else None
    except ValueError:
        return None


def detect_month_first(values):
    """Whether NN-NN-YYYY dates in a column are month first (a part above 12 can only be a day)."""
    month_first = day_first = 0
    for v in values:
        if not isinstance(v, str):
            continue
        m = NUMERIC_DATE.match(v.strip())
        if not m:
            continue
        a, b = int(m[1]), int(m[2])
        if a > 12 >= b:
            day_first += 1
        elif b > 12 >= a:
            month_first += 1
    return month_first >= day_first


def parse_date(v, month_first):
    """Calendar date of a Dump_Data date cell, or None."""
    if isinstance(v, datetime.datetime):
        return v.date()
    if isinstance(v, datetime.date):
        return v
    if isinstance(v, (int, float)):
        if 20000 < v < 80000:   # spreadsheet serial day
            return datetime.date(1899, 12, 30) + datetime.timedelta(days=int(v))
        return None
    s = '' if v is None else str(v).strip()
    if not s:
        return None
    m = re.match(r'^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b', s)
    if m:
        return _ymd(int(m[1]), int(m[2]), int(m[3]))
    m = re.match(r'^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]+(\d{4})\b', s)
    if m:
        mon = MONTH_ABBR.get(m[2][:3].lower())
        return _ymd(int(m[3]), mon, int(m[1])) if mon else None
    m = re.match(r'^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b', s)
    if m:
        mon = MONTH_ABBR.get(m[1][:3].lower())
        return _ymd(int(m[3]), mon, int(m[2])) if mon else None
    m = NUMERIC_DATE.match(s)
    if m:
        a, b, y = int(m[1]), int(m[2]), int(m[3])
        if a > 12:
            return _ymd(y, b, a)
        if b > 12:
            return _ymd(y, a, b)
        return _ymd(y, a, b) if month_first else _ymd(y, b, a)
    return None


# ---------------------------------------------------------------- mappings

class MappingFileError(Exception):
    pass


def load_mappings(trade):
    """{kind: rows} from mappings/<trade>/*.json, plus the file paths."""
    cfg = TRADES[trade]
    tables, files = {}, {}
    for kind, name in cfg['files'].items():
        path = os.path.join(MAPPING_DIR, trade, name)
        rel = os.path.relpath(path, HERE)
        try:
            with open(path, encoding='utf-8') as fh:
                data = json.load(fh)
        except FileNotFoundError:
            raise MappingFileError(f'Mapping file not found: {rel}')
        except json.JSONDecodeError as e:
            raise MappingFileError(f'{rel} line {e.lineno}: {e.msg} - check the commas and quotes around that line')
        rows = data.get('rows') if isinstance(data, dict) else None
        if not isinstance(rows, list):
            raise MappingFileError(f'{rel}: needs a "rows" list')
        tables[kind] = [r for r in rows if isinstance(r, list)]
        files[kind] = f'Data_Cleaning_Script/mappings/{trade}/{name}'
    return tables, files


# ---------------------------------------------------------------- reading Dump_Data

def _csv_records(text):
    reader = csv.reader(io.StringIO(text))
    header = [h.strip() for h in next(reader, [])]
    out = []
    for line in reader:
        if not any(c.strip() for c in line):
            continue
        line = line + [''] * (len(header) - len(line))
        out.append({h: line[i] for i, h in enumerate(header) if h})
    return out


def read_sheet(trade):
    """Dump_Data rows of the trade's Google Sheet (CSV export; sheet shared 'Anyone with the link')."""
    cfg = TRADES[trade]
    url = f"https://docs.google.com/spreadsheets/d/{cfg['sheet_id']}/export?format=csv&gid={cfg['dump_gid']}"
    last = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=90) as res:
                text = res.read().decode('utf-8-sig')
            if text.lstrip().lower().startswith('<!doctype html'):
                sys.exit(f"{cfg['label']} sheet is private - share it as 'Anyone with the link (Viewer)'")
            return _csv_records(text)
        except OSError as e:
            last = e
            time.sleep(2)
    sys.exit(f"Could not read the {cfg['label']} Dump_Data sheet: {last}")


def read_inputs(paths):
    """Rows from local .csv portal reports (a folder = all .csv in it, oldest first) or one workbook's Dump_Data."""
    files = []
    for p in paths:
        if os.path.isdir(p):
            found = [f for f in glob.glob(os.path.join(p, '**', '*.csv'), recursive=True)
                     if not os.path.basename(f).startswith('~$')]
            files += sorted(found, key=os.path.getmtime)
        elif os.path.isfile(p):
            files.append(p)
        else:
            sys.exit(f'Input not found: {p}')
    if not files:
        sys.exit('No input files found')
    records = []
    for f in files:
        if f.lower().endswith(('.xlsx', '.xlsm')):
            import openpyxl
            wb = openpyxl.load_workbook(f, read_only=True, data_only=True)
            if 'Dump_Data' not in wb.sheetnames:
                sys.exit(f'{f} has no Dump_Data sheet')
            rows = wb['Dump_Data'].iter_rows(values_only=True)
            header = [as_text(h) for h in next(rows, [])]
            n = 0
            for r in rows:
                if r and any(not is_blank(v) for v in r):
                    records.append({h: r[i] if i < len(r) else None for i, h in enumerate(header) if h})
                    n += 1
            wb.close()
        else:
            with open(f, encoding='utf-8-sig', newline='') as fh:
                got = _csv_records(fh.read())
            n = len(got)
            records += got
        print(f'  {os.path.relpath(f) if os.path.abspath(f).startswith(os.getcwd()) else f}: {n} rows')
    return records


def resolve_columns(records, wanted, label):
    headers = []
    for r in records[:50]:
        for k in r:
            if k not in headers:
                headers.append(k)
    norm = lambda h: re.sub(r'[^a-z0-9]', '', h.lower())
    by_norm = {}
    for h in headers:
        by_norm.setdefault(norm(h), h)
    out, missing = {}, []
    for k, want in wanted.items():
        found = want if want in headers else by_norm.get(norm(want))
        if found:
            out[k] = found
        else:
            missing.append(want)
    if missing:
        sys.exit(f'{label} is missing column(s): {", ".join(missing)}')
    return out


# ---------------------------------------------------------------- cleaning

ISSUE_TEXT = {
    'unmapped': 'not in mapping file',
    'empty': 'mapping row has no value',
    'blank': 'blank in Dump_Data',
    'data': 'data problem',
}


def clean(trade, records, tables, files):
    """Data_Source rows + issues for one trade (same logic as cleanDumpData in src/lib/dump-cleaner.ts)."""
    cfg = TRADES[trade]
    c = resolve_columns(records, cfg['cols'], f"{cfg['label']} Dump_Data")

    city_of = Lookup(tables['city'], 0, 1)
    category_of = Lookup(tables['category'], 0, 1)
    region_of = Lookup(tables['region'], 0, 1)
    mmd_code_of = Lookup(tables['sku'], 0, 1)
    mmd_name_of = Lookup(tables['sku'], 1, 2) if cfg['mmd_name_rule'] == 'by_mmd_code' else Lookup(tables['sku'], 0, 2)

    # VLOOKUPs over Dump_Data: every row in sheet order, repeats included.
    all_rows = [r for r in records if not is_blank(r.get(c['po']))]
    pair = lambda k, v: [[r.get(c[k]), r.get(c[v])] for r in all_rows]
    date_mf = detect_month_first([r.get(c['date']) for r in all_rows])
    expiry_mf = detect_month_first([r.get(c['expiry']) for r in all_rows])
    po_date_of = Lookup(pair('po', 'date'), 0, 1)
    po_expiry_of = Lookup(pair('po', 'expiry'), 0, 1)
    po_status_of = Lookup(pair('po', 'status'), 0, 1)
    sku_name_of = Lookup(pair('sku', 'sku_desc'), 0, 1)

    # One output row per PO + SKU: a later copy replaces the earlier one in place.
    merged, duplicates = {}, []
    for r in all_rows:
        k = (as_text(r.get(c['po'])), as_text(r.get(c['sku'])))
        if k in merged:
            old = merged[k]
            duplicates.append({
                'po': k[0], 'sku': k[1],
                'removed_desc': as_text(old.get(c['sku_desc'])), 'kept_desc': as_text(r.get(c['sku_desc'])),
                'removed_status': as_text(old.get(c['status'])), 'kept_status': as_text(r.get(c['status'])),
                'removed_qty': to_number(old.get(c['qty'])), 'kept_qty': to_number(r.get(c['qty'])),
                'removed_grn': to_number(old.get(c['grn'])), 'kept_grn': to_number(r.get(c['grn'])),
            })
        merged[k] = r
    dump = list(merged.values())

    groups = collections.OrderedDict()
    issue_rows = []
    rows = []
    city_label = cfg['cols']['city_key']
    sku_label = cfg['cols']['sku']

    for d in dump:
        po = cell(d.get(c['po']))
        sku = cell(d.get(c['sku']))
        raw_date = po_date_of(po)
        date = parse_date(raw_date, date_mf) if raw_date != NA else None
        raw_expiry = po_expiry_of(po)
        expiry = parse_date(raw_expiry, expiry_mf) if raw_expiry != NA else None
        city_src = d.get(c['city_key'])
        city = city_of(city_src)
        name = sku_name_of(sku)
        category = category_of(name)
        qty = to_number(d.get(c['qty']))
        value = to_number(d.get(c['value'])) / 10 ** 5
        grn = to_number(d.get(c['grn']))
        region = region_of(city)
        mmd_code = mmd_code_of(sku)
        mmd_name = mmd_name_of(mmd_code if cfg['mmd_name_rule'] == 'by_mmd_code' else sku)
        status = cell(d.get(c['status'])) if cfg['status_rule'] == 'same_row' else po_status_of(po)

        out = [po, date or raw_date, MONTHS[date.month - 1] if date else NA, expiry or raw_expiry,
               city, sku, name, category, qty, value, status, grn,
               value / qty * grn if qty else DIV0, cfg['trade_value'], region, mmd_code, mmd_name,
               as_text(po) + as_text(sku)]
        rows.append(out)

        # ---- issues
        found = []

        def issue(field, kind, val, key_label, file_kind=None, context=''):
            found.append((field, kind, val))
            g = groups.get((field, kind, val))
            if g is None:
                g = groups[(field, kind, val)] = {
                    'field': field, 'kind': kind, 'value': val, 'key_label': key_label,
                    'file': files.get(file_kind, '') if file_kind else '', 'context': context,
                    'rows': 0, 'pos': set(), 'sample_pos': [],
                }
            g['rows'] += 1
            p = as_text(po)
            if p not in g['pos']:
                g['pos'].add(p)
                if len(g['sample_pos']) < 10:
                    g['sample_pos'].append(p)

        if is_blank(city_src):
            issue('City', 'blank', '', city_label)
        elif city == NA:
            issue('City', 'unmapped', as_text(city_src), city_label, 'city')
        elif city == 0:
            issue('City', 'empty', as_text(city_src), city_label, 'city')
        if city not in (NA, 0):
            if region == NA:
                issue('Region', 'unmapped', as_text(city), 'City', 'region')
            elif region == 0:
                issue('Region', 'empty', as_text(city), 'City', 'region')
        if name in (NA, 0):
            issue('Category', 'blank', '', 'SKU Name')
        elif category == NA:
            issue('Category', 'unmapped', as_text(name), 'SKU Name', 'category')
        elif category == 0:
            issue('Category', 'empty', as_text(name), 'SKU Name', 'category')
        if is_blank(d.get(c['sku'])):
            issue('MMD Item Code', 'blank', '', sku_label)
        elif mmd_code == NA:
            issue('MMD Item Code', 'unmapped', as_text(sku), sku_label, 'sku', as_text(name) if name not in (NA, 0) else '')
        elif mmd_code == 0:
            issue('MMD Item Code', 'empty', as_text(sku), sku_label, 'sku', as_text(name) if name not in (NA, 0) else '')
        elif mmd_name in (NA, 0):
            by_code = cfg['mmd_name_rule'] == 'by_mmd_code'
            issue('MMD SKU name', 'unmapped' if mmd_name == NA else 'empty',
                  as_text(mmd_code if by_code else sku), 'MMD Item Code' if by_code else sku_label, 'sku')
        if not date:
            issue('Po Date', 'data', as_text(raw_date) if raw_date != NA else '', 'Po Date')
        if not qty:
            issue('PO Qty', 'data', '0', 'PO Qty')

        if found:
            issue_rows.append({
                'po': as_text(po), 'po_date': date.isoformat() if date else as_text(raw_date),
                'sku': as_text(sku), 'sku_name': as_text(name), 'city_source': as_text(city_src),
                'city': as_text(city), 'category': as_text(category), 'region': as_text(region),
                'mmd_code': as_text(mmd_code), 'issues': found,
            })

    group_list = []
    for g in groups.values():
        g = dict(g)
        g['po_count'] = len(g.pop('pos'))
        g['suggestion'] = suggestion(g)
        group_list.append(g)
    group_list.sort(key=lambda g: (g['kind'] == 'data', -g['rows']))
    return {
        'trade': cfg['label'], 'rows': rows, 'dump_rows': len(all_rows), 'duplicates': duplicates,
        'groups': group_list, 'issue_rows': issue_rows, 'files': files,
    }


def suggestion(g):
    """The line to add to the mapping file for an unmapped value."""
    if g['kind'] != 'unmapped' or not g['value']:
        return ''
    v = json.dumps(g['value'], ensure_ascii=False)
    if g['field'] == 'MMD Item Code':
        return f'[{v}, "", ""],'
    if g['field'] == 'MMD SKU name':
        return ''
    return f'[{v}, ""],'


# ---------------------------------------------------------------- output

def write_workbook(result, path):
    import openpyxl
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    bold = Font(bold=True)
    head_fill = PatternFill('solid', fgColor='DDE4FF')

    def sheet(ws, headers, rows, widths):
        ws.append(headers)
        for c_ in ws[1]:
            c_.font = bold
            c_.fill = head_fill
        for r in rows:
            ws.append(r)
        for i, w in enumerate(widths, start=1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = 'A2'
        if rows:
            ws.auto_filter.ref = f'A1:{get_column_letter(len(headers))}{len(rows) + 1}'

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Data_Source'
    sheet(ws, HEADERS, result['rows'], [14, 13, 11, 15, 13, 40, 50, 18, 9, 10, 22, 9, 10, 8, 9, 15, 34, 48])
    for col in ('B', 'D'):
        for (c_,) in ws.iter_rows(min_row=2, min_col=ws[col + '1'].column, max_col=ws[col + '1'].column):
            if isinstance(c_.value, datetime.date):
                c_.number_format = 'dd-mmm-yyyy'
    for col in ('J', 'M'):
        for (c_,) in ws.iter_rows(min_row=2, min_col=ws[col + '1'].column, max_col=ws[col + '1'].column):
            c_.number_format = '#,##0.00'

    sheet(wb.create_sheet('Unmapped'),
          ['Field', 'Problem', 'Value to map', 'Looked up by', 'SKU Name', 'Rows', 'POs', 'Example POs', 'Mapping file', 'Add this row'],
          [[g['field'], ISSUE_TEXT[g['kind']], g['value'], g['key_label'], g['context'], g['rows'], g['po_count'],
            ', '.join(g['sample_pos']), g['file'], g['suggestion']] for g in result['groups']],
          [16, 24, 48, 16, 40, 8, 8, 60, 52, 50])

    sheet(wb.create_sheet('Issues'),
          ['PO Number', 'Po Date', 'SKU Code', 'SKU Name', TRADES_LABEL_KEY.get(result['trade'], 'City source'),
           'City', 'Category', 'Region', 'MMD Item Code', 'Fields not mapped'],
          [[r['po'], r['po_date'], r['sku'], r['sku_name'], r['city_source'], r['city'], r['category'], r['region'],
            r['mmd_code'], '; '.join(f"{f} ({ISSUE_TEXT[k]}{': ' + v if v and k != 'data' else ''})" for f, k, v in r['issues'])]
           for r in result['issue_rows']],
          [16, 12, 40, 48, 30, 14, 16, 10, 15, 80])

    sheet(wb.create_sheet('Duplicates'),
          ['PO Number', 'SKU Code', 'Removed SKU Desc', 'Kept SKU Desc', 'Removed Status', 'Kept Status',
           'Removed PO Qty', 'Kept PO Qty', 'Removed GRN Qty', 'Kept GRN Qty'],
          [[d['po'], d['sku'], d['removed_desc'], d['kept_desc'], d['removed_status'], d['kept_status'],
            d['removed_qty'], d['kept_qty'], d['removed_grn'], d['kept_grn']] for d in result['duplicates']],
          [16, 40, 44, 44, 14, 14, 12, 12, 12, 12])

    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    try:
        wb.save(path)
    except PermissionError:
        stem, ext = os.path.splitext(path)
        path = f'{stem}_{datetime.datetime.now():%Y%m%d_%H%M%S}{ext}'
        wb.save(path)
        print('  NOTE: the output file is open in Excel - saved a new copy instead.')
    return path


TRADES_LABEL_KEY = {cfg['label']: cfg['cols']['city_key'] for cfg in TRADES.values()}


def write_json(result, path):
    """Machine-readable copy (used to check the website gives the same answer)."""
    def ser(v):
        return v.isoformat() if isinstance(v, datetime.date) else v
    data = dict(result)
    data['rows'] = [[ser(v) for v in r] for r in result['rows']]
    with open(path, 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0],
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--trade', choices=['all', 'swiggy', 'zepto'], default='all')
    ap.add_argument('--input', nargs='+', help='local .csv report(s), a folder of them, or a workbook with a Dump_Data tab '
                                              '(default: the live Google Sheet). Needs a single --trade.')
    ap.add_argument('--out-dir', default=OUT_DIR, help='output folder (default: %(default)s)')
    ap.add_argument('--json', action='store_true', help='also write <Trade>_Data_Source.json')
    args = ap.parse_args()

    trades = ['swiggy', 'zepto'] if args.trade == 'all' else [args.trade]
    if args.input and len(trades) > 1:
        sys.exit('--input needs one trade: add --trade swiggy or --trade zepto')

    for trade in trades:
        cfg = TRADES[trade]
        print(f"\n=== {cfg['label']}")
        try:
            tables, files = load_mappings(trade)
        except MappingFileError as e:
            sys.exit(f'Mapping file problem: {e}')
        if args.input:
            records = read_inputs(args.input)
        else:
            print('  reading Dump_Data from the Google Sheet...')
            records = read_sheet(trade)
        result = clean(trade, records, tables, files)
        path = write_workbook(result, os.path.join(args.out_dir, f"{cfg['label']}_Data_Source.xlsx"))
        if args.json:
            write_json(result, os.path.splitext(path)[0] + '.json')

        print(f"  Dump_Data rows          : {result['dump_rows']}")
        print(f"  Data_Source rows        : {len(result['rows'])}")
        print(f"  Duplicates removed      : {len(result['duplicates'])}")
        print(f"  PO lines with an issue  : {len(result['issue_rows'])}")
        mapping = [g for g in result['groups'] if g['kind'] == 'unmapped']
        if mapping:
            print('  Values to add to the mapping files:')
            for g in mapping:
                print(f"    {g['field']:<14} {g['value'][:60]!r:<64} {g['rows']:>5} rows  -> {g['file']}")
        for g in result['groups']:
            if g['kind'] != 'unmapped':
                print(f"    {g['field']:<14} {ISSUE_TEXT[g['kind']]}: {g['value'][:50]!r} ({g['rows']} rows)")
        if not result['groups']:
            print('  Everything mapped.')
        print(f'  Output                  : {path}')


if __name__ == '__main__':
    main()
