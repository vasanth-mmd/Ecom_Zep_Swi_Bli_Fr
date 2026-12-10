import { getDatasetJson } from "@/lib/dataset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { json } = await getDatasetJson();
    return new Response("window.TRADE_FR=" + json + ";", {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "no-store, must-revalidate",
      },
    });
  } catch (e: any) {
    return new Response("/* dataset error: " + e.message + " */", {
      headers: { "Content-Type": "text/javascript" }, status: 500,
    });
  }
}
