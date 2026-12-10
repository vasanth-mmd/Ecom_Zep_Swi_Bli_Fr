import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getDataset } from "@/lib/dataset";
import { getCleaningReports, getSheetTargets, type CleaningReport } from "@/lib/gsheet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* GET /api/data-quality            -> findings of the last Dump_Data cleaning
                                       (re-syncs first if they are older than GSHEET_TTL_MS)
   GET /api/data-quality?refresh=1  -> re-sync the sheets now, then report
   Used by the Mapping Check page: PO lines whose City / Category / Region /
   MMD Item Code did not map, and the mapping file to fix. A re-sync also
   refreshes the dashboard data, so the page and the site always agree. */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const force = new URL(req.url).searchParams.get("refresh") === "1";
  const ttlMs = Number(process.env.GSHEET_TTL_MS) || 3 * 60_000;
  const expected = getSheetTargets().filter((t) => t.dump).map((t) => t.dump!.kind);
  if (!expected.length) {
    return NextResponse.json(
      { error: "No trade reads its Dump_Data tab (GSHEET_SWIGGY_SOURCE / GSHEET_ZEPTO_SOURCE are set to data_source)." },
      { status: 404 }
    );
  }

  const isFresh = () => {
    const r = getCleaningReports();
    return expected.every((k) => {
      const rep = r[k];
      return rep && !rep.error && Date.now() - Date.parse(rep.checkedAt) < ttlMs;
    });
  };

  if (force || !isFresh()) {
    try {
      await getDataset(true); // fetch + clean + rebuild the dashboard data
    } catch {
      // the failure is recorded on the trade's report below
    }
  }

  const all = getCleaningReports();
  const reports = expected.map((k) => all[k]).filter(Boolean) as CleaningReport[];
  if (!reports.length) {
    return NextResponse.json(
      { error: "Could not read the Google Sheets yet. Check that GSHEET_SWIGGY_ID / GSHEET_ZEPTO_ID are set and the sheets are shared." },
      { status: 503 }
    );
  }
  return NextResponse.json({ reports, ttlMs }, { headers: { "Cache-Control": "no-store" } });
}
