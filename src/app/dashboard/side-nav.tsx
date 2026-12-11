"use client";

import { useEffect, useState, useRef, useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { dateRangeLabel } from "@/lib/date-range";
import { useDataset } from "@/lib/use-dataset";

interface NavItem {
  href: string;
  label: string;
  icon: string;
  badge?: string;
  badgeColor?: string;
}

interface NavSection {
  id: string;
  title: string;
  shortTitle?: string;
  icon: string
  items: NavItem[];
}

const navSections: NavSection[] = [
  {
    id: "core",
    title: "Core Intelligence",
    shortTitle: "Intelligence",
    icon: "⊞",
    items: [
      // { href: "/dashboard", label: "Overview", icon: "▦" },
      { href: "/dashboard/automation-hub", label: "Trade Automation Hub", icon: "⚡", badge: "LIVE", badgeColor: "emerald" },
      { href: "/dashboard/priority-po", label: "Priority PO Dispatch", icon: "🚨", badge: "URGENT", badgeColor: "rose" },
      { href: "/dashboard/growth-intelligence", label: "City & SKU Growth Intel", icon: "🌐", badge: "NEW", badgeColor: "amber" },
      { href: "/dashboard/heatmap", label: "Performance Heatmap", icon: "🔥", badge: "NEW", badgeColor: "amber" },
      // { href: "/dashboard/opportunity", label: "Opportunity Loss & Recovery", icon: "💡", badge: "NEW", badgeColor: "sky" },
      // { href: "/dashboard/trending-analysis", label: "Trending & Trajectory", icon: "📈", badge: "NEW", badgeColor: "indigo" },
    ],
  },


  // The Commanded DashboardPage Will Be Use In Future.

  {
    id: "operations",
    title: "Operations & Supply",
    shortTitle: "Operations",
    icon: "📦",
    items: [
      { href: "/dashboard/custom-report", label: "Custom Report Studio", icon: "📥", badge: "BUILDER", badgeColor: "orange" },
      { href: "/dashboard/month-compare", label: "Month-on-Month Compare", icon: "⚖️" },
      // { href: "/dashboard/full", label: "Full Dashboard", icon: "📊" },
      // { href: "/dashboard/reports", label: "Detailed Reports", icon: "📋" },
      { href: "/dashboard/daily-po", label: "Daily PO & Gap Tracker", icon: "📅" },
      // { href: "/dashboard/po-raising", label: "Daily PO Raising", icon: "📦", badge: "NEW", badgeColor: "emerald" },
      // { href: "/dashboard/po-supply-tracker", label: "PO Raising & Supply Tracker", icon: "🚚" },
      // { href: "/dashboard/duplicate-po", label: "Duplicate & Amended PO", icon: "📑", badge: "NEW", badgeColor: "violet" },
    ],
  },
  {
    id: "drilldown",
    title: "Drill-Down & Matrix",
    shortTitle: "Drilldown",
    icon: "🏙️",
    items: [
      // { href: "/dashboard/city-sku", label: "City SKU Performance", icon: "🏙️" },
      { href: "/dashboard/fry-summary", label: "FR % Summary", icon: "🧮" },
      // { href: "/dashboard/scanner", label: "Store & SKU Scanner", icon: "📱", badge: "NEW", badgeColor: "sky" },
    ],
  },
  {
    id: "automation",
    title: "Automation & AI",
    shortTitle: "Automation",
    icon: "⚡",
    items: [
      { href: "/dashboard/whatsapp-reports", label: "WhatsApp Automation & PDF", icon: "💬", badge: "NEW", badgeColor: "emerald" },
      { href: "/dashboard/fill-rate-report", label: "Fill-Rate Report & Auto-Send", icon: "📊", badge: "NEW", badgeColor: "amber" },
      { href: "/dashboard/mapping-check", label: "Data Cleaning & Mapping Check", icon: "🧹", badge: "CHECK", badgeColor: "rose" },
      // { href: "/dashboard/category-po-details", label: "Category PO Details Send", icon: "📦", badge: "NEW", badgeColor: "teal" },
      // { href: "/dashboard/ai", label: "Jarvis AI Intelligence", icon: "🤖" },
    ],
  },
  // {
  //   id: "system",
  //   title: "System & Management",
  //   shortTitle: "System",
  //   icon: "📁",
  //   items: [
  //     { href: "/dashboard/data-source", label: "Data Source & Reference", icon: "📁" },
  //     { href: "/dashboard/upload", label: "Sync Data", icon: "🔄" },
  //   ],
  // },
];

type Theme = "dark" | "light";

export default function SideNav({ email }: { email: string }) {
  const path = usePathname();
  const [, startTransition] = useTransition();

  // Desktop & default collapse state (persisted)
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);

  // Mobile state: "mini" (docked slim rail), "expanded" (full drawer), or "hidden" (100% full screen for tables)
  const [mobileState, setMobileState] = useState<"mini" | "expanded" | "hidden">("mini");
  const [isMobile, setIsMobile] = useState<boolean>(false);

  // Accordion state for expanded sections
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    core: true,
    operations: false,
    drilldown: false,
    automation: false,
    system: false,
  });

  // Hovered / active flyout section for collapsed mode popovers
  const [activeFlyoutSection, setActiveFlyoutSection] = useState<string | null>(null);
  const flyoutTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Theme state: "dark" or "light" (defaulting to low-contrast light mode)
  const [theme, setTheme] = useState<Theme>("light");

  // Trade date ranges fetched from data API
  const { data: dataset } = useDataset();
  const [tradeRanges, setTradeRanges] = useState<{ name: string; label: string }[]>([]);

  // Track screen size
  useEffect(() => {
    const checkScreen = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (mobile) {
        // default to mini rail on mobile so it doesn't eat screen space
        setMobileState((prev) => (prev === "hidden" ? "hidden" : "mini"));
      }
    };
    checkScreen();
    window.addEventListener("resize", checkScreen);
    return () => window.removeEventListener("resize", checkScreen);
  }, []);

  // Load preferences from localStorage on mount
  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem("nav-theme") as Theme | null;
      if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);

      const savedCollapsed = window.localStorage.getItem("nav-collapsed");
      if (savedCollapsed !== null) {
        setIsCollapsed(savedCollapsed === "true");
      }
    } catch { }
  }, []);

  // Ensure active section is open when path changes
  useEffect(() => {
    const activeSection = navSections.find((sec) =>
      sec.items.some((it) => (it.href === "/dashboard" ? path === "/dashboard" : path.startsWith(it.href)))
    );
    if (activeSection) {
      setOpenSections((prev) => ({ ...prev, [activeSection.id]: true }));
    }
    // close flyout on navigation
    setActiveFlyoutSection(null);
  }, [path]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatusText, setSyncStatusText] = useState<string | null>(null);

  async function handleLiveSync() {
    if (isSyncing) return;
    setIsSyncing(true);
    setSyncStatusText("Syncing GSheets…");
    try {
      // meta=1: the server still re-syncs the sheet, but we skip downloading 8 MB we are about to reload anyway
      const res = await fetch("/api/data?refresh=1&meta=1", { cache: "no-store" });
      if (!res.ok) throw new Error("Sync failed");
      setSyncStatusText("Synced! Reloading…");
      setTimeout(() => {
        window.location.reload();
      }, 500);
    } catch {
      setSyncStatusText("Sync Failed");
      setTimeout(() => setSyncStatusText(null), 3000);
    } finally {
      setIsSyncing(false);
    }
  }

  // Trade date ranges from the shared dataset (no separate download)
  useEffect(() => {
    const d = dataset;
    if (!d || !d.dims || !Array.isArray(d.dims.trade) || !Array.isArray(d.rows)) return;
    const trades: string[] = d.dims.trade;
    const minD = new Array(trades.length).fill(0);
    const maxD = new Array(trades.length).fill(0);
    for (const r of d.rows as number[][]) {
      const t = r[1],
        dt = r[11];
      if (t !== undefined && dt > 0) {
        if (!minD[t] || dt < minD[t]) minD[t] = dt;
        if (!maxD[t] || dt > maxD[t]) maxD[t] = dt;
      }
    }
    setTradeRanges(
      trades
        .map((name, i) => ({ name, label: dateRangeLabel(minD[i], maxD[i]) }))
        .filter((x) => x.label)
    );
  }, [dataset]);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem("nav-theme", next);
      } catch { }
      return next;
    });
  };

  const toggleCollapse = () => {
    if (isMobile) {
      setMobileState((prev) => (prev === "expanded" ? "mini" : "expanded"));
    } else {
      setIsCollapsed((prev) => {
        const next = !prev;
        try {
          window.localStorage.setItem("nav-collapsed", String(next));
        } catch { }
        return next;
      });
    }
  };

  const toggleSection = (sectionId: string) => {
    setOpenSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  };

  const handleFlyoutEnter = (sectionId: string) => {
    if (flyoutTimerRef.current) clearTimeout(flyoutTimerRef.current);
    setActiveFlyoutSection(sectionId);
  };

  const handleFlyoutLeave = () => {
    flyoutTimerRef.current = setTimeout(() => {
      setActiveFlyoutSection(null);
    }, 200);
  };

  const isDark = theme === "dark";

  // Effective collapsed state based on mobile vs desktop
  const effectivelyCollapsed = isMobile ? mobileState === "mini" : isCollapsed;
  const isHiddenOnMobile = isMobile && mobileState === "hidden";

  // Palette styles matching high-readability light black typography
  const styles = {
    // Outer sidebar container
    container: isDark
      ? "bg-slate-900/95 text-slate-200 border-slate-800 shadow-xl"
      : "bg-white/95 text-slate-800 border-slate-200/90 shadow-xs",

    // MacOS Dots
    dotRed: "bg-[#ff5f57] border border-black/10 shadow-xs",
    dotYellow: "bg-[#febc2e] border border-black/10 shadow-xs",
    dotGreen: "bg-[#28c840] border border-black/10 shadow-xs",

    // Collapse chevron button
    chevronBtn: isDark
      ? "bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 shadow-xs"
      : "bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300/80 shadow-xs",

    // Section title
    sectionHeader: isDark
      ? "text-slate-400 font-black uppercase tracking-wider text-[10px]"
      : "text-slate-600 font-black uppercase tracking-wider text-[10px]",

    // Tree lines
    treeGuide: isDark ? "border-slate-800" : "border-slate-300",

    // Menu Item States - crisp "light black" (text-slate-800) in light mode
    idleItem: isDark
      ? "text-slate-300 hover:text-white hover:bg-slate-800/70 font-semibold"
      : "text-slate-800 hover:text-black hover:bg-slate-100 font-semibold",

    activeItem: isDark
      ? "bg-indigo-950/70 text-indigo-200 font-bold shadow-xs border border-indigo-700/60"
      : "bg-indigo-50 text-indigo-950 font-bold shadow-xs border border-indigo-300/90 ring-1 ring-indigo-400/30",

    // Flyout popout menu
    flyout: isDark
      ? "bg-slate-900/98 border border-slate-800 text-slate-100 shadow-2xl"
      : "bg-white/98 border border-slate-200 text-slate-900 shadow-xl",

    // Bottom Action Card
    actionCard: isDark
      ? "bg-slate-800/40 border-slate-800 text-slate-300"
      : "bg-slate-50 border-slate-200/90 text-slate-800",

    actionBtn:
      "bg-slate-900 hover:bg-black text-white shadow-xs font-black",

    // Footer
    footerBorder: isDark ? "border-slate-800" : "border-slate-200",
    mutedText: isDark ? "text-slate-400" : "text-slate-600 font-medium",
  };

  return (
    <>
      {/* ── MOBILE FULL-SCREEN TRIGGER BUTTON (Shown only when user hides the navbar on mobile) ── */}
      {isHiddenOnMobile && (
        <button
          type="button"
          onClick={() => setMobileState("mini")}
          className="md:hidden fixed top-2.5 left-2.5 z-50 flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/90 text-white border border-white/20 shadow-2xl backdrop-blur-md text-xs font-bold active:scale-95 transition"
          title="Show Navigation Bar"
        >
          <div className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#ff5f57]" />
            <span className="w-2 h-2 rounded-full bg-[#febc2e]" />
            <span className="w-2 h-2 rounded-full bg-[#28c840]" />
          </div>
          <span>Menu</span>
        </button>
      )}

      {/* ── MOBILE BACKDROP FOR EXPANDED DRAWER ── */}
      {isMobile && mobileState === "expanded" && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs transition-opacity"
          onClick={() => setMobileState("mini")}
        />
      )}

      {/* ── MAIN SLEEK SIDEBAR CONTAINER ── */}
      <aside
        className={`shrink-0 flex flex-col h-full border-r backdrop-blur-2xl transition-all duration-300 ease-in-out select-none ${styles.container
          } ${
          // Mobile state handling
          isMobile
            ? isHiddenOnMobile
              ? "w-0 overflow-hidden border-none opacity-0 pointer-events-none"
              : mobileState === "expanded"
                ? "fixed inset-y-0 left-0 z-50 w-[270px] shadow-2xl"
                : "w-[60px] relative z-30"
            : // Desktop state handling
            isCollapsed
              ? "w-[72px]"
              : "w-[260px]"
          }`}
      >
        {/* ── TOP HEADER: MAC-STYLE WINDOW DOTS & COLLAPSE CHEVRON BUTTON ── */}
        <div className="px-3.5 pt-4 pb-3 flex items-center justify-between shrink-0 relative">
          {/* MacOS Window Dots (🔴 🟡 🟢) */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (isMobile) setMobileState("hidden");
                else toggleCollapse();
              }}
              title={isMobile ? "Hide to Full Screen" : "Toggle Collapse"}
              className={`w-3 h-3 rounded-full cursor-pointer transition hover:scale-110 ${styles.dotRed}`}
            />
            <button
              type="button"
              onClick={toggleCollapse}
              title="Toggle Mini / Expand"
              className={`w-3 h-3 rounded-full cursor-pointer transition hover:scale-110 ${styles.dotYellow}`}
            />
            <button
              type="button"
              onClick={toggleTheme}
              title={`Switch to ${isDark ? "Light" : "Dark"} Mode`}
              className={`w-3 h-3 rounded-full cursor-pointer transition hover:scale-110 ${styles.dotGreen}`}
            />
          </div>

          {/* Circular Collapse / Expand Chevron Button (Positioned at right edge like in the image) */}
          <button
            type="button"
            onClick={toggleCollapse}
            aria-label={effectivelyCollapsed ? "Expand Navigation" : "Collapse Navigation"}
            className={`w-6 h-6 rounded-full flex items-center justify-center transition-all cursor-pointer ${styles.chevronBtn
              } ${effectivelyCollapsed ? "mx-auto mt-2" : ""}`}
            title={effectivelyCollapsed ? "Expand to Full View" : "Collapse to Slim Rail"}
          >
            <svg
              className="w-3.5 h-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {effectivelyCollapsed ? (
                <polyline points="9 18 15 12 9 6" />
              ) : (
                <polyline points="15 18 9 12 15 6" />
              )}
            </svg>
          </button>
        </div>

        {/* ── MILKY MIST BRAND LOGO PROMINENTLY AT THE VERY TOP ── */}
        <div className={`px-3 pt-1 pb-3 shrink-0 border-b ${styles.footerBorder}`}>
          {effectivelyCollapsed ? (
            /* Collapsed View: Centered Milky Mist Logo Badge */
            <div className="flex flex-col items-center gap-1 pt-1">
              <Link
                href="/dashboard/fry-summary"
                className="w-11 h-11 rounded-2xl bg-white p-1.5 border border-white/80 shadow-md flex items-center justify-center cursor-pointer hover:scale-110 active:scale-95 transition-transform"
                title="Milky Mist · Quick Commerce Trade"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/milky-mist-logo.png"
                  alt="Milky Mist Logo"
                  className="w-full h-full object-contain"
                />
              </Link>
              <span className="w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-black/40" title="Online" />
            </div>
          ) : (
            /* Expanded View: Prominent Milky Mist Brand Card at the Top */
            <div className="space-y-2 pt-1">
              <Link
                href="/dashboard/fry-summary"
                className="flex items-center gap-3 p-2 rounded-2xl bg-white border border-white/80 shadow-md hover:shadow-lg transition-all group"
                title="Milky Mist Home Dashboard"
              >
                <div className="h-9 w-auto px-1 flex items-center justify-center shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/milky-mist-logo.png"
                    alt="Milky Mist Logo"
                    className="h-7 w-auto object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1 border-l border-slate-200 pl-2.5">
                  <div className="text-[10px] font-black tracking-widest text-[#12275e] dark:text-slate-100 uppercase flex items-center gap-1">
                    <span>TRADE INTEL</span>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  </div>
                  <div className="text-[10px] leading-tight font-black tracking-tight uppercase flex flex-wrap items-center gap-x-1 mt-0.5">
                    <span className="text-[#e65c00] font-black">Swiggy</span>
                    <span className="text-slate-400 font-bold">·</span>
                    <span className="text-[#7c3aed] font-black">Zepto</span>
                    <span className="text-slate-400 font-bold">·</span>
                    <span className="text-[#b58900] dark:text-yellow-400 font-black">Blinkit</span>
                  </div>
                </div>
              </Link>
            </div>
          )}
        </div>

        {/* ── SCROLLABLE NAVIGATION LIST ── */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-2 space-y-4 custom-scrollbar">
          {/* Main Section Header */}
          <div className="space-y-2">
            {!effectivelyCollapsed ? (
              <div className="px-2 text-[10px] font-black uppercase tracking-widest text-slate-600 dark:text-slate-400 flex items-center justify-between">
                <span>MAIN</span>
                {isMobile && (
                  <button
                    type="button"
                    onClick={() => setMobileState("hidden")}
                    className="text-[9px] px-1.5 py-0.5 rounded bg-white/10 text-orange-400 font-bold hover:bg-white/20"
                    title="Hide navigation bar to give 100% space to data tables"
                  >
                    Hide (Full Screen)
                  </button>
                )}
              </div>
            ) : (
              <div className="text-center text-[9px] font-black tracking-wider text-slate-400 dark:text-slate-400 uppercase">
                {isMobile ? (
                  <button
                    type="button"
                    onClick={() => setMobileState("hidden")}
                    title="Hide Rail"
                    className="text-[8px] text-orange-400 font-black hover:underline"
                  >
                    HIDE
                  </button>
                ) : (
                  "•"
                )}
              </div>
            )}

            {/* Render Each Section */}
            {navSections.map((sec) => {
              const isSectionOpen = openSections[sec.id] ?? false;
              const hasActiveChild = sec.items.some((it) =>
                it.href === "/dashboard" ? path === "/dashboard" : path.startsWith(it.href)
              );

              return (
                <div
                  key={sec.id}
                  className="relative"
                  onMouseEnter={() => effectivelyCollapsed && handleFlyoutEnter(sec.id)}
                  onMouseLeave={() => effectivelyCollapsed && handleFlyoutLeave()}
                >
                  {/* COLLAPSED VIEW: Direct Icon Link for Single Item or Floating Flyout Menu for Multi-Item */}
                  {effectivelyCollapsed ? (
                    <div className="flex justify-center py-1">
                      {sec.items.length === 1 ? (
                        <Link
                          href={sec.items[0].href}
                          onClick={() => {
                            if (isMobile) setMobileState("mini");
                          }}
                          className={`w-10 h-10 rounded-xl flex items-center justify-center text-base transition-all cursor-pointer relative ${
                            hasActiveChild ? styles.activeItem : styles.idleItem
                          }`}
                          title={sec.items[0].label}
                        >
                          <span>{sec.items[0].icon || sec.icon}</span>
                          {hasActiveChild && (
                            <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                          )}
                        </Link>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setActiveFlyoutSection((cur) => (cur === sec.id ? null : sec.id))
                            }
                            className={`w-10 h-10 rounded-xl flex items-center justify-center text-base transition-all cursor-pointer relative ${
                              hasActiveChild ? styles.activeItem : styles.idleItem
                            }`}
                            title={sec.title}
                          >
                            <span>{sec.icon}</span>
                            {hasActiveChild && (
                              <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-orange-500 animate-pulse" />
                            )}
                          </button>

                          {/* FLOATING FLYOUT POPOVER CARD */}
                          {activeFlyoutSection === sec.id && (
                            <div
                              className={`absolute left-full top-0 ml-3 z-50 w-56 rounded-2xl p-2.5 backdrop-blur-2xl ${styles.flyout}`}
                              onMouseEnter={() => handleFlyoutEnter(sec.id)}
                              onMouseLeave={handleFlyoutLeave}
                            >
                              <div className="flex items-center justify-between pb-2 mb-1.5 border-b border-white/10 dark:border-white/10">
                                <span className="text-xs font-black flex items-center gap-1.5">
                                  <span>{sec.icon}</span>
                                  <span>{sec.title}</span>
                                </span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-orange-500/20 text-orange-400 font-extrabold uppercase">
                                  {sec.items.length} views
                                </span>
                              </div>

                              <div className="space-y-1">
                                {sec.items.map((it) => {
                                  const active =
                                    it.href === "/dashboard"
                                      ? path === "/dashboard"
                                      : path.startsWith(it.href);
                                  return (
                                    <Link
                                      key={it.href}
                                      href={it.href}
                                      onClick={() => {
                                        setActiveFlyoutSection(null);
                                        if (isMobile) setMobileState("mini");
                                      }}
                                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-semibold transition group ${
                                        active ? styles.activeItem : styles.idleItem
                                      }`}
                                    >
                                      <span className="flex items-center gap-2 truncate">
                                        <span className="text-sm shrink-0">{it.icon}</span>
                                        <span className="truncate">{it.label}</span>
                                      </span>
                                      {it.badge && (
                                        <span
                                          className={`px-1.5 py-0.2 text-[8px] font-black uppercase rounded shrink-0 ${
                                            it.badgeColor === "rose"
                                              ? "bg-rose-500/20 text-rose-400"
                                              : it.badgeColor === "emerald"
                                              ? "bg-emerald-500/20 text-emerald-400"
                                              : it.badgeColor === "amber"
                                              ? "bg-amber-500/20 text-amber-400"
                                              : "bg-indigo-500/20 text-indigo-400"
                                          }`}
                                        >
                                          {it.badge}
                                        </span>
                                      )}
                                    </Link>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ) : sec.items.length === 1 ? (
                    /* EXPANDED VIEW: Single Dashboard Item - Shown directly in side nav without accordion */
                    (() => {
                      const it = sec.items[0];
                      const active =
                        it.href === "/dashboard"
                          ? path === "/dashboard"
                          : path.startsWith(it.href);

                      return (
                        <Link
                          href={it.href}
                          onClick={() => {
                            if (isMobile) setMobileState("mini");
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer group ${
                            active ? styles.activeItem : styles.idleItem
                          }`}
                          title={it.label}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span className="text-sm shrink-0">{it.icon || sec.icon}</span>
                            <span className="truncate tracking-wide">{it.label}</span>
                          </span>

                          {it.badge && (
                            <span
                              className={`px-1.5 py-0.2 text-[8px] font-black uppercase rounded shrink-0 ${
                                it.badgeColor === "rose"
                                  ? "bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/30"
                                  : it.badgeColor === "emerald"
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30"
                                  : it.badgeColor === "amber"
                                  ? "bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30"
                                  : "bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-500/30"
                              }`}
                            >
                              {it.badge}
                            </span>
                          )}
                        </Link>
                      );
                    })()
                  ) : (
                    /* EXPANDED VIEW: Tree Layout with Accordion & Visual Connector Lines */
                    <div className="space-y-1">
                      {/* Section Accordion Trigger */}
                      <button
                        type="button"
                        onClick={() => toggleSection(sec.id)}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer group ${
                          hasActiveChild ? "text-orange-600 dark:text-orange-400 font-extrabold" : styles.idleItem
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className="text-sm shrink-0">{sec.icon}</span>
                          <span className="truncate tracking-wide">{sec.title}</span>
                        </span>
                        <svg
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            isSectionOpen ? "rotate-180" : ""
                          } ${hasActiveChild ? "text-orange-500" : "text-slate-500"}`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </button>

                      {/* Tree-Connected Child Items */}
                      {isSectionOpen && (
                        <div className="relative pl-4 ml-3 space-y-1 mt-0.5">
                          {/* Tree Vertical Guide Line (Matching the reference screenshot) */}
                          <div
                            className={`absolute left-1.5 top-1 bottom-2 w-px border-l ${styles.treeGuide}`}
                          />

                          {sec.items.map((it) => {
                            const active =
                              it.href === "/dashboard"
                                ? path === "/dashboard"
                                : path.startsWith(it.href);

                            return (
                              <div key={it.href} className="relative">
                                {/* Tree Horizontal Connector Branch */}
                                <div
                                  className={`absolute -left-2.5 top-1/2 w-2 h-px border-t ${styles.treeGuide}`}
                                />

                                <Link
                                  href={it.href}
                                  onClick={() => {
                                    if (isMobile) setMobileState("mini");
                                  }}
                                  className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs transition group ${active ? styles.activeItem : styles.idleItem
                                    }`}
                                >
                                  <span className="flex items-center gap-2 truncate">
                                    <span className="text-xs shrink-0 text-slate-500 dark:text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white">
                                      {it.icon}
                                    </span>
                                    <span className="truncate">{it.label}</span>
                                  </span>

                                  {it.badge && (
                                    <span
                                      className={`px-1.5 py-0.2 text-[8px] font-black uppercase rounded shrink-0 ${it.badgeColor === "rose"
                                        ? "bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/30"
                                        : it.badgeColor === "emerald"
                                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30"
                                          : it.badgeColor === "amber"
                                            ? "bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30"
                                            : "bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-500/30"
                                        }`}
                                    >
                                      {it.badge}
                                    </span>
                                  )}
                                </Link>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* ── QUICK TRADE CHANNELS SECTION ── */}
          <div className="pt-2 border-t border-slate-200/90 dark:border-white/10 space-y-2">
            {!effectivelyCollapsed ? (
              <div className="px-2 text-[10px] font-black uppercase tracking-widest text-slate-600 dark:text-slate-400 flex items-center justify-between">
                <span>TRADE CHANNELS</span>
                <span className="text-[9px] text-emerald-600 dark:text-emerald-400 font-bold">● LIVE</span>
              </div>
            ) : (
              <div className="text-center text-[9px] font-black text-slate-500">•</div>
            )}

            {effectivelyCollapsed ? (
              <div className="flex flex-col items-center gap-2 py-1">
                <div
                  className="w-8 h-8 rounded-full bg-orange-500/15 border border-orange-500/40 flex items-center justify-center text-orange-600 dark:text-orange-400 text-xs font-black cursor-pointer hover:scale-105 transition"
                  title="Swiggy Instamart"
                >
                  S
                </div>
                <div
                  className="w-8 h-8 rounded-full bg-purple-500/15 border border-purple-500/40 flex items-center justify-center text-purple-600 dark:text-purple-400 text-xs font-black cursor-pointer hover:scale-105 transition"
                  title="Zepto Quick Commerce"
                >
                  Z
                </div>
                {tradeRanges.some((t) => /blinkit/i.test(t.name)) && (
                  <div
                    className="w-8 h-8 rounded-full bg-yellow-400/20 border border-yellow-500/50 flex items-center justify-center text-yellow-700 dark:text-yellow-300 text-xs font-black cursor-pointer hover:scale-105 transition"
                    title="Blinkit Quick Commerce"
                  >
                    B
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5 px-1">
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50/90 dark:bg-white/[0.04] border border-slate-200/90 dark:border-white/10 text-xs shadow-2xs">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-orange-500 text-white font-black text-[10px] flex items-center justify-center shrink-0 shadow-2xs">
                      S
                    </span>
                    <span className="font-extrabold text-slate-800 dark:text-slate-100">Swiggy</span>
                  </div>
                  <span className="text-[10px] text-slate-600 dark:text-slate-400 font-mono font-medium">
                    {tradeRanges.find((t) => /swiggy/i.test(t.name))?.label || "1-16th Oct"}
                  </span>
                </div>

                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50/90 dark:bg-white/[0.04] border border-slate-200/90 dark:border-white/10 text-xs shadow-2xs">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-purple-600 text-white font-black text-[10px] flex items-center justify-center shrink-0 shadow-2xs">
                      Z
                    </span>
                    <span className="font-extrabold text-slate-800 dark:text-slate-100">Zepto</span>
                  </div>
                  <span className="text-[10px] text-slate-600 dark:text-slate-400 font-mono font-medium">
                    {tradeRanges.find((t) => /zepto/i.test(t.name))?.label || "1-16th Oct"}
                  </span>
                </div>

                {tradeRanges.some((t) => /blinkit/i.test(t.name)) && (
                  <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50/90 dark:bg-white/[0.04] border border-slate-200/90 dark:border-white/10 text-xs shadow-2xs">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-yellow-400 text-slate-900 font-black text-[10px] flex items-center justify-center shrink-0 shadow-2xs">
                        B
                      </span>
                      <span className="font-extrabold text-slate-800 dark:text-slate-100">Blinkit</span>
                    </div>
                    <span className="text-[10px] text-slate-600 dark:text-slate-400 font-mono font-medium">
                      {tradeRanges.find((t) => /blinkit/i.test(t.name))?.label}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ── BOTTOM ACTION CTA CARD & CONTROLS (Live Google Sheet Sync) ── */}
        <div className={`p-3 shrink-0 border-t ${styles.footerBorder} space-y-3`}>
          {effectivelyCollapsed ? (
            /* Collapsed Bottom Action: Centered Sync Button */
            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={handleLiveSync}
                disabled={isSyncing}
                title="Sync Live Google Sheets (Swiggy, Zepto & Blinkit)"
                className={`w-10 h-10 rounded-2xl flex items-center justify-center font-black text-base transition-transform hover:scale-110 active:scale-95 cursor-pointer ${styles.actionBtn} ${isSyncing ? "opacity-60 cursor-not-allowed" : ""}`}
              >
                <span className={isSyncing ? "animate-spin" : ""}>🔄</span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                title={`Switch to ${isDark ? "Light" : "Dark"} Mode`}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-xs hover:bg-slate-200 dark:hover:bg-white/10 transition cursor-pointer"
              >
                {isDark ? "🌙" : "☀️"}
              </button>

              <button
                type="button"
                onClick={() => signOut({ callbackUrl: "/" })}
                title="Sign out"
                className="w-8 h-8 rounded-xl flex items-center justify-center text-xs text-rose-500 hover:bg-rose-500/20 transition cursor-pointer"
              >
                🚪
              </button>
            </div>
          ) : (
            /* Expanded bottom: theme switcher & sign out (the "Live Sheet Sync" card is hidden;
               syncing is on the "Sync Data" button at the top of each page) */
            <div className="space-y-2.5">
              {/* Theme Toggle & Sign Out Bar */}
              <div className="flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-white/10 transition cursor-pointer ${styles.mutedText}`}
                >
                  <span>{isDark ? "🌙 Dark" : "☀️ Light"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => signOut({ callbackUrl: "/" })}
                  className="text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 px-2.5 py-1 rounded-xl transition cursor-pointer"
                >
                  Sign out
                </button>
              </div>

              {/* User Account ID */}
              <div className="px-2 pt-1 text-[10px] text-slate-600 dark:text-slate-400 truncate flex items-center justify-between font-mono font-medium">
                <span className="truncate">👤 {email || "trade@milkymist.com"}</span>
                <span className="text-[9px] text-emerald-600 dark:text-emerald-400 font-bold ml-1">● ONLINE</span>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}