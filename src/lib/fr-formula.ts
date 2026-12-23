/**
 * Fill Rate % = GRN Qty / PO Qty x 100.
 *
 * The one formula behind every Fill Rate % in the app: dashboards, reports, PDFs, WhatsApp
 * messages and the AI summary. It is always quantity based, never GRN value / PO value
 * (values stay available as PO Value, GRN Value and Gap Value; they are not a fill rate).
 * No PO quantity gives 0, never NaN or Infinity. Over-supply is not capped.
 */
export function fillRatePct(grnQty: number, poQty: number): number {
  return poQty > 0 ? (grnQty / poQty) * 100 : 0;
}
