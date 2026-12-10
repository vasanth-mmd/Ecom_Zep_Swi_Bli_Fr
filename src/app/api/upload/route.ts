import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { buildFromRecords, saveDataset } from "@/lib/dataset";
import zlib from "zlib";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  // Admin lock: uploads require the passcode from .env
  const pass = process.env.ADMIN_PASSCODE;
  if (!pass)
    return NextResponse.json({ error: "ADMIN_PASSCODE is not set in .env — set it and restart the server." }, { status: 500 });
  if (req.headers.get("x-admin-code") !== pass)
    return NextResponse.json({ error: "Invalid admin passcode" }, { status: 403 });

  try {
    // The client parses the .xlsx in the browser and posts the extracted
    // records as gzip-compressed JSON — keeps the request well under
    // Vercel's 4.5MB serverless body limit for larger trade data files.
    const raw = Buffer.from(await req.arrayBuffer());
    if (!raw.length) return NextResponse.json({ error: "No data received" }, { status: 400 });
    const jsonBuf = req.headers.get("content-encoding") === "gzip" ? zlib.gunzipSync(raw) : raw;
    const recs = JSON.parse(jsonBuf.toString("utf8"));
    if (!Array.isArray(recs) || !recs.length)
      return NextResponse.json({ error: "The Raw Data sheet is empty" }, { status: 400 });
    if (!("PO Number" in recs[0] || "PO_Number" in recs[0] || "po_number" in recs[0]))
      return NextResponse.json(
        { error: "Columns not recognised — expected 'PO Number', 'City', 'SKU Name', 'PO Qty', 'Po Value', 'GRN Qty', 'GRN Value' columns" },
        { status: 400 }
      );

    const data = buildFromRecords(recs);
    await saveDataset(data, "upload");

    return NextResponse.json({
      ok: true,
      meta: data.meta,
      message:
        `Stored in database: ${data.meta.rows.toLocaleString("en-IN")} PO lines, ` +
        `${data.meta.po_count.toLocaleString("en-IN")} POs, ${data.meta.date_min} → ${data.meta.date_max}`,
    });
  } catch (e: any) {
    return NextResponse.json({ error: "Could not process the file: " + e.message }, { status: 500 });
  }
}
