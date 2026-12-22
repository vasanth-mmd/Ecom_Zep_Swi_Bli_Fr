/* ============================================================
   Blinkit keeps its own PO Status names, exactly as in its sheet,
   instead of the standard COMPLETED / EXPIRED / OPEN used for
   Swiggy and Zepto. Blinkit renamed its statuses in Oct 2026; the
   Jun-Sep names count under the matching new name:
     Fully Supplied Po      -> PO Fully Serviced
     Partially Supplied PO  -> PO Partially Serviced
     Zero Supply Po         -> Zero Fill PO
   ============================================================ */

export const BLINKIT_FULLY = "PO Fully Serviced";
export const BLINKIT_PARTIAL = "PO Partially Serviced";
export const BLINKIT_ZERO = "Zero Fill PO";
export const BLINKIT_STATUSES = [BLINKIT_FULLY, BLINKIT_PARTIAL, BLINKIT_ZERO];

/**
 * Blinkit only, set by the website (not in the sheet): a line whose Po Expiry Date is after the
 * latest Blinkit PO date in the data is still open (see buildFromRecords). Deliberately not in
 * BLINKIT_STATUSES: those are the statuses fill rate counts, and an open PO isn't final yet.
 */
export const BLINKIT_OPEN = "Open PO";

/** Trades whose PO Status filter lists only their own names (no standard OPEN / EXPIRED). */
export const OWN_STATUS_TRADES = new Set(["Blinkit"]);

/** Blinkit's status name for a sheet value, or null when it is none of the known names. */
export function blinkitStatusName(raw: string): string | null {
  const s = raw.toLowerCase();
  if (s.includes("fully")) return BLINKIT_FULLY;
  if (s.includes("partial")) return BLINKIT_PARTIAL;
  if (s.includes("zero")) return BLINKIT_ZERO;
  return null;
}
