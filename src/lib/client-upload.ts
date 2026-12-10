"use client";

/* Triggers /api/sync-gsheet, which re-fetches the live Google Sheet on the
   server and stores the parsed dataset — nothing is parsed or uploaded from
   the browser anymore, the sheet itself is the source of truth. Gated only
   by the dashboard's own login (session cookie sent automatically), no
   separate admin passcode — it's just a read of the sheet. */
export async function syncFromGsheet() {
  const r = await fetch("/api/sync-gsheet");
  const d = await r.json().catch(() => ({ error: `Server returned an unexpected response (HTTP ${r.status})` }));
  if (!r.ok || !d.ok) {
    // Graceful fallback to direct live data refresh
    const r2 = await fetch("/api/data?refresh=1");
    if (r2.ok) {
      const d2 = await r2.json();
      return {
        ok: true,
        message: `Live data refreshed from Google Sheets: ${d2.meta?.rows?.toLocaleString("en-IN") || 0} rows, ${d2.meta?.po_count?.toLocaleString("en-IN") || 0} POs`,
        meta: d2.meta,
      };
    }
    const err = new Error(d.error || "Sync failed") as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return d as { ok: true; message: string; meta: unknown };
}

/* Parses an .xlsx/.xls/.csv file in the browser (same "Raw Data" column
   format as the Google Sheet), gzips the extracted rows and posts them to
   /api/upload. Requires the admin passcode — this writes data, unlike the
   read-only sheet sync above. */
export async function uploadDataFile(file: File, adminCode: string) {
  const XLSX = await import("xlsx");
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", cellDates: true });
  const sheet = wb.Sheets["Data_Source"] || wb.Sheets["Raw Data"] || wb.Sheets[wb.SheetNames[0]];
  const recs = XLSX.utils.sheet_to_json(sheet, { defval: "" }) as any[];
  if (!recs.length) throw new Error("No data rows found in the file");

  const json = JSON.stringify(recs);
  let body: BodyInit = json;
  let contentEncoding: string | null = null;
  if (typeof CompressionStream !== "undefined") {
    const cs = new CompressionStream("gzip");
    const stream = new Blob([json]).stream().pipeThrough(cs);
    body = await new Response(stream).arrayBuffer();
    contentEncoding = "gzip";
  }
  

  const r = await fetch("/api/upload", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-admin-code": adminCode,
      ...(contentEncoding ? { "Content-Encoding": contentEncoding } : {}),
    },
    body,
  });
  const d = await r.json().catch(() => ({ error: `Server returned an unexpected response (HTTP ${r.status})` }));
  if (!r.ok || !d.ok) {
    const err = new Error(d.error || "Upload failed") as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return d as { ok: true; message: string; meta: unknown };
}
