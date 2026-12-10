/* "Date Range" label, e.g. "1-24th July" — mirrors the source Excel's Date Range column */
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const splitYmd = (ymd: number) => ({ y: Math.floor(ymd / 10000), m: Math.floor((ymd % 10000) / 100), day: ymd % 100 });

export const dateRangeLabel = (minD?: number, maxD?: number) => {
  if (!minD || !maxD) return "";
  const a = splitYmd(minD), b = splitYmd(maxD);
  if (a.y === b.y && a.m === b.m) return `${a.day}-${ordinal(b.day)} ${MONTHS[a.m - 1]}`;
  if (a.y === b.y) return `${a.day} ${MONTHS[a.m - 1].slice(0, 3)} - ${b.day} ${MONTHS[b.m - 1].slice(0, 3)}`;
  return `${a.day} ${MONTHS[a.m - 1].slice(0, 3)} ${a.y} - ${b.day} ${MONTHS[b.m - 1].slice(0, 3)} ${b.y}`;
};

/* meta.generated is "YYYY-MM-DD HH:MM:SS" in UTC (see src/lib/dataset.ts) — format to IST clock time. */
export const formatSyncTime = (generated?: string) => {
  if (!generated) return "";
  const d = new Date(generated.replace(" ", "T") + "Z");
  if (isNaN(+d)) return "";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
};

export const getTodayYmd = (): number => {
  const t = new Date();
  const istStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(t);
  return +istStr.replace(/-/g, "");
};

export const shiftYmd = (ymd: number, days: number): number => {
  const s = String(ymd);
  if (s.length !== 8) return ymd;
  const y = +s.slice(0, 4);
  const m = +s.slice(4, 6) - 1;
  const d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const nd = String(dt.getUTCDate()).padStart(2, "0");
  return +(String(ny) + nm + nd);
};

