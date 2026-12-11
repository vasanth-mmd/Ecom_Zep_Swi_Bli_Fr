"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/* ─────────────────────────────────────────────────────────────────────────────
   ROYAL BLUE & LIGHT CREAM MINIMALIST HEADER
   • Cream frosted glass bar with royal navy branding
   • Clean sapphire blue highlights & active indicators
   • Majestic royal blue login CTA button
   ───────────────────────────────────────────────────────────────────────────── */

export default function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="sticky top-0 z-40 w-full px-4 sm:px-8 pt-4 transition-all duration-300">
      <div
        className={
          "max-w-7xl mx-auto rounded-2xl transition-all duration-300 px-5 sm:px-7 py-3 flex items-center justify-between gap-4 " +
          (scrolled
            ? "bg-[#FFFDF9]/92 backdrop-blur-2xl border border-[#1E3A8A]/12 shadow-xl shadow-[#0F2454]/[0.06]"
            : "bg-transparent border border-transparent")
        }
      >
        {/* Brandmark with Milky Mist Logo */}
        <Link href="/" className="flex items-center gap-3 group select-none">
          <div className="h-9 px-2.5 py-1 rounded-xl bg-white border border-[#1E3A8A]/15 shadow-xs flex items-center justify-center group-hover:scale-105 transition-transform duration-200">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/milky-mist-logo.png"
              alt="Milky Mist Logo"
              className="h-6 w-auto object-contain"
            />
          </div>
          <div className="h-5 w-px bg-[#1E3A8A]/15 hidden sm:block" />
          <div className="flex items-center gap-2">
            <span className="text-sm sm:text-base font-bold tracking-tight text-[#0F2454] font-sans">
              Swiggy, Zepto &amp; Blinkit
            </span>
            <span className="px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] text-[10px] font-bold tracking-wider uppercase border border-[#BFDBFE]">
              Portal
            </span>
          </div>
        </Link>

        {/* Center Navigation Links in Sleek Navy Muted Text */}
        <nav className="hidden lg:flex items-center gap-1 xl:gap-2 text-sm font-semibold text-[#475569]">
          <Link
            href="/"
            className={
              "px-3.5 py-1.5 rounded-lg transition-all " +
              (pathname === "/"
                ? "text-[#1D4ED8] font-bold bg-[#EFF6FF] border border-[#BFDBFE]/70 shadow-2xs"
                : "hover:text-[#1D4ED8] hover:bg-[#1D4ED8]/[0.06]")
            }
          >
            Home
          </Link>
          <Link
            href="/dashboard/fry-summary"
            className="px-3.5 py-1.5 rounded-lg hover:text-[#1D4ED8] hover:bg-[#1D4ED8]/[0.06] transition-colors"
          >
            Dashboards
          </Link>
          <Link
            href="/dashboard/automation-hub"
            className="px-3.5 py-1.5 rounded-lg hover:text-[#1D4ED8] hover:bg-[#1D4ED8]/[0.06] transition-colors flex items-center gap-1.5"
          >
            <span className="text-[#2563EB]">⚡</span> Automation
          </Link>
          <Link
            href="/dashboard/priority-po"
            className="px-3.5 py-1.5 rounded-lg hover:text-[#1D4ED8] hover:bg-[#1D4ED8]/[0.06] transition-colors"
          >
            Priority POs
          </Link>
          <Link
            href="/dashboard/reports"
            className="px-3.5 py-1.5 rounded-lg hover:text-[#1D4ED8] hover:bg-[#1D4ED8]/[0.06] transition-colors"
          >
            Reports
          </Link>
          <Link
            href="/dashboard/ai"
            className="px-3.5 py-1.5 rounded-lg hover:text-[#1D4ED8] hover:bg-[#1D4ED8]/[0.06] transition-colors flex items-center gap-1"
          >
            <span>🤖</span> Jarvis AI
          </Link>
        </nav>

        {/* Right Side: Royal Blue Button matching brand */}
        <div className="flex items-center gap-3">
          <Link
            href="/login"
            className="group relative inline-flex items-center justify-center px-5 py-2 rounded-xl font-bold text-sm text-white bg-gradient-to-r from-[#1D4ED8] to-[#1E40AF] hover:from-[#1E40AF] hover:to-[#172554] shadow-md shadow-blue-700/25 hover:shadow-lg hover:shadow-blue-600/35 hover:-translate-y-0.5 active:scale-95 transition-all duration-200"
          >
            <span>Log in</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
