import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import SideNav from "./side-nav";
import Ticker from "./ticker";
import "./compact.css";
// import GlobalJarvis from "./global-jarvis";

// Scrolling "Daily PO Tracker" bar above every dashboard page: hidden for now on request.
// Set to true to show it again (the bar itself is unchanged in ./ticker.tsx).
const SHOW_TICKER = false;

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  return (
    <div className="h-screen flex bg-slate-50">
      <SideNav email={session.user?.email ?? ""} />
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {SHOW_TICKER && <Ticker />}
        {/* dash-compact: tighter spacing, headings and tables on every
            dashboard page (see ./compact.css). Remove it to undo. */}
        <div className="dash-compact flex-1 overflow-y-auto bg-[#f8fafc]">{children}</div>
      </main>
      {/* GlobalJarvis voice / audio record assistant removed as requested */}
    </div>
  );
}
