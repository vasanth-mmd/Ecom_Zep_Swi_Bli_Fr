# Data_Cleaning_Script

Builds the **Data_Source** rows of the Swiggy and Zepto trade sheets straight from their raw
**Dump_Data** tab, and lists every PO line whose details did not map.

The website runs the same rules (`src/lib/dump-cleaner.ts`) on the same mapping files, so the
script and the site always agree. The sheets' own Data_Source and mapping tabs are not read.

## Edit these files: `mappings/`

| File | Key (from Dump_Data) | Gives Data_Source column |
|---|---|---|
| `mappings/zepto/city_mapping.json` | Del Location | City |
| `mappings/zepto/category_mapping.json` | SKU Name | Category |
| `mappings/zepto/region_mapping.json` | City | Region |
| `mappings/zepto/sku_itemcode_mapping.json` | SKU | MMD Item Code, MMD SKU name |
| `mappings/swiggy/city_map.json` | FacilityName | City |
| `mappings/swiggy/category_mapping.json` | SKU Name | Category |
| `mappings/swiggy/region_mapping.json` | City | Region |
| `mappings/swiggy/sku_itemcode_mapping.json` | SkuCode | MMD Item Code, MMD SKU name |

Each file has a `"rows"` list, one row per line:

```json
  "rows": [
    ["JPR-DRY-MH-SANGANER_1", "Jaipur"],
    ["CHN-DRY-MH2-THIRUVALLUR", "Chennai"],
```

- **Add a row** as the first line under `"rows": [`, with its comma at the end, like the
  `JPR-DRY-MH-SANGANER_1` line above. Pasted there, every comma stays right.
- **Change a value** by editing its existing row. When a key appears twice, the first row wins.
- Matching ignores upper/lower case and spaces at either end.
- Region is looked up from the **City** value, so a new city also needs a row in
  `region_mapping.json`.
- Zepto's MMD SKU name is looked up from the MMD Item Code, so use the same name as the
  other rows with that code.

## See the result

1. Open **Data Cleaning & Mapping Check** in the site (sidebar, under Automation). It lists
   each value that did not map, which file it belongs in, the row to paste, and every PO line
   affected.
2. After saving a file, click **Re-check now** on that page (or **Sync**). On the local site the
   change shows straight away. If the file has a typo (a missing comma or quote), the page
   names the file and line, and the last good copy is used until you fix it.
3. On Vercel the change shows after you commit and redeploy. A file with a typo stops the
   Vercel build, so check the page locally first.

## Run the script offline

Needs Python 3 and `openpyxl` (`py -m pip install openpyxl`) for the Excel output.

```
py build_data_source.py                              both trades, Dump_Data read live from the sheets
py build_data_source.py --trade swiggy               one trade
py build_data_source.py --trade zepto --input data   portal report .csv files in data/ (oldest first)
py build_data_source.py --trade zepto --input "Direct-Trade-Automation (Zepto).xlsx"
py build_data_source.py --json                       also write the result as JSON
```

It writes `output/<Trade>_Data_Source.xlsx` with these sheets:

- **Data_Source**: the 18 cleaned columns.
- **Unmapped**: one line per value to map, with the file and the row to add.
- **Issues**: every PO line with a problem.
- **Duplicates**: repeated PO + SKU lines that were removed.

The formulas each column reproduces are listed at the top of `build_data_source.py`.

## Old files in this folder

`category_mapping.py`, `city_mapping.py`, `sku_itemcode_mapping.py`, `data_source.py`,
`dump_data.py` and the other `.py` modules are a one-time snapshot of the Zepto workbook
(October 2026). Nothing reads them any more, and the JSON files in `mappings/` replace them.
`credentials.py` is the workbook's Credentials tab: it is git-ignored, so don't share it.
