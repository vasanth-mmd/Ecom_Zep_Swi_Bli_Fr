import { prisma } from "./prisma";
import type { WhatsAppContact } from "./whatsapp-formatter";

/* ============================================================
   WhatsApp recipients + automatic-send schedule, shared by every
   browser and by the server-side timer.

   Stored as one JSON row in the existing id → JSON "Dataset" table
   (row 1 is the PO dataset), so no database migration is needed.
   Writes use the row's updatedAt as an optimistic lock, so the timer
   and someone editing the page can't overwrite each other.
   ============================================================ */

const SETTINGS_ROW_ID = 2;

export type ScheduleSlot = {
  id: string;
  name: string;
  /** "HH:MM", 24-hour, India time */
  time: string;
  reportType: "po_raising" | "po_expiry" | "category_po_details" | "city_yogurt_po" | "fill_rate" | "fill_rate_trade" | string;
  /** Optional specific category to share, e.g. "Yogurt", "Curd", "Paneer", "All" */
  category?: string;
  enabled: boolean;
};

export type SlotRunResult = {
  id: string;
  name: string;
  phone: string;
  ok: boolean;
  error?: string;
  note?: string;
};

export type SlotRun = {
  /** India date the run belongs to, "YYYY-MM-DD" */
  date: string;
  status: "running" | "partial" | "done";
  trigger: "schedule" | "manual";
  startedAt: string;
  finishedAt?: string;
  sent: number;
  failed: number;
  results: SlotRunResult[];
};

export type WhatsAppSettings = {
  /** null until someone saves the list from the page */
  contacts: WhatsAppContact[] | null;
  schedule: {
    enabled: boolean;
    /** Only these contacts receive automatic sends. Starts empty. */
    recipientIds: string[];
    slots: ScheduleSlot[];
  };
  /** Latest run per slot id */
  runs: Record<string, SlotRun>;
  /** Last time the external timer called /api/whatsapp-schedule/run */
  lastTickAt: string | null;
};

export const DEFAULT_SLOTS: ScheduleSlot[] = [
  { id: "morning", name: "Morning PO Raising report", time: "10:00", reportType: "po_raising", category: "All", enabled: true },
  { id: "category", name: "Daily Category-Wise PO Report", time: "11:30", reportType: "category_po_details", category: "All", enabled: true },
  { id: "yogurt", name: "Daily City Yogurt PO Details (Auto-PDF Share)", time: "14:00", reportType: "city_yogurt_po", category: "Yogurt", enabled: true },
  { id: "evening", name: "Evening PO Expiry report", time: "17:00", reportType: "po_expiry", category: "All", enabled: true },
  { id: "fillrate", name: "Fill-Rate Heatmap (City × Category, Swiggy+Zepto)", time: "09:30", reportType: "fill_rate", category: "All", enabled: false },
  { id: "fillrate_trade", name: "Trade-wise Fill-Rate (Swiggy & Zepto · MoM + Day-wise)", time: "09:45", reportType: "fill_rate_trade", category: "All", enabled: false },
];

export function defaultSettings(): WhatsAppSettings {
  return {
    contacts: null,
    schedule: { enabled: false, recipientIds: [], slots: DEFAULT_SLOTS.map((s) => ({ ...s })) },
    runs: {},
    lastTickAt: null,
  };
}

async function readRow(): Promise<{ settings: WhatsAppSettings; version: Date | null }> {
  const row = await prisma.dataset.findUnique({ where: { id: SETTINGS_ROW_ID } });
  const d = defaultSettings();
  if (!row) return { settings: d, version: null };
  const parsed = JSON.parse(row.json) as Partial<WhatsAppSettings>;
  const rawSlots: ScheduleSlot[] = Array.isArray(parsed.schedule?.slots) ? parsed.schedule!.slots : [];
  const mergedSlots = DEFAULT_SLOTS.map((def) => {
    const existing = rawSlots.find((s) => s.id === def.id);
    return existing ? { ...def, ...existing } : { ...def };
  });
  const customSlots = rawSlots.filter((s) => !DEFAULT_SLOTS.some((def) => def.id === s.id));

  return {
    settings: {
      ...d,
      ...parsed,
      schedule: {
        ...d.schedule,
        ...(parsed.schedule || {}),
        slots: [...mergedSlots, ...customSlots],
      },
      runs: parsed.runs || {},
      lastTickAt: parsed.lastTickAt || null,
    },
    version: row.updatedAt,
  };
}

export async function readSettings(): Promise<WhatsAppSettings> {
  return (await readRow()).settings;
}

/** Writes only if nobody else wrote since `version`; false on conflict. */
async function writeRow(settings: WhatsAppSettings, version: Date | null): Promise<boolean> {
  const json = JSON.stringify(settings);
  if (!version) {
    try {
      await prisma.dataset.create({ data: { id: SETTINGS_ROW_ID, json } });
      return true;
    } catch {
      return false; // created by someone else in the meantime
    }
  }
  const res = await prisma.dataset.updateMany({
    where: { id: SETTINGS_ROW_ID, updatedAt: version },
    // Set explicitly: the lock depends on updatedAt changing on every write.
    data: { json, updatedAt: new Date() },
  });
  return res.count === 1;
}

/** Read-modify-write with retry. `change` may throw to abort without writing. */
export async function updateSettings(change: (s: WhatsAppSettings) => void): Promise<WhatsAppSettings> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { settings, version } = await readRow();
    change(settings);
    if (await writeRow(settings, version)) return settings;
  }
  throw new Error("The settings were being changed at the same moment. Please try again.");
}
