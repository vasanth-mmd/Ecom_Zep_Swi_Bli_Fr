/* The Google Sheets the Sync button reads, named as users know them.
   Shown in the Sync popup, the sidebar sync card and the Sync page.
   The sheet ids and tabs themselves are configured in src/lib/gsheet.ts. */

export const SHEET_SOURCES = [
  { trade: "Swiggy", sheet: "Swiggy Trade Automation", tab: "Dump_Data" },
  { trade: "Zepto", sheet: "Direct-Trade-Automation", tab: "Dump_Data" },
  // Already-clean rows, read as they are (through the sheet's Apps Script web app)
  { trade: "Blinkit", sheet: "Blinkit_Automation", tab: "Data" },
] as const;
