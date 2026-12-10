/* ============================================================
   Dump_Data cleaner for Swiggy and Zepto.

   Each trade's Google Sheet has a raw "Dump_Data" tab (the portal PO
   report, written by the automation) and a "Data_Source" tab built from it
   with formulas. The site reads Dump_Data and builds the Data_Source rows
   itself with the same formulas, and records every PO line that did not
   map (shown on the Mapping Check page).

   This is the same logic as Data_Cleaning_Script/build_data_source.py,
   which documents both sheets' formulas column by column. Keep the two in
   step: TRADE_RULES here = TRADES there.

   Rules for both trades:
   - VLOOKUP exact match (see dump-cleaner-core.ts).
   - "first ... of that PO / SKU" lookups scan Dump_Data in its own order.
   - One output row per PO + SKU: a repeated line keeps its latest copy
     (the sheets' Data_Source counted such lines twice); removed copies are
     listed in `duplicates`.
   - Mappings: Data_Cleaning_Script/mappings/<trade>/*.json (cleaning-mappings.ts).
   ============================================================ */

import {
  asText, cellValue, dateCell, detectMonthFirst, dumpLookup, grnValueOf, isEmpty, Lookup,
  monthOf, NA, resolveColumns, toNumber, type Row,
} from "./dump-cleaner-core";
import type { LoadedMappings, MappingKind, TradeKey } from "./cleaning-mappings";

type TradeRule = {
  label: string;
  /** Data_Source "Trade" column. */
  tradeValue: string;
  /** Dump_Data headers feeding Data_Source. */
  cols: {
    po: string; date: string; status: string; cityKey: string; sku: string;
    skuDesc: string; qty: string; value: string; grn: string; expiry: string;
  };
  /** K "PO Status": this row's Status, or the first Status of the PO. */
  statusRule: "same_row" | "first_of_po";
  /** Q "MMD SKU name": looked up by the MMD Item Code (Zepto) or by the SKU (Swiggy). */
  mmdNameRule: "by_mmd_code" | "by_sku";
};

export const TRADE_RULES: Record<TradeKey, TradeRule> = {
  zepto: {
    label: "Zepto",
    tradeValue: "ZEPTO",
    cols: {
      po: "PO No.", date: "PO Date", status: "Status", cityKey: "Del Location", sku: "SKU",
      skuDesc: "SKU Desc", qty: "Qty", value: "Total Amount", grn: "GRN Quantity", expiry: "PO Expiry Date",
    },
    statusRule: "same_row",
    mmdNameRule: "by_mmd_code",
  },
  swiggy: {
    label: "Swiggy",
    tradeValue: "Swiggy",
    cols: {
      po: "PoNumber", date: "PoCreatedAt", status: "Status", cityKey: "FacilityName", sku: "SkuCode",
      skuDesc: "SkuDescription", qty: "OrderedQty", value: "PoLineValueWithTax", grn: "ReceivedQty",
      expiry: "PoExpiryDate",
    },
    statusRule: "first_of_po",
    mmdNameRule: "by_sku",
  },
};

/** unmapped: value not in the mapping file; empty: mapping row has no value;
    blank: the Dump_Data cell is empty; data: not a mapping problem (bad date, zero qty). */
export type IssueKind = "unmapped" | "empty" | "blank" | "data";
export type IssueField = "City" | "Region" | "Category" | "MMD Item Code" | "MMD SKU name" | "Po Date" | "PO Qty";

export type IssueGroup = {
  field: IssueField;
  kind: IssueKind;
  /** The value that needs a mapping row ("" when blank). */
  value: string;
  /** What the value is (e.g. "FacilityName", "SKU Name"). */
  keyLabel: string;
  /** Mapping file to edit ("" when a mapping can't fix it). */
  file: string;
  /** Extra hint, e.g. the SKU Name of an unmapped SKU code. */
  context: string;
  rows: number;
  poCount: number;
  samplePos: string[];
  /** Ready-to-paste JSON row for the mapping file ("" when not applicable). */
  suggestion: string;
};

export type IssueRow = {
  po: string; poDate: string; sku: string; skuName: string; citySource: string;
  city: string; category: string; region: string; mmdCode: string;
  issues: { field: IssueField; kind: IssueKind; value: string }[];
};

export type DuplicateLine = {
  po: string; sku: string;
  removedDesc: string; keptDesc: string;
  removedStatus: string; keptStatus: string;
  removedQty: number; keptQty: number;
  removedGrn: number; keptGrn: number;
};

export type DumpCleanResult = {
  trade: string;
  /** Data_Source rows, same 18 headers as the sheets' Data_Source tab. */
  rows: Record<string, string | number>[];
  dumpRows: number;
  duplicates: DuplicateLine[];
  groups: IssueGroup[];
  issueRows: IssueRow[];
  files: Record<MappingKind, string>;
};

function suggestionFor(field: IssueField, kind: IssueKind, value: string): string {
  if (kind !== "unmapped" || !value || field === "MMD SKU name") return "";
  const v = JSON.stringify(value);
  return field === "MMD Item Code" ? `[${v}, "", ""],` : `[${v}, ""],`;
}

/** Builds the trade's Data_Source rows from its raw Dump_Data records, with every mapping problem. */
export function cleanDumpData(trade: TradeKey, records: Row[], mappings: LoadedMappings): DumpCleanResult {
  const rule = TRADE_RULES[trade];
  const files = mappings.files;
  const empty: DumpCleanResult = { trade: rule.label, rows: [], dumpRows: 0, duplicates: [], groups: [], issueRows: [], files };
  if (!records.length) return empty;
  const c = resolveColumns(records, rule.cols, `${rule.label} Dump_Data`);
  const t = mappings.tables;

  const cityOf = new Lookup(t.city, 0, 1);
  const categoryOf = new Lookup(t.category, 0, 1);
  const regionOf = new Lookup(t.region, 0, 1);
  const mmdCodeOf = new Lookup(t.sku, 0, 1);
  const mmdNameOf = rule.mmdNameRule === "by_mmd_code" ? new Lookup(t.sku, 1, 2) : new Lookup(t.sku, 0, 2);

  // VLOOKUPs over Dump_Data: every row in sheet order, repeats included.
  const all = records.filter((r) => !isEmpty(r[c.po]));
  const dateMonthFirst = detectMonthFirst(all.map((r) => r[c.date]));
  const expiryMonthFirst = detectMonthFirst(all.map((r) => r[c.expiry]));
  const poDateOf = dumpLookup(all, c.po, c.date);
  const poExpiryOf = dumpLookup(all, c.po, c.expiry);
  const poStatusOf = dumpLookup(all, c.po, c.status);
  const skuNameOf = dumpLookup(all, c.sku, c.skuDesc);

  // One output row per PO + SKU: a later copy replaces the earlier one in place.
  const merged = new Map<string, Row>();
  const duplicates: DuplicateLine[] = [];
  for (const r of all) {
    const po = asText(r[c.po]);
    const sku = asText(r[c.sku]);
    const k = `${po}\u0000${sku}`;
    const old = merged.get(k);
    if (old) {
      duplicates.push({
        po, sku,
        removedDesc: asText(old[c.skuDesc]), keptDesc: asText(r[c.skuDesc]),
        removedStatus: asText(old[c.status]), keptStatus: asText(r[c.status]),
        removedQty: toNumber(old[c.qty]), keptQty: toNumber(r[c.qty]),
        removedGrn: toNumber(old[c.grn]), keptGrn: toNumber(r[c.grn]),
      });
    }
    merged.set(k, r);
  }
  const dump = Array.from(merged.values());

  type GroupAcc = Omit<IssueGroup, "poCount" | "suggestion"> & { pos: Set<string> };
  const groups = new Map<string, GroupAcc>();
  const issueRows: IssueRow[] = [];

  const rows = dump.map((d) => {
    const po = cellValue(d[c.po]);
    const sku = cellValue(d[c.sku]);
    const rawDate = poDateOf.get(po);
    const poDate = dateCell(rawDate, dateMonthFirst);
    const expiry = dateCell(poExpiryOf.get(po), expiryMonthFirst);
    const citySrc = d[c.cityKey];
    const city = cityOf.get(citySrc);
    const name = skuNameOf.get(sku);
    const category = categoryOf.get(name);
    const qty = toNumber(d[c.qty]);
    const value = toNumber(d[c.value]) / 1e5;
    const grn = toNumber(d[c.grn]);
    const region = regionOf.get(city);
    const mmdCode = mmdCodeOf.get(sku);
    const mmdName = mmdNameOf.get(rule.mmdNameRule === "by_mmd_code" ? mmdCode : sku);
    const status = rule.statusRule === "same_row" ? cellValue(d[c.status]) : poStatusOf.get(po);

    // ---- issues (same checks, same order as build_data_source.py)
    const found: IssueRow["issues"] = [];
    const issue = (field: IssueField, kind: IssueKind, val: string, keyLabel: string, fileKind?: MappingKind, context = "") => {
      found.push({ field, kind, value: val });
      const key = `${field}\u0000${kind}\u0000${val}`;
      let g = groups.get(key);
      if (!g) {
        g = { field, kind, value: val, keyLabel, file: fileKind ? files[fileKind] : "", context, rows: 0, pos: new Set(), samplePos: [] };
        groups.set(key, g);
      }
      g.rows++;
      const p = asText(po);
      if (!g.pos.has(p)) {
        g.pos.add(p);
        if (g.samplePos.length < 10) g.samplePos.push(p);
      }
    };
    const nameText = name === NA || name === 0 ? "" : asText(name);

    if (isEmpty(citySrc)) issue("City", "blank", "", rule.cols.cityKey);
    else if (city === NA) issue("City", "unmapped", asText(citySrc), rule.cols.cityKey, "city");
    else if (city === 0) issue("City", "empty", asText(citySrc), rule.cols.cityKey, "city");
    if (city !== NA && city !== 0) {
      if (region === NA) issue("Region", "unmapped", asText(city), "City", "region");
      else if (region === 0) issue("Region", "empty", asText(city), "City", "region");
    }
    if (name === NA || name === 0) issue("Category", "blank", "", "SKU Name");
    else if (category === NA) issue("Category", "unmapped", asText(name), "SKU Name", "category");
    else if (category === 0) issue("Category", "empty", asText(name), "SKU Name", "category");
    if (isEmpty(sku) || sku === 0) issue("MMD Item Code", "blank", "", rule.cols.sku);
    else if (mmdCode === NA) issue("MMD Item Code", "unmapped", asText(sku), rule.cols.sku, "sku", nameText);
    else if (mmdCode === 0) issue("MMD Item Code", "empty", asText(sku), rule.cols.sku, "sku", nameText);
    else if (mmdName === NA || mmdName === 0) {
      const byCode = rule.mmdNameRule === "by_mmd_code";
      issue("MMD SKU name", mmdName === NA ? "unmapped" : "empty", asText(byCode ? mmdCode : sku),
        byCode ? "MMD Item Code" : rule.cols.sku, "sku");
    }
    if (!poDate.ymd) issue("Po Date", "data", rawDate === NA ? "" : asText(rawDate), "Po Date");
    if (!qty) issue("PO Qty", "data", "0", "PO Qty");

    if (found.length) {
      issueRows.push({
        po: asText(po), poDate: String(poDate.text), sku: asText(sku), skuName: asText(name),
        citySource: asText(citySrc), city: asText(city), category: asText(category), region: asText(region),
        mmdCode: asText(mmdCode), issues: found,
      });
    }

    return {
      "PO Number": po,
      "Po Date": poDate.text,
      "Month": monthOf(poDate),
      "Po Expiry Date": expiry.text,
      "City": city,
      "SKU Code": sku,
      "SKU Name": name,
      "Category": category,
      "PO Qty": qty,
      "Po Value": value,
      "PO Status": status,
      "GRN Qty": grn,
      "GRN Value": grnValueOf(value, qty, grn),
      "Trade": rule.tradeValue,
      "Region": region,
      "MMD Item Code": mmdCode,
      "MMD SKU name": mmdName,
      "Key": asText(po) + asText(sku),
    };
  });

  const groupList: IssueGroup[] = Array.from(groups.values())
    .map(({ pos, ...g }) => ({ ...g, poCount: pos.size, suggestion: suggestionFor(g.field, g.kind, g.value) }))
    .sort((a, b) => Number(a.kind === "data") - Number(b.kind === "data") || b.rows - a.rows);

  return { trade: rule.label, rows, dumpRows: all.length, duplicates, groups: groupList, issueRows, files };
}
