import { NextResponse } from "next/server";
import { getDatasetGzip, getDatasetJson } from "@/lib/dataset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* GET /api/data          → full dataset (ETag / 304 when unchanged)
   GET /api/data?meta=1   → { meta, etag } only — cheap change check used by
                            the client store's poller (src/lib/use-dataset.ts)
   GET /api/data?refresh=1 → force a Google Sheet re-sync first */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const forceRefresh =
      url.searchParams.get("refresh") === "1" ||
      url.searchParams.get("sync") === "1" ||
      url.searchParams.get("force") === "1";
    const entry = await getDatasetJson(forceRefresh);
    const { data, json, etag } = entry;

    if (url.searchParams.get("meta") === "1") {
      return NextResponse.json(
        { meta: data.meta, etag },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const headers = {
      ETag: etag,
      "Cache-Control": forceRefresh ? "no-store, must-revalidate" : "private, no-cache",
    };
    if (!forceRefresh && req.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers });
    }
    const jsonHeaders = { ...headers, "Content-Type": "application/json; charset=utf-8", Vary: "Accept-Encoding" };
    if (/\bgzip\b/.test(req.headers.get("accept-encoding") || "")) {
      return new Response(new Uint8Array(await getDatasetGzip(entry)), {
        headers: { ...jsonHeaders, "Content-Encoding": "gzip" },
      });
    }
    return new Response(json, { headers: jsonHeaders });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
