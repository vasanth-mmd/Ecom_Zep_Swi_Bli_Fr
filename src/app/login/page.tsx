"use client";

import { useState, FormEvent } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const res = await signIn("credentials", {
      email,
      password,
      redirect: false,
    });

    setLoading(false);

    if (res?.error) {
      setError("Incorrect email or password. Please verify your credentials.");
      return;
    }
    router.push("/dashboard/fry-summary");
    router.refresh();
  }

  return (
    <main className="min-h-screen relative flex items-center justify-center overflow-hidden px-4 py-12 select-none">
      {/* ── Background: Live Vision Parlour Image (Moving Forward & Backward) ── */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none select-none z-0">
        <div
          className="absolute -inset-6 w-[calc(100%+3rem)] h-[calc(100%+3rem)] animate-live-vision"
          style={{
            backgroundImage: "url('/images/parlour-bg.png')",
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
          }}
        >
          <Image
            src="/images/parlour-bg.png"
            alt="Milky Mist Parlour"
            priority
            fill
            unoptimized
            sizes="100vw"
            className="object-cover object-center w-full h-full"
          />
        </div>
        {/* Soft feather so the storefront is 100% bright, visible & dynamic */}
        <div className="absolute inset-0 bg-black/10 pointer-events-none" />
      </div>

      {/* ── Top Navigation Bar ── */}
      <div className="absolute top-5 left-5 right-5 sm:top-6 sm:left-6 sm:right-6 z-20 flex items-center justify-between pointer-events-auto">
        <Link
          href="/"
          className="group inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900/60 border border-white/20 shadow-lg shadow-black/40 backdrop-blur-xl text-sm font-bold text-white hover:bg-slate-800/80 hover:border-sky-400/50 hover:shadow-sky-500/15 hover:-translate-y-0.5 active:scale-95 transition-all duration-300"
        >
          <span className="group-hover:-translate-x-1 transition-transform text-sky-400">←</span>
          <span>Back to Home</span>
        </Link>

        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-900/60 border border-white/15 backdrop-blur-xl text-xs font-semibold text-slate-300 shadow-md">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
          </span>
          <span className="tracking-wide text-white font-bold">MILKY MIST PORTAL</span>
          <span className="text-slate-500">·</span>
          <span className="text-amber-300 font-mono text-[11px]">2026 LIVE</span>
        </div>
      </div>

      {/* ── Center Login Card with Frosted Glassmorphism ── */}
      <div className="relative z-10 w-full max-w-md my-auto">
        {/* Ambient Halo behind the card */}
        <div className="absolute -inset-1.5 rounded-[2.5rem] bg-gradient-to-tr from-sky-600/35 via-indigo-600/30 to-amber-500/25 blur-2xl opacity-90 pointer-events-none" />

        <div className="relative rounded-3xl bg-slate-950/80 sm:bg-slate-900/85 backdrop-blur-3xl border border-white/20 shadow-[0_25px_80px_rgba(0,0,0,0.7)] p-7 sm:p-9 text-white">
          {/* Top inner glass specular reflection line */}
          <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/35 to-transparent rounded-t-3xl" />

          {/* Header Brand & Icon */}
          <div className="text-center mb-7">
            {/* Milky Mist Official Logo in Illuminated Capsule */}
            <div className="relative w-20 h-20 mx-auto mb-4 group">
              <div className="absolute -inset-2 rounded-2xl bg-gradient-to-tr from-sky-500 via-blue-600 to-amber-400 opacity-75 blur-md group-hover:opacity-100 transition-opacity duration-300" />
              <div className="relative w-full h-full rounded-2xl bg-white p-2.5 shadow-2xl flex items-center justify-center border border-white/80 overflow-hidden">
                <Image
                  src="/images/milky-mist-logo.png"
                  alt="Milky Mist Logo"
                  width={68}
                  height={68}
                  priority
                  unoptimized
                  className="object-contain w-auto h-auto max-h-full max-w-full drop-shadow-sm transition-transform duration-300 group-hover:scale-105"
                />
              </div>
            </div>

            {/* Sub-badge */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 text-xs font-bold tracking-wide mb-2.5 shadow-sm">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
              </span>
              <span>TRADE FILL RATE INTELLIGENCE</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Welcome Back
            </h1>
            <p className="mt-1.5 text-xs sm:text-sm font-medium text-slate-300">
              Sign in to access your Quick Commerce & Trade FR dashboard.
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="flex items-start gap-2.5 text-sm font-semibold text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-xl px-4 py-3 shadow-lg backdrop-blur-md animate-fade-up">
                <span className="text-rose-400 text-base leading-none mt-0.5">⚠️</span>
                <span>{error}</span>
              </div>
            )}

            {/* Email Field */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-200 mb-1.5">
                EMAIL ADDRESS
              </label>
              <div className="relative">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-[#edf2f9] text-slate-900 px-4 py-3 text-sm font-medium placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400/60 shadow-inner transition-all"
                  placeholder="trade@milkymist.com"
                />
              </div>
            </div>

            {/* Password Field */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-200">
                  PASSWORD
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-xs font-semibold text-sky-300 hover:text-sky-200 transition-colors cursor-pointer"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-[#edf2f9] text-slate-900 px-4 py-3 text-sm font-medium placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400/60 shadow-inner transition-all pr-10"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-900 transition-colors text-sm"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? "👁️" : "👁️‍🗨️"}
                </button>
              </div>
            </div>

            {/* Remember Me Option */}
            <div className="flex items-center justify-between pt-1 text-xs">
              <label className="flex items-center gap-2 cursor-pointer text-slate-300 select-none hover:text-white transition-colors">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded border-white/20 bg-white/10 text-sky-500 focus:ring-sky-400/50 cursor-pointer"
                />
                <span>Remember this workstation</span>
              </label>

              <span className="text-slate-400 text-[11px]">Milky Mist SSO</span>
            </div>

            {/* AI-Powered Login Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={loading}
                className="glow-border group relative w-full inline-flex items-center justify-center gap-2 rounded-xl py-3.5 px-6 font-bold text-white text-base shadow-xl shadow-sky-950/40 hover:shadow-2xl hover:shadow-sky-500/30 hover:-translate-y-0.5 active:scale-95 transition-all duration-300 overflow-hidden disabled:opacity-60 cursor-pointer"
              >
                {/* Purple to Golden Amber gradient matching screenshot */}
                <span className="absolute inset-0 bg-gradient-to-r from-[#6366f1] via-[#8b5cf6] to-[#f59e0b] bg-[length:200%_100%] animate-btn-gradient rounded-xl" />
                {/* Glass top overlay */}
                <span className="absolute inset-[1px] rounded-[11px] bg-gradient-to-b from-white/25 to-transparent" />
                {/* Shimmer light beam */}
                <span className="absolute inset-0 -translate-x-full group-hover:translate-x-full duration-1000 bg-gradient-to-r from-transparent via-white/35 to-transparent transform -skew-x-12 transition-transform ease-in-out" />
                {/* Sparkle particles */}
                <span className="sparkle sparkle-1" />
                <span className="sparkle sparkle-2" />
                <span className="sparkle sparkle-3" />

                <span className="relative z-10 flex items-center gap-2 tracking-wide font-extrabold">
                  {loading ? (
                    <>
                      <span className="animate-spin text-lg">⏳</span>
                      <span>Authenticating…</span>
                    </>
                  ) : (
                    <>
                      <span className="text-amber-300 text-lg group-hover:rotate-12 transition-transform duration-300">✦</span>
                      <span>Log In to Dashboard</span>
                      <span className="text-white/80 group-hover:translate-x-1 transition-transform">→</span>
                    </>
                  )}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </main>
  );
}
