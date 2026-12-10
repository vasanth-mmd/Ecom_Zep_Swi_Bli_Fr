/* ============================================================
   Mapping tables for the Dump_Data cleaner (dump-cleaner.ts).

   They live in Data_Cleaning_Script/mappings/<trade>/*.json, the same files
   Data_Cleaning_Script/build_data_source.py reads. Each sync reads the file
   from disk, so an edit shows up on the next Sync without a rebuild. Where
   the folder is not on disk (a Vercel deployment) the copy bundled at build
   time is used, so there a mapping edit needs a redeploy.

   A file that no longer parses (a missing comma or quote after an edit) is
   reported with its line number, and the last copy that did parse is used
   instead (the bundled copy, or the one read at an earlier sync).
   ============================================================ */

import fs from "fs";
import path from "path";
import type { Cell } from "./dump-cleaner-core";

export type TradeKey = "swiggy" | "zepto";
export type MappingKind = "city" | "category" | "region" | "sku";

/** Mapping file names per trade, under Data_Cleaning_Script/mappings/<trade>/. */
export const MAPPING_FILES: Record<TradeKey, Record<MappingKind, string>> = {
  swiggy: {
    city: "city_map.json",
    category: "category_mapping.json",
    region: "region_mapping.json",
    sku: "sku_itemcode_mapping.json",
  },
  zepto: {
    city: "city_mapping.json",
    category: "category_mapping.json",
    region: "region_mapping.json",
    sku: "sku_itemcode_mapping.json",
  },
};

/*
 * Copy built into production bundles, for hosts without the folder on disk.
 * Development builds leave it out on purpose: there webpack watches every
 * imported file, so one missing comma in a mapping file would stop the whole
 * site compiling instead of being reported. (The `if` on NODE_ENV is resolved
 * at build time, so the requires below are not even seen in development.)
 */
let BUNDLED: Record<TradeKey, Record<MappingKind, unknown>> | null = null;
if (process.env.NODE_ENV === "production") {
  BUNDLED = {
    swiggy: {
      city: require("../../Data_Cleaning_Script/mappings/swiggy/city_map.json"),
      category: require("../../Data_Cleaning_Script/mappings/swiggy/category_mapping.json"),
      region: require("../../Data_Cleaning_Script/mappings/swiggy/region_mapping.json"),
      sku: require("../../Data_Cleaning_Script/mappings/swiggy/sku_itemcode_mapping.json"),
    },
    zepto: {
      city: require("../../Data_Cleaning_Script/mappings/zepto/city_mapping.json"),
      category: require("../../Data_Cleaning_Script/mappings/zepto/category_mapping.json"),
      region: require("../../Data_Cleaning_Script/mappings/zepto/region_mapping.json"),
      sku: require("../../Data_Cleaning_Script/mappings/zepto/sku_itemcode_mapping.json"),
    },
  };
}

/** Last copy of each file that parsed, so a typo made later falls back to it. */
const lastGood = new Map<string, Cell[][]>();

export type LoadedMappings = {
  /** Rows per mapping: city/category/region [key, value]; sku [SKU, MMD Item Code, MMD SKU name]. */
  tables: Record<MappingKind, Cell[][]>;
  /** Project-relative path of each mapping file. */
  files: Record<MappingKind, string>;
  /** "file": read from disk now; "bundled": the copy built into the site, or the last copy that parsed. */
  source: Record<MappingKind, "file" | "bundled">;
  /** Problems with an edited file (an earlier copy was used instead). */
  errors: string[];
};

const relPath = (trade: TradeKey, kind: MappingKind) =>
  `Data_Cleaning_Script/mappings/${trade}/${MAPPING_FILES[trade][kind]}`;

function rowsOf(data: unknown, rel: string): Cell[][] {
  const rows = data && typeof data === "object" ? (data as { rows?: unknown }).rows : undefined;
  if (!Array.isArray(rows)) throw new Error(`${rel}: needs a "rows" list`);
  return rows.filter((r): r is Cell[] => Array.isArray(r));
}

/** "Unexpected token ... at position 1234" -> the line number, for a readable message. */
function describeJsonError(err: unknown, text: string, rel: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  const pos = msg.match(/position (\d+)/);
  const line = pos ? text.slice(0, +pos[1]).split("\n").length : null;
  return `${rel}${line ? ` line ${line}` : ""}: ${msg.replace(/^JSON\.parse: /, "")} - check the commas and quotes around that line`;
}

/**
 * The trade's mapping tables, read fresh from Data_Cleaning_Script/mappings.
 * Throws only when a file can't be used and no earlier copy of it exists.
 */
export function loadMappings(trade: TradeKey): LoadedMappings {
  const kinds = Object.keys(MAPPING_FILES[trade]) as MappingKind[];
  const out: LoadedMappings = {
    tables: {} as LoadedMappings["tables"],
    files: {} as LoadedMappings["files"],
    source: {} as LoadedMappings["source"],
    errors: [],
  };
  for (const kind of kinds) {
    const rel = relPath(trade, kind);
    out.files[kind] = rel;
    const abs = path.join(process.cwd(), "Data_Cleaning_Script", "mappings", trade, MAPPING_FILES[trade][kind]);
    let text: string | null = null;
    try {
      text = fs.readFileSync(abs, "utf8");
    } catch {
      text = null; // not on disk here (e.g. Vercel): use the bundled copy
    }
    let problem = text === null ? `${rel}: file not found` : "";
    if (text !== null) {
      try {
        const rows = rowsOf(JSON.parse(text), rel);
        lastGood.set(rel, rows);
        out.tables[kind] = rows;
        out.source[kind] = "file";
        continue;
      } catch (err) {
        problem = err instanceof SyntaxError ? describeJsonError(err, text, rel) : String((err as Error).message);
        out.errors.push(problem);
      }
    }
    const earlier = lastGood.get(rel) ?? (BUNDLED ? rowsOf(BUNDLED[trade][kind], rel) : null);
    if (!earlier) throw new Error(`${problem}. Fix the file, then sync again.`);
    out.tables[kind] = earlier;
    out.source[kind] = "bundled";
  }
  return out;
}
