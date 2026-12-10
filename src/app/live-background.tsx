"use client";

/* ─────────────────────────────────────────────────────────────────────────────
   DARK OBSIDIAN & SAPPHIRE BLUE AMBIENT BACKGROUND
   • Rich, vibrant, clearly visible sapphire blue radial gradient
   • Matches the Fluently-inspired dark design aesthetics
   • Subtle diagonal geometric watermark grid lines
   • Zero bubbles, zero moving particles
   ───────────────────────────────────────────────────────────────────────────── */

export default function LiveBackground() {
  return (
    <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden select-none bg-[#FAF7F2]">
      {/* ── Soft Warm Cream Top Gradient ── */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: "linear-gradient(180deg, #FDFBF7 0%, #FAF6EE 45%, #F5EFEB 100%)",
        }}
      />

      {/* ── Primary Vibrant Royal Blue Ambient Radial Aura ── */}
      <div
        className="absolute top-[35%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[76rem] h-[54rem] rounded-full pointer-events-none"
        style={{
          background: "radial-gradient(ellipse 65% 50% at 50% 48%, rgba(37, 99, 235, 0.16) 0%, rgba(29, 78, 216, 0.09) 45%, rgba(254, 243, 199, 0.45) 70%, transparent 88%)",
          filter: "blur(55px)",
        }}
      />

      {/* ── Glowing Royal Blue Core Light ── */}
      <div
        className="absolute top-[32%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[46rem] h-[32rem] rounded-full pointer-events-none"
        style={{
          background: "radial-gradient(circle at 50% 50%, rgba(59, 130, 246, 0.22) 0%, rgba(37, 99, 235, 0.11) 45%, transparent 75%)",
          filter: "blur(40px)",
        }}
      />

      {/* ── Luminous Milk Cream Ambient Highlight ── */}
      <div
        className="absolute top-[18%] left-1/2 -translate-x-1/2 -translate-y-1/2 w-[60rem] h-[38rem] rounded-full pointer-events-none"
        style={{
          background: "radial-gradient(ellipse 60% 40% at 50% 50%, rgba(255, 250, 238, 0.9) 0%, rgba(254, 243, 199, 0.35) 50%, transparent 80%)",
          filter: "blur(45px)",
        }}
      />

      {/* ── Geometric Diagonal Diamond Watermark Lines in Royal Blue ── */}
      <div className="absolute inset-0 opacity-[0.06] flex items-center justify-center">
        <svg
          className="w-full h-full max-w-6xl max-h-[850px] stroke-[#1D4ED8]"
          viewBox="0 0 1000 800"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Rotated nested diamond contours */}
          <rect x="500" y="80" width="360" height="360" rx="36" transform="rotate(45 500 80)" strokeWidth="1.5" />
          <rect x="500" y="80" width="480" height="480" rx="48" transform="rotate(45 500 80)" strokeWidth="1.2" />
          <rect x="500" y="80" width="620" height="620" rx="60" transform="rotate(45 500 80)" strokeWidth="0.9" />
          <rect x="500" y="80" width="760" height="760" rx="72" transform="rotate(45 500 80)" strokeWidth="0.7" />
        </svg>
      </div>

      {/* ── Delicate Micro Grid Dots ── */}
      <div
        className="absolute inset-0 opacity-[0.28]"
        style={{
          backgroundImage: "radial-gradient(rgba(30, 58, 138, 0.16) 1.2px, transparent 1.2px)",
          backgroundSize: "32px 32px",
        }}
      />
    </div>
  );
}
