"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

/* ─────────────────────────────────────────────────────────────────────────────
   DARK OBSIDIAN PRODUCT MARQUEE (Matching Reference Image)
   • Dark frosted glass cards with subtle sapphire hover borders
   • High-contrast white typography and muted category tags
   • Click-to-inspect dark modal with zero numbers
   ───────────────────────────────────────────────────────────────────────────── */

interface Product {
  src: string;
  name: string;
  category: string;
  desc: string;
  packSize: string;
}

const PRODUCTS: Product[] = [
  { src: "/products/paneer.png", name: "Fresh Paneer", category: "Fresh Dairy", desc: "Fresh, soft paneer blocks — high in protein, zero preservatives, 100% pure cow milk.", packSize: "Regular & Family Pack" },
  { src: "/products/curd.png", name: "Farm Fresh Curd", category: "Cultured Dairy", desc: "Thick, traditionally set curd with natural probiotic cultures and creamy texture.", packSize: "Pouch & Tub" },
  { src: "/products/uht-milk.png", name: "UHT Pure Milk", category: "Daily Staples", desc: "UHT toned & full-cream milk — long shelf life, aseptic packaging, no boiling required.", packSize: "Tetra Pack" },
  { src: "/products/butter.png", name: "Table Butter", category: "Fresh Dairy", desc: "Creamy table butter churned from fresh pasteurised cream — salted & unsalted varieties.", packSize: "Butter Blocks" },
  { src: "/products/cheese.png", name: "Mozzarella Cheese", category: "Cheese & Slices", desc: "Stretchable mozzarella, pizza cheese cubes and processed sandwich slices.", packSize: "Diced & Blocks" },
  { src: "/products/ghee.png", name: "Pure Cow Ghee", category: "Desi Ghee", desc: "Pure golden cow ghee, traditionally simmered for granular texture and rich aroma.", packSize: "Jar & Tin" },
  { src: "/products/premium-yogurt.png", name: "Greek Yogurt", category: "High Protein", desc: "Probiotic Greek yogurt with rich protein per cup — Honey & Fig, Strawberry, Blueberry.", packSize: "Single Cup" },
  { src: "/products/yogurt.png", name: "Fruit Yogurt", category: "Flavoured Dairy", desc: "Real fruit pulp infused yogurt cups with active live probiotic cultures.", packSize: "Single Cup" },
  { src: "/products/readytodrink.png", name: "Milkshake & Lassi", category: "RTD Beverages", desc: "Chilled ready-to-drink Belgian chocolate shake, mango lassi and spiced buttermilk.", packSize: "Tetra & Can" },
  { src: "/products/condensed-milk.png", name: "Condensed Milk", category: "Dessert Bases", desc: "Sweetened condensed whole milk, ideal for traditional sweets, cakes and puddings.", packSize: "Standard Tin" },
  { src: "/products/food-enhancers.png", name: "Milk Powder", category: "Food Enhancers", desc: "Spray-dried skimmed milk powder and premium dairy whitener for cooking.", packSize: "Sealed Pouch" },
  { src: "/products/chapathi.png", name: "Whole Wheat Chapati", category: "Ready to Cook", desc: "100% whole wheat half-cooked chapatis — heat on tawa for quick serving.", packSize: "Multi Pack" },
  { src: "/products/parota-malabar.png", name: "Malabar Parota", category: "Ready to Cook", desc: "Layered, flaky Kerala-style parotas made with traditional kneading craft.", packSize: "Family Pack" },
  { src: "/products/batter.png", name: "Idly & Dosa Batter", category: "Fermented Batter", desc: "Stone-ground naturally fermented batter for crispy restaurant-style dosas & fluffy idlys.", packSize: "Fresh Pouch" },
  { src: "/products/payasam.png", name: "Payasam Mix", category: "Dessert Mix", desc: "Instant roasted vermicelli payasam mix with cashews, raisins and cardamom.", packSize: "Dessert Box" },
  { src: "/products/mishti-doi.png", name: "Mishti Doi", category: "Traditional Sweets", desc: "Authentic Bengal caramelized sweet curd set in traditional aesthetic cups.", packSize: "Single Cup" },
  { src: "/products/chocolate.png", name: "Capella Chocolate", category: "Confectionery", desc: "Artisanal dairy milk chocolate crafted with single-origin cocoa butter.", packSize: "Chocolate Bar" },
  { src: "/products/cream.png", name: "UHT Cooking Cream", category: "Baking & Culinary", desc: "High-grade culinary cream for rich gravies, pasta, soups, and confectionery piping.", packSize: "Tetra Pack" },
  { src: "/products/ic-vanilla.png", name: "Gourmet Ice Cream", category: "Frozen Desserts", desc: "Pure dairy ice creams made with real milk cream — Madagascar Vanilla, Dark Truffle.", packSize: "Party Tub" },
];

const AUTO_CLOSE_MS = 10_000;

export default function ProductMarquee() {
  const [popup, setPopup] = useState<{ p: Product; x: number; y: number } | null>(null);
  const items = [...PRODUCTS, ...PRODUCTS];

  useEffect(() => {
    if (!popup) return;
    const t = setTimeout(() => setPopup(null), AUTO_CLOSE_MS);
    return () => clearTimeout(t);
  }, [popup]);

  return (
    <div className="relative w-full overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_5%,#000_95%,transparent)]">
      <div
        className="animate-marquee-slow flex items-stretch gap-4 sm:gap-5 w-max py-4"
        style={popup ? { animationPlayState: "paused" } : undefined}
      >
        {items.map((p, i) => (
          <button
            key={i}
            type="button"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPopup({ p, x: rect.left + rect.width / 2, y: rect.top });
            }}
            className="group shrink-0 w-36 sm:w-44 text-left cursor-pointer focus:outline-none transition-all duration-300 hover:-translate-y-1.5"
          >
            <div className="h-full rounded-2xl bg-[#FFFDF9]/95 backdrop-blur-xl border border-[#1E3A8A]/10 shadow-[0_6px_20px_rgba(15,36,84,0.06)] hover:shadow-[0_16px_36px_rgba(29,78,216,0.18)] hover:border-[#1D4ED8]/50 transition-all duration-300 p-3 flex flex-col justify-between overflow-hidden relative">
              {/* Product Image Frame */}
              <div className="w-full h-28 sm:h-32 rounded-xl bg-[#F8F5EE] group-hover:bg-[#EFF6FF] border border-[#1E3A8A]/[0.06] grid place-items-center p-2 relative overflow-hidden transition-colors duration-300">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.src}
                  alt={p.name}
                  className="max-h-full max-w-full object-contain filter drop-shadow-md group-hover:scale-110 group-hover:-translate-y-0.5 transition-transform duration-300 relative z-10"
                />
              </div>

              {/* Details (No numbers) */}
              <div className="mt-2.5 flex flex-col gap-1">
                <div className="text-xs font-bold text-[#0F2454] group-hover:text-[#1D4ED8] transition-colors truncate">
                  {p.name}
                </div>
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="text-[#64748B] font-medium truncate">{p.category}</span>
                  <span className="px-1.5 py-0.5 rounded-md font-bold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] shrink-0">
                    Active SKU
                  </span>
                </div>
              </div>
            </div>
          </button>
        ))}
      </div>

      {/* Interactive Detail Modal Popup in Royal Blue & Light Cream */}
      {popup && (
        <>
          <div className="fixed inset-0 z-40 bg-[#0F2454]/40 backdrop-blur-xs" onClick={() => setPopup(null)} />
          <div
            className="fixed z-50 w-80 rounded-2xl bg-[#FFFDF9] backdrop-blur-2xl border border-[#1E3A8A]/15 shadow-[0_25px_60px_rgba(15,36,84,0.22)] p-5 text-left animate-in fade-in zoom-in-95 duration-150 text-[#0F2454]"
            style={{
              left: Math.min(
                Math.max(popup.x - 160, 16),
                (typeof window !== "undefined" ? window.innerWidth : 1000) - 340
              ),
              top: Math.max(popup.y - 230, 24),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-2 border-b border-[#1E3A8A]/10 pb-3 mb-3">
              <div>
                <span className="text-xs font-bold tracking-wider uppercase text-[#1D4ED8]">
                  {popup.p.category}
                </span>
                <h3 className="text-base font-bold text-[#0F2454] leading-tight">
                  {popup.p.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPopup(null)}
                className="w-6 h-6 rounded-full bg-[#F1EAD9] hover:bg-[#E5DBC7] grid place-items-center text-[#0F2454] hover:text-[#1D4ED8] font-bold text-xs transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Content & Details */}
            <p className="text-xs text-[#334155] leading-relaxed font-normal">
              {popup.p.desc}
            </p>

            <div className="mt-3 grid grid-cols-2 gap-2 pt-2 border-t border-[#1E3A8A]/10">
              <div className="p-2 rounded-xl bg-[#F8F5EE] border border-[#1E3A8A]/[0.08]">
                <span className="text-[10px] font-medium text-[#64748B] block">Category</span>
                <span className="text-xs font-bold text-[#0F2454] truncate block">{popup.p.category}</span>
              </div>
              <div className="p-2 rounded-xl bg-[#F8F5EE] border border-[#1E3A8A]/[0.08]">
                <span className="text-[10px] font-medium text-[#64748B] block">Pack Format</span>
                <span className="text-xs font-bold text-[#1D4ED8] truncate block">{popup.p.packSize}</span>
              </div>
            </div>

            <div className="mt-4 pt-2">
              <Link
                href="/login"
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#1E40AF] hover:from-[#1E40AF] hover:to-[#172554] text-white text-xs font-bold shadow-md shadow-blue-700/25 transition-all"
              >
                <span>Drilldown SKU in Dashboard</span>
                <span>→</span>
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
