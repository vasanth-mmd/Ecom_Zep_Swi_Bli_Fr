"use client";

import { useState } from "react";
import Link from "next/link";
import SiteHeader from "./site-header";
import Reveal from "./reveal";
import ProductMarquee from "./product-marquee";
import TiltCard from "./tilt-card";
import Spotlight from "./spotlight";
import LiveBackground from "./live-background";

/* ─────────────────────────────────────────────────────────────────────────────
   ROYAL BLUE & LIGHT CREAM ENTERPRISE PORTAL
   • Warm, luxurious light cream canvas with rich royal blue ambient bloom
   • High-contrast royal navy typography with Swiggy, Zepto & Blinkit brand accents
   • Milky Mist product showcase marquee in elegant cream glass styling
   • Deep royal blue grounded footer
   ───────────────────────────────────────────────────────────────────────────── */

const TRADES = ["Swiggy Instamart", "Zepto", "Blinkit", "BigBasket", "Flipkart Minutes", "Amazon Fresh"];

interface ModuleItem {
  icon: string;
  title: string;
  category: "operations" | "analytics" | "automation";
  badge: string;
  body: string;
  href: string;
}

const MODULES: ModuleItem[] = [
  {
    icon: "⚡",
    title: "Trade Automation Hub",
    category: "automation",
    badge: "Dual Auto-Fetch",
    body: "Simultaneous automated fetching scripts for Zepto & Swiggy with live dual streaming consoles.",
    href: "/dashboard/automation-hub",
  },
  {
    icon: "▦",
    title: "Executive Overview",
    category: "analytics",
    badge: "Health Summary",
    body: "Headline fill-rate health, trade performance comparisons, and trajectory analytics upon sign in.",
    href: "/dashboard",
  },
  {
    icon: "🚨",
    title: "Priority PO Dispatch Center",
    category: "operations",
    badge: "Urgent Dispatch",
    body: "Urgency ranking and pick lists to immediately dispatch upcoming expiring POs before SLA breaches.",
    href: "/dashboard/priority-po",
  },
  {
    icon: "🔥",
    title: "Performance Heatmap Matrix",
    category: "analytics",
    badge: "Density Matrix",
    body: "Visual multi-dimensional density matrix — Category vs Day, City vs Day and SKU fulfilment velocity.",
    href: "/dashboard/heatmap",
  },
  {
    icon: "💡",
    title: "Opportunity Loss & Recovery",
    category: "analytics",
    badge: "Revenue Uplift",
    body: "Quantify lost revenue, simulate recovery scenarios and calculate profit gain potential across under-fulfilled SKUs.",
    href: "/dashboard/loss-recovery",
  },
  {
    icon: "📈",
    title: "Trending & Trajectory",
    category: "analytics",
    badge: "Velocity Forecast",
    body: "Trajectory analytics, demand acceleration and SKU velocity classification across all operating regions.",
    href: "/dashboard/trends",
  },
  {
    icon: "📦",
    title: "Daily PO Raising",
    category: "operations",
    badge: "Depot Timeline",
    body: "PO raising schedule timeline, grouped master tables and depot lead-time tracking for smooth warehouse dispatch.",
    href: "/dashboard/po-raising",
  },
  {
    icon: "📱",
    title: "Store & SKU Scanner",
    category: "operations",
    badge: "Barcode Audit",
    body: "Instant barcode scanner, product shelf life verification, HSN / GST and batch verification audit.",
    href: "/dashboard/scanner",
  },
  {
    icon: "💬",
    title: "WhatsApp Automation & PDF",
    category: "automation",
    badge: "Briefing Engine",
    body: "Automated briefings, high-resolution poster cards and executive PDF dispatch system sent directly to leads.",
    href: "/dashboard/whatsapp-pdf",
  },
  {
    icon: "🤖",
    title: "Jarvis AI Intelligence",
    category: "automation",
    badge: "Multi-Engine AI",
    body: "Ask natural language questions — Claude, GPT and Gemini collaborate in Team mode for unified insights.",
    href: "/dashboard/ai",
  },
];

const HIGHLIGHTS = [
  {
    icon: "⚡",
    title: "Parallel Auto-Ingestion",
    body: "Automated scripts sync live Google Sheets for Swiggy, Zepto & Blinkit in parallel with continuous background validation.",
    tag: "Multi-Trade Sync",
  },
  {
    icon: "🔍",
    title: "Cross-Dimensional Drill-Down",
    body: "Select any row in any table — Trade, Region, City, Depot or SKU — and every chart on the page instantly filters with it.",
    tag: "Zero-Latency Filter",
  },
  {
    icon: "🤖",
    title: "Multi-AI Synthesis",
    body: "Claude, GPT and Gemini review fill gaps collaboratively to draft root-cause insights and automated recovery pick lists.",
    tag: "Multi-Model AI",
  },
];

export default function HomePage() {
  const [moduleFilter, setModuleFilter] = useState<"all" | "operations" | "analytics" | "automation">("all");

  const filteredModules = moduleFilter === "all"
    ? MODULES
    : MODULES.filter((m) => m.category === moduleFilter);

  return (
    <main className="min-h-screen flex flex-col bg-transparent text-[#0F2454] relative selection:bg-blue-600/20 selection:text-[#0F2454] font-sans overflow-x-hidden">
      {/* ── Fixed Light Cream & Royal Blue Ambient Background ── */}
      <LiveBackground />
      <SiteHeader />

      {/* ── HERO SECTION: Royal Blue & Light Cream Composition ── */}
      <section className="relative z-10 w-full pt-12 sm:pt-20 pb-16 sm:pb-24 overflow-hidden">
        
        {/* ── ROYAL BLUE & LIGHT CREAM RADIAL GRADIENT BLOOM ── */}
        <div
          className="pointer-events-none absolute top-[40%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[72rem] h-[52rem] rounded-full -z-10"
          style={{
            background: "radial-gradient(ellipse 65% 55% at 50% 48%, rgba(37, 99, 235, 0.18) 0%, rgba(29, 78, 216, 0.09) 42%, rgba(254, 243, 199, 0.4) 65%, transparent 85%)",
            filter: "blur(55px)",
          }}
        />
        <div
          className="pointer-events-none absolute top-[36%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[44rem] h-[32rem] rounded-full -z-10"
          style={{
            background: "radial-gradient(circle at 50% 50%, rgba(59, 130, 246, 0.22) 0%, rgba(37, 99, 235, 0.1) 48%, transparent 75%)",
            filter: "blur(40px)",
          }}
        />

        <Spotlight>
          <div className="max-w-5xl mx-auto px-4 sm:px-6 text-center">

            {/* Milky Mist Official Enterprise Badge */}
            <div className="animate-fade-up inline-flex items-center gap-3 px-4 py-2 rounded-2xl bg-[#FFFDF9]/95 border border-[#1E3A8A]/15 shadow-md shadow-[#0F2454]/[0.04] backdrop-blur-xl mb-7 group hover:border-[#1D4ED8]/40 transition-all">
              <div className="h-7 px-2.5 py-0.5 rounded-lg bg-white border border-[#1E3A8A]/15 shadow-2xs flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/milky-mist-logo.png"
                  alt="Milky Mist Logo"
                  className="h-5 w-auto object-contain"
                />
              </div>
              <div className="h-4 w-px bg-[#1E3A8A]/15" />
              <span className="text-xs font-semibold tracking-wide text-[#0F2454]">
                Official Dairy Quick Commerce Intelligence
              </span>
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            </div>

            {/* Main Headline with Vivid Luminous Color Gradients */}
            {/* Font scales with the viewport (capped at 3.75rem) so "Real-Time Swiggy, Zepto & Blinkit" stays on one line */}
            <h1 className="animate-fade-up text-4xl sm:text-[clamp(2.25rem,5.6vw,3.75rem)] font-black tracking-tight text-[#0F2454] leading-[1.12] max-w-5xl mx-auto drop-shadow-xs">
              Real-Time{" "}
              <span className="bg-gradient-to-r from-[#FC8019] via-[#FF7A00] to-[#E65100] bg-clip-text text-transparent drop-shadow-[0_2px_12px_rgba(252,128,25,0.25)]">
                Swiggy
              </span>
              <span className="text-[#64748B] font-light">,</span>{" "}
              <span className="bg-gradient-to-r from-[#9333EA] via-[#7C3AED] to-[#6D28D9] bg-clip-text text-transparent drop-shadow-[0_2px_12px_rgba(124,58,237,0.25)]">
                Zepto
              </span>{" "}
              <span className="text-[#64748B] font-light">&amp;</span>{" "}
              <span className="bg-gradient-to-r from-[#FACC15] via-[#EAB308] to-[#CA8A04] bg-clip-text text-transparent drop-shadow-[0_2px_12px_rgba(234,179,8,0.35)]">
                Blinkit
              </span>
              <br className="hidden sm:inline" />{" "}
              <span className="bg-gradient-to-r from-[#0F2454] via-[#1D4ED8] to-[#2563EB] bg-clip-text text-transparent drop-shadow-[0_2px_20px_rgba(29,78,216,0.25)]">
                Fill Rate Intelligence ⚡
              </span>
            </h1>

            {/* Subtitle with High-Contrast Keyword Highlights */}
            <p className="animate-fade-up-delay-1 mt-6 text-base sm:text-xl text-[#334155] font-normal max-w-2xl mx-auto leading-relaxed">
              Unified quick commerce PO fulfilment — compare fill rate by{" "}
              <span className="text-[#0F2454] font-bold">value</span> and{" "}
              <span className="text-[#0F2454] font-bold">quantity</span> across{" "}
              <span className="text-[#0F2454] font-bold">Swiggy</span>,{" "}
              <span className="text-[#0F2454] font-bold">Zepto</span> &amp;{" "}
              <span className="text-[#0F2454] font-bold">Blinkit</span> with live gap drill-downs.
            </p>

            {/* Primary Action Button (Majestic Royal Blue with Specular Sheen) */}
            <div className="animate-fade-up-delay-2 mt-8 sm:mt-10 flex items-center justify-center">
              <Link
                href="/login"
                className="group relative inline-flex items-center justify-center px-8 sm:px-11 py-3.5 sm:py-4 rounded-xl sm:rounded-2xl font-bold text-white text-base sm:text-lg bg-gradient-to-r from-[#1D4ED8] via-[#2563EB] to-[#1E40AF] shadow-[0_10px_32px_rgba(29,78,216,0.35)] hover:shadow-[0_16px_45px_rgba(29,78,216,0.5)] border border-blue-400/30 hover:-translate-y-0.5 active:scale-95 transition-all duration-300 overflow-hidden"
              >
                {/* Specular Glaze */}
                <span className="absolute inset-[1px] rounded-xl sm:rounded-2xl bg-gradient-to-b from-white/30 to-transparent pointer-events-none" />
                <span className="relative z-10 flex items-center gap-2">
                  <span>Open Multi-Trade Dashboard</span>
                  <span className="group-hover:translate-x-1 transition-transform">→</span>
                </span>
              </Link>
            </div>

            {/* "Trusted by" Row (Cream Glass Capsules) */}
            <div className="animate-fade-up-delay-2 mt-10 sm:mt-12 flex flex-col items-center justify-center gap-3">
              <span className="text-xs uppercase tracking-wider text-[#64748B] font-bold">
                Unified for quick commerce leaders
              </span>
              <div className="flex flex-wrap items-center justify-center gap-3 text-xs font-semibold text-[#334155]">
                <span className="px-3.5 py-1.5 rounded-lg bg-[#FFFDF9]/95 border border-[#1E3A8A]/12 shadow-sm flex items-center gap-1.5 backdrop-blur-md">
                  <span className="text-[#EA580C] font-black">Swiggy</span> Instamart
                </span>
                <span className="text-[#94A3B8] font-bold">×</span>
                <span className="px-3.5 py-1.5 rounded-lg bg-[#FFFDF9]/95 border border-[#1E3A8A]/12 shadow-sm flex items-center gap-1.5 backdrop-blur-md">
                  <span className="text-[#7C3AED] font-black">Zepto</span> Quick Commerce
                </span>
                <span className="text-[#94A3B8] font-bold">×</span>
                <span className="px-3.5 py-1.5 rounded-lg bg-[#FFFDF9]/95 border border-[#1E3A8A]/12 shadow-sm flex items-center gap-1.5 backdrop-blur-md">
                  <span className="text-[#CA8A04] font-black">Blinkit</span> Instant Commerce
                </span>
                <span className="text-[#94A3B8] font-bold">×</span>
                <span className="px-3.5 py-1.5 rounded-lg bg-[#FFFDF9]/95 border border-[#1E3A8A]/12 shadow-sm flex items-center gap-2 backdrop-blur-md">
                  <div className="h-5 px-1.5 py-0.5 rounded bg-white flex items-center justify-center shadow-2xs border border-[#1E3A8A]/10">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/images/milky-mist-logo.png"
                      alt="Milky Mist"
                      className="h-3.5 w-auto object-contain"
                    />
                  </div>
                  <span className="text-[#0F2454] font-bold">Milky Mist Dairy</span>
                </span>
              </div>
            </div>

            {/* ── PRODUCT SHOWCASE MARQUEE (Directly Below Badges) ── */}
            <div className="animate-fade-up-delay-2 mt-12 sm:mt-16 text-center">
              <div className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-[#FFFDF9]/95 border border-[#1E3A8A]/15 text-[11px] font-bold tracking-widest uppercase text-[#0F2454] mb-4 shadow-sm backdrop-blur-md">
                <div className="h-4 px-1 rounded bg-white flex items-center justify-center shadow-2xs border border-[#1E3A8A]/10">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/milky-mist-logo.png"
                    alt="Milky Mist"
                    className="h-3 w-auto object-contain"
                  />
                </div>
                <span>Milky Mist SKU Catalog</span>
                <span className="text-[#94A3B8]">·</span>
                <span className="text-[#1D4ED8]">Quick Commerce Fulfilment</span>
              </div>
              <ProductMarquee />
            </div>

          </div>
        </Spotlight>
      </section>

      {/* ── CAPABILITY STRIP (Cream Glass Cards) ── */}
      <section className="relative z-10 py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="bg-[#FFFDF9]/95 backdrop-blur-2xl rounded-2xl border border-[#1E3A8A]/12 shadow-xl shadow-[#0F2454]/[0.04] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1E3A8A]/[0.08]">
            {[
              {
                badge: "Trades",
                title: "Swiggy, Zepto & Blinkit",
                desc: "Side-by-side reconciliation without logging into separate merchant portals.",
                color: "text-[#1D4ED8]",
              },
              {
                badge: "Drill-Down",
                title: "Trade → Region → SKU",
                desc: "Hierarchical gap root-cause analysis down to exact warehouse depot.",
                color: "text-[#4338CA]",
              },
              {
                badge: "AI Engines",
                title: "Claude + GPT + Gemini",
                desc: "Multi-model consensus team mode generates collaborative dispatch strategies.",
                color: "text-[#0284C7]",
              },
              {
                badge: "Live Parallel",
                title: "3-Trade GSheets Auto-Sync",
                desc: "Background workers continuously pull, validate, and compute fill rate metrics.",
                color: "text-[#059669]",
              },
            ].map((s, i) => (
              <Reveal key={s.badge} className="flip-in" delayMs={i * 80}>
                <div className="p-6 text-left flex flex-col justify-between h-full">
                  <div>
                    <div className={`text-[10px] font-black tracking-widest uppercase ${s.color}`}>
                      {s.badge}
                    </div>
                    <div className="mt-1.5 text-base font-bold text-[#0F2454] leading-snug">
                      {s.title}
                    </div>
                  </div>
                  <div className="mt-2 text-xs font-normal text-[#475569] leading-relaxed">
                    {s.desc}
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── INFINITE TRADE TICKER ── */}
      <section className="relative z-10 py-8">
        <div className="marquee-pause relative overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_10%,#000_90%,transparent)]">
          <div className="animate-marquee flex items-center gap-10 sm:gap-14 w-max">
            {[...TRADES, ...TRADES, ...TRADES].map((t, i) => (
              <span
                key={i}
                className={
                  t === "Swiggy Instamart"
                    ? "px-4 py-1.5 rounded-full bg-[#FFF7ED] border border-[#F97316]/30 text-[#C2410C] font-bold text-base sm:text-lg shadow-2xs"
                    : t === "Zepto"
                    ? "px-4 py-1.5 rounded-full bg-[#FAF5FF] border border-[#A855F7]/30 text-[#7E22CE] font-bold text-base sm:text-lg shadow-2xs"
                    : t === "Blinkit"
                    ? "px-4 py-1.5 rounded-full bg-[#FEFCE8] border border-[#EAB308]/40 text-[#CA8A04] font-bold text-base sm:text-lg shadow-2xs"
                    : "text-base sm:text-lg font-semibold text-[#64748B] tracking-wide whitespace-nowrap hover:text-[#0F2454] transition-colors"
                }
              >
                {t}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ── DASHBOARD MODULES COMMAND CENTER ── */}
      <section className="relative z-10 py-16 sm:py-20 bg-[#F5EFEB]/75 border-y border-[#1E3A8A]/[0.08]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <Reveal className="text-center">
            <div className="inline-block px-3 py-1 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-xs font-bold tracking-widest uppercase mb-3">
              Command Modules
            </div>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-[#0F2454] tracking-tight">
              Everything in One Trade Portal
            </h2>
            <p className="mt-3 text-sm sm:text-base font-normal text-[#475569] max-w-xl mx-auto">
              Focused views designed specifically for high-velocity quick commerce dairy logistics.
            </p>

            {/* Filter Pills */}
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setModuleFilter("all")}
                className={
                  "px-4 py-2 rounded-xl text-xs font-bold transition-all " +
                  (moduleFilter === "all"
                    ? "bg-[#1D4ED8] text-white shadow-md shadow-blue-700/25"
                    : "bg-[#FFFDF9] text-[#475569] hover:text-[#0F2454] border border-[#1E3A8A]/12 shadow-2xs")
                }
              >
                All Modules
              </button>
              <button
                type="button"
                onClick={() => setModuleFilter("operations")}
                className={
                  "px-4 py-2 rounded-xl text-xs font-bold transition-all " +
                  (moduleFilter === "operations"
                    ? "bg-[#1D4ED8] text-white shadow-md shadow-blue-700/25"
                    : "bg-[#FFFDF9] text-[#475569] hover:text-[#0F2454] border border-[#1E3A8A]/12 shadow-2xs")
                }
              >
                🚨 PO &amp; Dispatch Hubs
              </button>
              <button
                type="button"
                onClick={() => setModuleFilter("analytics")}
                className={
                  "px-4 py-2 rounded-xl text-xs font-bold transition-all " +
                  (moduleFilter === "analytics"
                    ? "bg-[#1D4ED8] text-white shadow-md shadow-blue-700/25"
                    : "bg-[#FFFDF9] text-[#475569] hover:text-[#0F2454] border border-[#1E3A8A]/12 shadow-2xs")
                }
              >
                📊 Analytics &amp; Heatmap
              </button>
              <button
                type="button"
                onClick={() => setModuleFilter("automation")}
                className={
                  "px-4 py-2 rounded-xl text-xs font-bold transition-all " +
                  (moduleFilter === "automation"
                    ? "bg-[#1D4ED8] text-white shadow-md shadow-blue-700/25"
                    : "bg-[#FFFDF9] text-[#475569] hover:text-[#0F2454] border border-[#1E3A8A]/12 shadow-2xs")
                }
              >
                ⚡ Automation &amp; AI
              </button>
            </div>
          </Reveal>

          {/* Module Cards Grid */}
          <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredModules.map((m, i) => (
              <Reveal key={m.title} delayMs={(i % 3) * 80}>
                <TiltCard className="rounded-2xl h-full">
                  <div className="group p-6 rounded-2xl bg-[#FFFDF9] border border-[#1E3A8A]/10 hover:border-[#1D4ED8]/50 shadow-[0_4px_16px_rgba(15,36,84,0.04)] hover:shadow-[0_16px_36px_rgba(29,78,216,0.12)] transition-all duration-300 flex flex-col justify-between h-full relative overflow-hidden">
                    <div>
                      {/* Header with Icon and Badge */}
                      <div className="flex items-center justify-between gap-3">
                        <div className="w-11 h-11 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] grid place-items-center text-xl text-[#1D4ED8] group-hover:scale-110 transition-transform duration-300">
                          {m.icon}
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#F8F5EE] text-[#475569] border border-[#1E3A8A]/10">
                          {m.badge}
                        </span>
                      </div>

                      {/* Content */}
                      <h3 className="mt-5 font-bold text-base sm:text-lg text-[#0F2454] group-hover:text-[#1D4ED8] transition-colors">
                        {m.title}
                      </h3>
                      <p className="mt-2 text-xs font-normal text-[#475569] leading-relaxed">
                        {m.body}
                      </p>
                    </div>

                    {/* Action Link */}
                    <div className="mt-5 pt-3 border-t border-[#1E3A8A]/[0.08] flex items-center justify-between text-xs font-semibold text-[#64748B] group-hover:text-[#0F2454]">
                      <span>Launch View</span>
                      <span className="text-[#1D4ED8] group-hover:translate-x-1 transition-transform">→</span>
                    </div>
                  </div>
                </TiltCard>
              </Reveal>
            ))}
          </div>

          <div className="mt-12 text-center">
            <Link
              href="/login"
              className="group inline-flex items-center gap-2 px-8 py-3.5 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#1E40AF] hover:from-[#1E40AF] hover:to-[#172554] text-white text-sm font-bold shadow-lg shadow-blue-700/25 transition-all"
            >
              <span>Access All Enterprise Modules</span>
              <span className="transition-transform group-hover:translate-x-1">→</span>
            </Link>
          </div>
        </div>
      </section>

      {/* ── WORKFLOW HIGHLIGHTS: HOW IT WORKS ── */}
      <section className="relative z-10 py-16 sm:py-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <Reveal className="text-center">
            <div className="inline-block px-3 py-1 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-xs font-bold tracking-widest uppercase mb-3">
              Logistics Workflow
            </div>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-[#0F2454] tracking-tight">
              Engineered for Instant Resolution
            </h2>
          </Reveal>

          <div className="mt-12 grid grid-cols-1 sm:grid-cols-3 gap-6">
            {HIGHLIGHTS.map((h, i) => (
              <Reveal key={h.title} delayMs={i * 90}>
                <div className="relative p-7 rounded-2xl bg-[#FFFDF9] border border-[#1E3A8A]/10 hover:border-[#1D4ED8]/40 shadow-[0_4px_18px_rgba(15,36,84,0.04)] hover:shadow-[0_16px_36px_rgba(29,78,216,0.1)] transition-all duration-300 overflow-hidden">
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-2xl p-2.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8]">
                      {h.icon}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#F8F5EE] text-[#475569] border border-[#1E3A8A]/10">
                      {h.tag}
                    </span>
                  </div>
                  <h3 className="font-bold text-lg text-[#0F2454]">{h.title}</h3>
                  <p className="mt-2 text-xs font-normal text-[#475569] leading-relaxed">{h.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── FOOTER: Deep Royal Blue with Light Cream Accents ── */}
      <footer className="relative z-10 bg-[#0B1B3D] text-[#E2E8F0] border-t border-[#1E3A8A]/30 pt-12 pb-8 mt-auto">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 text-sm">
            {/* Brand Column */}
            <div className="col-span-2 sm:col-span-1">
              <div className="flex items-center gap-3 mb-3">
                <div className="h-8 px-2 py-0.5 rounded-lg bg-white border border-white/80 shadow-sm flex items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/milky-mist-logo.png"
                    alt="Milky Mist Logo"
                    className="h-5 w-auto object-contain"
                  />
                </div>
                <span className="font-bold text-base text-white">
                  Swiggy, Zepto &amp; Blinkit Portal
                </span>
              </div>
              <p className="text-xs text-[#94A3B8] font-normal leading-relaxed">
                Milky Mist Dairy Food Pvt Ltd · Quick Commerce Fill Rate &amp; PO Dispatch Intelligence Portal.
              </p>
              <div className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.08] text-slate-200 text-[11px] font-medium border border-white/15">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Live Sync Active
              </div>
            </div>

            <div>
              <div className="font-bold text-white mb-3 text-xs uppercase tracking-wider">Dashboards</div>
              <ul className="space-y-2 text-[#94A3B8] text-xs">
                <li><Link href="/dashboard" className="hover:text-white transition-colors">Executive Overview</Link></li>
                <li><Link href="/dashboard/priority-po" className="hover:text-white transition-colors">Priority PO Dispatch</Link></li>
                <li><Link href="/dashboard/reports" className="hover:text-white transition-colors">Fill Rate Reports</Link></li>
                <li><Link href="/dashboard/fry-summary" className="hover:text-white transition-colors">FR Summary Matrix</Link></li>
              </ul>
            </div>

            <div>
              <div className="font-bold text-white mb-3 text-xs uppercase tracking-wider">Automation &amp; AI</div>
              <ul className="space-y-2 text-[#94A3B8] text-xs">
                <li><Link href="/dashboard/automation-hub" className="hover:text-white transition-colors">⚡ Automation Hub</Link></li>
                <li><Link href="/dashboard/ai" className="hover:text-white transition-colors">Jarvis AI (Multi-Engine)</Link></li>
                <li><Link href="/dashboard/data-source" className="hover:text-white transition-colors">Data Source Sync</Link></li>
                <li><Link href="/dashboard/download-reports" className="hover:text-white transition-colors">Excel Raw Export</Link></li>
              </ul>
            </div>

            <div>
              <div className="font-bold text-white mb-3 text-xs uppercase tracking-wider">Security &amp; Access</div>
              <ul className="space-y-2 text-[#94A3B8] text-xs">
                <li><Link href="/login" className="hover:text-blue-300 font-bold text-blue-400 transition-colors">Secure Sign In →</Link></li>
                <li className="text-slate-400">Enterprise SSO Ready</li>
                <li className="text-slate-400">Role-Based Access</li>
              </ul>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-normal text-slate-400">
            <div>
              Milky Mist Dairy Food Pvt Ltd · Quick Commerce Logistics Division
            </div>
            <div className="flex items-center gap-4">
              <span>Confidential &amp; Proprietary</span>
              <span>·</span>
              <span>Internal Distribution Only</span>
            </div>
          </div>
        </div>
      </footer>
    </main>
  );
}