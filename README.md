# Swiggy & Zepto Trade Automation Dashboard 2026

Unified automated analytics, fill-rate intelligence, multi-platform PO tracking, month comparison, and SKU growth intelligence platform for Swiggy and Zepto quick commerce trade operations at Milky Mist.

- **Unified Intelligence** — Real-time fill rate analytics, live Google Sheets sync, and multi-platform gap analysis.
- **City & SKU Growth Intel** — Deep dive analytics tracking volume surges, cuts, and run-rates across operating cities and SKUs.
- **Month-on-Month Comparison** — Side-by-side comparison of 2 months with independent PO date filters and presets.
- **Priority PO & Supply Tracker** — Urgent PO dispatch alerting and real-time PO raising/fulfilment tracking.
- **Duplicate & Amended PO Analyzer** — Comprehensive PO integrity checker for matching order lines and preventing duplicate dispatches.
- **Custom Report Studio** — Interactive report builder with grouped aggregation, matrix views, and PDF/Excel export.
- **Automated Trade Engine** — Automated background scrapers, Outlook OTP authentication, and automated report generators.
- **Jarvis AI Intelligence** — Multi-provider AI assistant powered by Claude, GPT, and Gemini for supply chain forecasting.

---

## 1. Prerequisites & Database

Any PostgreSQL host works (e.g., Neon, Supabase, Vercel Postgres, Railway):
1. Create a database instance.
2. Set `DATABASE_URL` in your `.env`.

## 2. Configure environment variables

Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

Fill in required keys (`DATABASE_URL`, `NEXTAUTH_SECRET`, Google Sheet IDs, and AI engine API keys if using Jarvis).

## 3. Install dependencies & run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to access the dashboard.

---
*Repository: https://github.com/tonivasanth-netizen/Swiggy_Trade_Automation*
## 4. Data cleaning (Dump_Data -> dashboard)

The Swiggy and Zepto automations write each portal's PO report into the **Dump_Data** tab of
their Google Sheet. The site reads those tabs directly and builds the Data_Source rows itself
(`src/lib/dump-cleaner.ts`, the same formulas the sheets' Data_Source tabs use), so the
sheets' Data_Source tabs are not used. One row is kept per PO + SKU (a repeated line keeps
its latest copy).

- **Mappings live in code files**, not in the sheets: `Data_Cleaning_Script/mappings/<trade>/`
  holds one JSON file per mapping (City, Category, Region, SKU -> MMD Item Code / SKU name).
  The sheets' mapping tabs are no longer read.
- **Mapping Check page** (`/dashboard/mapping-check`, under Automation in the sidebar) lists
  every value that did not map, which file to add it to (with the exact line to paste),
  and every PO line affected.
- **To fix a mapping**: add the row to the JSON file, then click *Re-check now* on that page
  (or *Sync*). Locally the change shows at once; on Vercel it shows after the next deploy.
- **Offline**: `py Data_Cleaning_Script/build_data_source.py` runs the same rules on the same
  files and writes `output/<Trade>_Data_Source.xlsx` (Data_Source, Unmapped, Issues,
  Duplicates). See [Data_Cleaning_Script/README.md](Data_Cleaning_Script/README.md).
- To go back to a sheet's own Data_Source tab, set `GSHEET_SWIGGY_SOURCE="data_source"` or
  `GSHEET_ZEPTO_SOURCE="data_source"`.
- **Blinkit** is different: its sheet's **Data** tab already holds clean rows (uploaded by hand),
  so the site reads them as they are, with no cleaning or mapping files. The sheet is private, so
  it is read through an Apps Script web app in the sheet. See
  [Blinkit_Script_File/README.md](Blinkit_Script_File/README.md) for the one-time setup
  (`GSHEET_BLINKIT_SCRIPT_URL` and `GSHEET_BLINKIT_TOKEN` in `.env`).

## 5. Automation Hub on Vercel (local agent)

The Zepto/Swiggy scripts need a real browser and the Outlook session, so on Vercel they run on
the automation laptop through a small local agent. See [local-agent/README.md](local-agent/README.md) for setup.
