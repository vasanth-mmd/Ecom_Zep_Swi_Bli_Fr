/* Number.prototype.toLocaleString(locale, opts) builds a fresh Intl.NumberFormat
   on every call (~45µs each) — the L/L2 helpers on every dashboard call it
   thousands of times per render. Reuse one formatter per option combo. */
const formatters = new Map<string, Intl.NumberFormat>();

export function fmtIN(n: number, minFrac?: number, maxFrac?: number): string {
  const key = minFrac + "|" + maxFrac;
  let f = formatters.get(key);
  if (!f) {
    const opts: Intl.NumberFormatOptions = {};
    if (minFrac !== undefined) opts.minimumFractionDigits = minFrac;
    if (maxFrac !== undefined) opts.maximumFractionDigits = maxFrac;
    f = new Intl.NumberFormat("en-IN", opts);
    formatters.set(key, f);
  }
  return f.format(n);
}
