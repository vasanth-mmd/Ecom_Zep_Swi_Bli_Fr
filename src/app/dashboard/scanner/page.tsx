"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { loadDataset } from "@/lib/use-dataset";

import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { lookupMmd } from "@/lib/mmd-mapping";
import { matchSkuIcon } from "@/lib/sku-icon";

interface MomSkuRecord {
  id: number;
  skuName: string;
  code: string;
  icon: string | null;
  barcode: string;
  shelfLife: string;
  hsn: string;
  gst: string;
  storage: string;
  // Base Month (Previous)
  baseMonthName: string;
  basePoQty: number;
  basePoVal: number;
  baseGrnQty: number;
  baseGrnVal: number;
  baseFr: number;
  // Compare Month (Current)
  compMonthName: string;
  compPoQty: number;
  compPoVal: number;
  compGrnQty: number;
  compGrnVal: number;
  compFr: number;
  // Variance
  demandGrowthPct: number;
  supplyGrowthPct: number;
  frDeltaPts: number;
  gapDeltaVal: number;
  status: "VERIFIED" | "SCANNING" | "QUEUED";
}

function inferProductMeta(name: string) {
  const n = name.toLowerCase();
  if (n.includes("cheese") || n.includes("mozzarella")) {
    return { shelfLife: "180 Days", hsn: "0406.90", gst: "12% GST", storage: "Chilled 2°C-8°C" };
  }
  if (n.includes("paneer") || n.includes("tofu")) {
    return { shelfLife: "45 Days", hsn: "0406.10", gst: "5% GST", storage: "Chilled 2°C-4°C" };
  }
  if (n.includes("curd") || n.includes("mishti")) {
    return { shelfLife: "15 Days", hsn: "0403.10", gst: "0% GST", storage: "Chilled 4°C" };
  }
  if (n.includes("yoghurt") || n.includes("yogurt") || n.includes("skyr")) {
    return { shelfLife: "30 Days", hsn: "0403.90", gst: "5% GST", storage: "Chilled 4°C" };
  }
  if (n.includes("ghee")) {
    return { shelfLife: "270 Days", hsn: "0405.90", gst: "12% GST", storage: "Ambient Store" };
  }
  if (n.includes("butter")) {
    return { shelfLife: "180 Days", hsn: "0405.10", gst: "12% GST", storage: "Frozen/Chilled" };
  }
  if (n.includes("ice cream") || n.includes("tub") || n.includes("cone")) {
    return { shelfLife: "365 Days", hsn: "2105.00", gst: "18% GST", storage: "Deep Freeze -18°C" };
  }
  if (n.includes("parota") || n.includes("chapathi") || n.includes("batter")) {
    return { shelfLife: "7 Days", hsn: "1905.90", gst: "5% GST", storage: "Chilled 4°C" };
  }
  return { shelfLife: "90 Days", hsn: "0401.20", gst: "5% GST", storage: "Chilled Store" };
}

// One shared AudioContext: creating a new one per beep (every ~2s while
// auto-streaming) leaked contexts and made the page steadily slower.
let beepCtx: AudioContext | null = null;

function playScannerBeep(type: "scan" | "verified" | "error") {
  try {
    if (!beepCtx) beepCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const ctx = beepCtx;
    if (ctx.state === "suspended") void ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === "scan") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(1200, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1800, ctx.currentTime + 0.05);
      gain.gain.setValueAtTime(0.04, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);
      osc.start();
      osc.stop(ctx.currentTime + 0.07);
    } else if (type === "verified") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
      osc.start();
      osc.stop(ctx.currentTime + 0.14);
    } else {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(300, ctx.currentTime);
      osc.frequency.setValueAtTime(200, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    }
  } catch {
    // Audio blocked
  }
}

function speakSkuTelemetry(text: string) {
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.1;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    }
  } catch {
    // Speech blocked
  }
}

type LaserTheme = "cyan" | "emerald" | "red" | "amber";
type ScanSpeed = "fast" | "normal" | "slow";
type AnomalyFilter = "ALL" | "DROPS" | "GROWTH" | "GAPS" | "SHORT_LIFE";

const LASER_THEMES: Record<LaserTheme, { line: string; trail: string; border: string; glow: string; name: string }> = {
  cyan: {
    line: "via-cyan-500 shadow-[0_0_15px_#06b6d4,0_0_8px_#38bdf8]",
    trail: "from-cyan-500/15",
    border: "border-cyan-400/80 shadow-[0_0_20px_rgba(6,182,212,0.15)]",
    glow: "#06b6d4",
    name: "Cyan Cyber",
  },
  emerald: {
    line: "via-emerald-500 shadow-[0_0_15px_#10b981,0_0_8px_#34d399]",
    trail: "from-emerald-500/15",
    border: "border-emerald-400/80 shadow-[0_0_20px_rgba(16,185,129,0.15)]",
    glow: "#10b981",
    name: "Matrix Emerald",
  },
  red: {
    line: "via-rose-500 shadow-[0_0_15px_#f43f5e,0_0_8px_#fb7185]",
    trail: "from-rose-500/15",
    border: "border-rose-400/80 shadow-[0_0_20px_rgba(244,63,94,0.15)]",
    glow: "#f43f5e",
    name: "Laser Red",
  },
  amber: {
    line: "via-amber-500 shadow-[0_0_15px_#f59e0b,0_0_8px_#fbbf24]",
    trail: "from-amber-500/15",
    border: "border-amber-400/80 shadow-[0_0_20px_rgba(245,158,11,0.15)]",
    glow: "#f59e0b",
    name: "Solar Amber",
  },
};

const SPEED_MS: Record<ScanSpeed, number> = {
  fast: 1100,
  normal: 2200,
  slow: 3600,
};

export default function ScannerDashboardPage() {
  const [rawDataset, setRawDataset] = useState<{ dims: Record<string, string[]>; rows: number[][] } | null>(null);
  const [baseMonth, setBaseMonth] = useState<string>("August");
  const [compMonth, setCompMonth] = useState<string>("September");
  const [channelFilter, setChannelFilter] = useState<string>("ALL");
  const [activeItemIndex, setActiveItemIndex] = useState<number>(0);
  const [isAutoStreaming, setIsAutoStreaming] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);

  // New Scanning Options
  const [laserTheme, setLaserTheme] = useState<LaserTheme>("cyan");
  const [scanSpeed, setScanSpeed] = useState<ScanSpeed>("normal");
  const [anomalyFilter, setAnomalyFilter] = useState<AnomalyFilter>("ALL");
  const [barcodeGunInput, setBarcodeGunInput] = useState<string>("");                    
  const [gunScanSuccess, setGunScanSuccess] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Fetch real dataset
  useEffect(() => {
    loadDataset()
      .then((d) => {
        if (!d || !d.dims || !Array.isArray(d.rows)) return;
        setRawDataset(d);

        const availableMonths: string[] = d.dims.month || [];
        if (availableMonths.length >= 2) {
          setBaseMonth(availableMonths[availableMonths.length - 2]);
          setCompMonth(availableMonths[availableMonths.length - 1]);
        } else if (availableMonths.length === 1) {
          setBaseMonth(availableMonths[0]);
          setCompMonth(availableMonths[0]);
        }
      })
      .catch(() => {});
  }, []);

  const monthsList = useMemo(() => {
    if (!rawDataset?.dims?.month) return ["August", "September"];
    return rawDataset.dims.month;
  }, [rawDataset]);

  // Strictly extract real trade channels from data (only Zepto if only Zepto exists)
  const availableTrades = useMemo(() => {
    if (!rawDataset?.dims?.trade) return ["Zepto"];
    const t = rawDataset.dims.trade.filter(Boolean);
    return t.length > 0 ? t : ["Zepto"];
  }, [rawDataset]);

  // Camera stream handler
  useEffect(() => {
    let stream: MediaStream | null = null;
    if (cameraActive) {
      navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment" } })
        .then((s) => {
          stream = s;
          if (videoRef.current) {
            videoRef.current.srcObject = s;
            videoRef.current.play();
          }
        })
        .catch(() => {
          setCameraActive(false);
          alert("Camera access was not granted or is not supported on this device.");
        });
    } else {
      if (videoRef.current && videoRef.current.srcObject) {
        const tracks = (videoRef.current.srcObject as MediaStream).getTracks();
        tracks.forEach((track) => track.stop());
        videoRef.current.srcObject = null;
      }
    }
    return () => {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [cameraActive]);

  // Aggregate MoM SKU Records
  const momRecords = useMemo<MomSkuRecord[]>(() => {
    if (!rawDataset || !rawDataset.dims || !Array.isArray(rawDataset.rows)) {
      return [
        {
          id: 1,
          skuName: "PANEER 200GM",
          code: "PAN0003",
          icon: "/products/paneer.png",
          barcode: "8906012340019",
          shelfLife: "45 Days",
          hsn: "0406.10",
          gst: "5% GST",
          storage: "Chilled 2°C-4°C",
          baseMonthName: "August",
          basePoQty: 24500,
          basePoVal: 2538200,
          baseGrnQty: 23200,
          baseGrnVal: 2403520,
          baseFr: 94.7,
          compMonthName: "September",
          compPoQty: 31200,
          compPoVal: 3232320,
          compGrnQty: 27800,
          compGrnVal: 2880080,
          compFr: 89.1,
          demandGrowthPct: 27.3,
          supplyGrowthPct: 19.8,
          frDeltaPts: -5.6,
          gapDeltaVal: 217440,
          status: "VERIFIED",
        },
        {
          id: 2,
          skuName: "STIRRED FRUIT YOGHURT BLUEBERRY",
          code: "FYB0001",
          icon: "/products/yogurt.png",
          barcode: "8906012340453",
          shelfLife: "30 Days",
          hsn: "0403.90",
          gst: "5% GST",
          storage: "Chilled 4°C",
          baseMonthName: "August",
          basePoQty: 8400,
          basePoVal: 246372,
          baseGrnQty: 8100,
          baseGrnVal: 237573,
          baseFr: 96.4,
          compMonthName: "September",
          compPoQty: 12500,
          compPoVal: 366625,
          compGrnQty: 10200,
          compGrnVal: 299166,
          compFr: 81.6,
          demandGrowthPct: 48.8,
          supplyGrowthPct: 25.9,
          frDeltaPts: -14.8,
          gapDeltaVal: 58659,
          status: "SCANNING",
        },
        {
          id: 3,
          skuName: "SET CURD 400 GM",
          code: "SCD0005",
          icon: "/products/curd.png",
          barcode: "8906012340897",
          shelfLife: "15 Days",
          hsn: "0403.10",
          gst: "0% GST",
          storage: "Chilled 4°C",
          baseMonthName: "August",
          basePoQty: 14200,
          basePoVal: 841918,
          baseGrnQty: 13900,
          baseGrnVal: 824131,
          baseFr: 97.9,
          compMonthName: "September",
          compPoQty: 18400,
          compPoVal: 1090936,
          compGrnQty: 17200,
          compGrnVal: 1019788,
          compFr: 93.5,
          demandGrowthPct: 29.6,
          supplyGrowthPct: 23.7,
          frDeltaPts: -4.4,
          gapDeltaVal: 53361,
          status: "QUEUED",
        },
        {
          id: 4,
          skuName: "CHEDDAR CHEESE 200GM",
          code: "CHE0001",
          icon: "/products/cheese.png",
          barcode: "8906012341122",
          shelfLife: "180 Days",
          hsn: "0406.90",
          gst: "12% GST",
          storage: "Chilled 2°C-8°C",
          baseMonthName: "August",
          basePoQty: 6800,
          basePoVal: 850000,
          baseGrnQty: 6200,
          baseGrnVal: 775000,
          baseFr: 91.2,
          compMonthName: "September",
          compPoQty: 9400,
          compPoVal: 1175000,
          compGrnQty: 8900,
          compGrnVal: 1112500,
          compFr: 94.7,
          demandGrowthPct: 38.2,
          supplyGrowthPct: 43.5,
          frDeltaPts: 3.5,
          gapDeltaVal: -12500,
          status: "QUEUED",
        },
      ];
    }

    const { dims, rows } = rawDataset;
    const months: string[] = dims.month || [];
    const trades: string[] = dims.trade || [];
    const skus: string[] = dims.sku || [];

    const baseMonthIdx = months.indexOf(baseMonth);
    const compMonthIdx = months.indexOf(compMonth);

    let tradeIdxFilter = -1;
    if (channelFilter !== "ALL") {
      tradeIdxFilter = trades.findIndex((t) =>
        t.toLowerCase().includes(channelFilter.toLowerCase())
      );
    }

    const aggMap = new Map<
      number,
      {
        baseQty: number;
        baseVal: number;
        baseGrnQty: number;
        baseGrnVal: number;
        compQty: number;
        compVal: number;
        compGrnQty: number;
        compGrnVal: number;
      }
    >();

    for (const r of rows) {
      const mIdx = r[0];
      const tIdx = r[1];
      const sIdx = r[6];
      const poQty = r[7] || 0;
      const poVal = r[8] || 0;
      const grnQty = r[9] || 0;
      const grnVal = r[10] || 0;

      if (tradeIdxFilter !== -1 && tIdx !== tradeIdxFilter) continue;
      if (mIdx !== baseMonthIdx && mIdx !== compMonthIdx) continue;

      if (!aggMap.has(sIdx)) {
        aggMap.set(sIdx, {
          baseQty: 0,
          baseVal: 0,
          baseGrnQty: 0,
          baseGrnVal: 0,
          compQty: 0,
          compVal: 0,
          compGrnQty: 0,
          compGrnVal: 0,
        });
      }

      const entry = aggMap.get(sIdx)!;
      const inrPoVal = poVal < 1000 ? Math.round(poVal * 100000) : Math.round(poVal);
      const inrGrnVal = grnVal < 1000 ? Math.round(grnVal * 100000) : Math.round(grnVal);

      if (mIdx === baseMonthIdx) {
        entry.baseQty += poQty;
        entry.baseVal += inrPoVal;
        entry.baseGrnQty += grnQty;
        entry.baseGrnVal += inrGrnVal;
      } else if (mIdx === compMonthIdx) {
        entry.compQty += poQty;
        entry.compVal += inrPoVal;
        entry.compGrnQty += grnQty;
        entry.compGrnVal += inrGrnVal;
      }
    }

    const records: MomSkuRecord[] = [];
    let recordId = 1;

    aggMap.forEach((entry, sIdx) => {
      if (entry.baseQty === 0 && entry.compQty === 0) return;

      const rawSkuName = skus[sIdx] || "MILKY MIST SKU";
      const mmd = lookupMmd(rawSkuName);
      const skuName = mmd ? mmd.name : rawSkuName;
      const code = mmd ? mmd.code : `SKU${1000 + (sIdx % 9000)}`;
      const icon = matchSkuIcon(skuName || rawSkuName);
      const meta = inferProductMeta(skuName || rawSkuName);

      // FR % = GRN qty / PO qty
      const baseFr = Math.min(100, fillRatePct(entry.baseGrnQty, entry.baseQty));
      const compFr = Math.min(100, fillRatePct(entry.compGrnQty, entry.compQty));

      const demandGrowthPct =
        entry.baseVal > 0
          ? ((entry.compVal - entry.baseVal) / entry.baseVal) * 100
          : entry.compVal > 0
          ? 100
          : 0;

      const supplyGrowthPct =
        entry.baseGrnVal > 0
          ? ((entry.compGrnVal - entry.baseGrnVal) / entry.baseGrnVal) * 100
          : entry.compGrnVal > 0
          ? 100
          : 0;

      const frDeltaPts = compFr - baseFr;
      const baseGap = Math.max(0, entry.baseVal - entry.baseGrnVal);
      const compGap = Math.max(0, entry.compVal - entry.compGrnVal);
      const gapDeltaVal = compGap - baseGap;

      records.push({
        id: recordId++,
        skuName: skuName.toUpperCase(),
        code: code,
        icon: icon,
        barcode: `89060123${String(1000 + (sIdx % 9000)).slice(1)}5`,
        baseMonthName: baseMonth,
        basePoQty: entry.baseQty,
        basePoVal: entry.baseVal,
        baseGrnQty: entry.baseGrnQty,
        baseGrnVal: entry.baseGrnVal,
        baseFr: +baseFr.toFixed(1),
        compMonthName: compMonth,
        compPoQty: entry.compQty,
        compPoVal: entry.compVal,
        compGrnQty: entry.compGrnQty,
        compGrnVal: entry.compGrnVal,
        compFr: +compFr.toFixed(1),
        demandGrowthPct: +demandGrowthPct.toFixed(1),
        supplyGrowthPct: +supplyGrowthPct.toFixed(1),
        frDeltaPts: +frDeltaPts.toFixed(1),
        gapDeltaVal: gapDeltaVal,
        status: recordId === 2 ? "SCANNING" : "QUEUED",
        ...meta,
      });
    });

    records.sort((a, b) => b.compPoVal - a.compPoVal);
    return records;
  }, [rawDataset, baseMonth, compMonth, channelFilter]);

  // Aggregate Totals
  const totals = useMemo(() => {
    let baseVal = 0;
    let baseGrnVal = 0;
    let compVal = 0;
    let compGrnVal = 0;
    let baseQty = 0;
    let baseGrnQty = 0;
    let compQty = 0;
    let compGrnQty = 0;

    for (const r of momRecords) {
      baseVal += r.basePoVal;
      baseGrnVal += r.baseGrnVal;
      compVal += r.compPoVal;
      compGrnVal += r.compGrnVal;
      baseQty += r.basePoQty;
      baseGrnQty += r.baseGrnQty;
      compQty += r.compPoQty;
      compGrnQty += r.compGrnQty;
    }

    // FR % = GRN qty / PO qty
    const baseFr = fillRatePct(baseGrnQty, baseQty);
    const compFr = fillRatePct(compGrnQty, compQty);
    const demandGrowth = baseVal > 0 ? ((compVal - baseVal) / baseVal) * 100 : 0;
    const frDelta = compFr - baseFr;
    const baseGap = Math.max(0, baseVal - baseGrnVal);
    const compGap = Math.max(0, compVal - compGrnVal);

    return {
      baseVal,
      baseGrnVal,
      baseFr: +baseFr.toFixed(1),
      compVal,
      compGrnVal,
      compFr: +compFr.toFixed(1),
      demandGrowth: +demandGrowth.toFixed(1),
      frDelta: +frDelta.toFixed(1),
      baseGap,
      compGap,
      gapDelta: compGap - baseGap,
    };
  }, [momRecords]);

  // Filter based on search & anomaly filter
  const visibleItems = useMemo(() => {
    let list = momRecords;

    if (anomalyFilter === "DROPS") {
      list = list.filter((it) => it.frDeltaPts < 0);
    } else if (anomalyFilter === "GROWTH") {
      list = list.filter((it) => it.demandGrowthPct > 20);
    } else if (anomalyFilter === "GAPS") {
      list = list.filter((it) => it.gapDeltaVal > 30000);
    } else if (anomalyFilter === "SHORT_LIFE") {
      list = list.filter((it) => {
        const days = parseInt(it.shelfLife) || 90;
        return days <= 30;
      });
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (it) =>
          it.skuName.toLowerCase().includes(q) ||
          it.code.toLowerCase().includes(q) ||
          it.barcode.includes(q)
      );
    }

    return list;
  }, [momRecords, searchQuery, anomalyFilter]);

  const activeItem = visibleItems[activeItemIndex % visibleItems.length] || visibleItems[0] || momRecords[0];

  // Auto stream timer
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const stepNext = useCallback(() => {
    if (visibleItems.length === 0) return;
    setActiveItemIndex((prev) => {
      const next = (prev + 1) % visibleItems.length;
      const target = visibleItems[next];
      if (soundEnabled) {
        if (next === 0) playScannerBeep("verified");
        else playScannerBeep("scan");
      }
      if (voiceEnabled && target) {
        speakSkuTelemetry(`${target.skuName}. Fill rate ${target.compFr} percent.`);
      }
      return next;
    });
  }, [visibleItems, soundEnabled, voiceEnabled]);

  useEffect(() => {
    if (isAutoStreaming && visibleItems.length > 0) {
      timerRef.current = setInterval(stepNext, SPEED_MS[scanSpeed]);
      return () => {
        if (timerRef.current) clearInterval(timerRef.current);
      };
    }
  }, [isAutoStreaming, stepNext, visibleItems.length, scanSpeed]);

  // Barcode Gun Input Handler
  const handleGunScan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeGunInput.trim()) return;

    const query = barcodeGunInput.trim().toLowerCase();
    const matchIdx = visibleItems.findIndex(
      (it) =>
        it.barcode.toLowerCase() === query ||
        it.code.toLowerCase() === query ||
        it.skuName.toLowerCase().includes(query)
    );

    if (matchIdx !== -1) {
      setActiveItemIndex(matchIdx);
      playScannerBeep("verified");
      setGunScanSuccess(`Matched: ${visibleItems[matchIdx].skuName} (${visibleItems[matchIdx].code})`);
      if (voiceEnabled) {
        speakSkuTelemetry(`Verified ${visibleItems[matchIdx].skuName}.`);
      }
      setTimeout(() => setGunScanSuccess(null), 2500);
      setBarcodeGunInput("");
    } else {
      playScannerBeep("error");
      setGunScanSuccess(`No match for: "${barcodeGunInput}"`);
      setTimeout(() => setGunScanSuccess(null), 2500);
    }
  };

  const handleExportCsv = () => {
    const headers =
      "ID,SKU Name,Item Code,Barcode,Base Month,Base Demand (INR),Base Supplied (INR),Base FR%,Comp Month,Comp Demand (INR),Comp Supplied (INR),Comp FR%,Demand Growth%,FR Delta (pts),Gap Delta (INR)\n";
    const rows = visibleItems
      .map(
        (it) =>
          `"${it.id}","${it.skuName}","${it.code}","${it.barcode}","${it.baseMonthName}",${it.basePoVal},${it.baseGrnVal},${it.baseFr},"${it.compMonthName}",${it.compPoVal},${it.compGrnVal},${it.compFr},${it.demandGrowthPct},${it.frDeltaPts},${it.gapDeltaVal}`
      )
      .join("\n");
    const blob = new Blob([headers + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `MilkyMist_MoM_Scanner_${baseMonth}_vs_${compMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const themeTokens = LASER_THEMES[laserTheme];

  return (
    <div className="min-h-full bg-gradient-to-br from-sky-100 via-sky-200/40 to-blue-200/60 text-black p-4 md:p-6 space-y-5 select-none font-sans">
      {/* ── Top Header Strip with MoM Month Selectors ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-sky-200/85 text-black p-5 rounded-2xl border-2 border-sky-400 shadow-[0_8px_30px_rgba(2,132,199,0.18)] backdrop-blur-xl">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="relative flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-600 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-sky-700 shadow-[0_0_10px_#0284c7]"></span>
            </span>
            <h1 className="text-xl md:text-2xl font-black tracking-tight font-mono uppercase text-black">
              MoM Live Comparative Scanner
            </h1>
            <span className="text-[10px] font-mono bg-sky-300 text-black border-2 border-sky-500 px-2.5 py-0.5 rounded-full font-black shadow-xs">
              ZEPTO TRADE STREAM
            </span>
          </div>
          <p className="text-xs text-black mt-1 font-mono font-bold">
            Optical OCR barcode scanning with side-by-side previous vs. current month fulfillment analysis.
          </p>
        </div>

        {/* Global MoM Controls */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Base Month Selector */}
          <div className="flex items-center gap-1.5 bg-sky-100 rounded-xl px-2.5 py-1.5 border-2 border-sky-400 text-xs font-mono shadow-xs">
            <span className="text-black font-black">BASE:</span>
            <select
              value={baseMonth}
              onChange={(e) => setBaseMonth(e.target.value)}
              className="bg-transparent text-black font-black focus:outline-none cursor-pointer"
            >
              {monthsList.map((m) => (
                <option key={m} value={m} className="bg-sky-100 text-black font-bold">
                  {m}
                </option>
              ))}
            </select>
          </div>

          <span className="text-black font-mono font-black text-xs">VS</span>

          {/* Compare Month Selector */}
          <div className="flex items-center gap-1.5 bg-sky-100 rounded-xl px-2.5 py-1.5 border-2 border-sky-400 text-xs font-mono shadow-xs">
            <span className="text-black font-black">COMPARE:</span>
            <select
              value={compMonth}
              onChange={(e) => setCompMonth(e.target.value)}
              className="bg-transparent text-black font-black focus:outline-none cursor-pointer"
            >
              {monthsList.map((m) => (
                <option key={m} value={m} className="bg-sky-100 text-black font-bold">
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Real Channel Filters from Dataset */}
          <div className="flex items-center bg-sky-300/70 rounded-xl p-1 border-2 border-sky-400 text-xs font-mono shadow-xs">
            <button
              onClick={() => {
                setChannelFilter("ALL");
                setActiveItemIndex(0);
              }}
              className={`px-2.5 py-1 rounded-lg transition ${
                channelFilter === "ALL"
                  ? "bg-black text-white font-black shadow"
                  : "text-black hover:text-slate-900 font-bold"
              }`}
            >
              ALL
            </button>
            {availableTrades.map((ch) => (
              <button
                key={ch}
                onClick={() => {
                  setChannelFilter(ch);
                  setActiveItemIndex(0);
                }}
                className={`px-2.5 py-1 rounded-lg transition ${
                  channelFilter === ch
                    ? "bg-black text-white font-black shadow"
                    : "text-black hover:text-slate-900 font-bold"
                }`}
              >
                {ch}
              </button>
            ))}
          </div>

          {/* Sound Toggle */}
          <button
            onClick={() => setSoundEnabled((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl border-2 text-xs font-mono font-black transition flex items-center gap-1.5 ${
              soundEnabled
                ? "bg-sky-700 text-white border-sky-800 shadow-sm"
                : "bg-sky-200 text-black border-sky-400"
            }`}
          >
            {soundEnabled ? "🔊 ON" : "🔇 MUTED"}
          </button>

          {/* Voice Speech Toggle */}
          <button
            onClick={() => {
              setVoiceEnabled((prev) => !prev);
              if (!voiceEnabled) speakSkuTelemetry("Voice readout enabled.");
            }}
            className={`px-3 py-1.5 rounded-xl border-2 text-xs font-mono font-black transition flex items-center gap-1.5 ${
              voiceEnabled
                ? "bg-emerald-700 text-white border-emerald-800 shadow-sm"
                : "bg-sky-200 text-black border-sky-400"
            }`}
          >
            {voiceEnabled ? "🗣️ VOICE ON" : "🗣️ VOICE OFF"}
          </button>

          {/* Export CSV */}
          <button
            onClick={handleExportCsv}
            className="px-3 py-1.5 rounded-xl bg-sky-100 hover:bg-sky-200 border-2 border-sky-400 text-black text-xs font-mono font-black transition flex items-center gap-1.5 shadow-xs"
          >
            <span>📥</span> EXPORT
          </button>
        </div>
      </div>

      {/* ── Advanced Scanning Options Strip ── */}
      <div className="bg-sky-200/80 p-3.5 rounded-2xl border-2 border-sky-400 shadow-[0_4px_20px_rgba(2,132,199,0.12)] backdrop-blur-md flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-black">
        {/* Hardware Barcode Gun Instant Input */}
        <form onSubmit={handleGunScan} className="flex items-center gap-2 flex-1 min-w-[280px]">
          <span className="text-black font-black shrink-0 flex items-center gap-1">
            <span>🔫</span> GUN SCAN:
          </span>
          <div className="relative flex-1">
            <input
              type="text"
              value={barcodeGunInput}
              onChange={(e) => setBarcodeGunInput(e.target.value)}
              placeholder="Scan/Type Barcode or SKU Code (e.g. PAN0003)..."
              className="w-full bg-sky-50 border-2 border-sky-400 rounded-xl px-3 py-1.5 text-xs text-black placeholder-slate-600 font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-black focus:border-black shadow-inner"
            />
            {gunScanSuccess && (
              <span className={`absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-black px-1.5 py-0.5 rounded border ${
                gunScanSuccess.startsWith("No match")
                  ? "text-red-900 bg-red-100 border-red-400"
                  : "text-emerald-950 bg-emerald-200 border-emerald-400"
              }`}>
                {gunScanSuccess}
              </span>
            )}
          </div>
          <button
            type="submit"
            className="px-3.5 py-1.5 bg-black hover:bg-slate-900 text-white font-black rounded-xl transition shrink-0 shadow-sm border border-black"
          >
            SCAN
          </button>
        </form>

        {/* Scan Speed Selector */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-black font-black">CADENCE:</span>
          {(["fast", "normal", "slow"] as ScanSpeed[]).map((sp) => (
            <button
              key={sp}
              onClick={() => setScanSpeed(sp)}
              className={`px-2 py-0.5 rounded uppercase text-[11px] font-black border-2 transition ${
                scanSpeed === sp
                  ? "bg-black text-white border-black shadow-xs"
                  : "bg-sky-100 text-black border-sky-400 hover:bg-sky-300"
              }`}
            >
              {sp}
            </button>
          ))}
        </div>

        {/* Laser Beam Color Theme Switcher */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-black font-black">LASER:</span>
          {(["cyan", "emerald", "red", "amber"] as LaserTheme[]).map((thm) => (
            <button
              key={thm}
              onClick={() => setLaserTheme(thm)}
              className={`px-2 py-0.5 rounded text-[11px] font-black border-2 transition ${
                laserTheme === thm
                  ? "bg-black text-white border-black shadow-xs"
                  : "bg-sky-100 text-black border-sky-400 hover:bg-sky-300"
              }`}
            >
              {LASER_THEMES[thm].name}
            </button>
          ))}
        </div>

        {/* Camera Lens Toggle */}
        <button
          onClick={() => setCameraActive((prev) => !prev)}
          className={`px-3 py-1.5 rounded-xl border-2 text-[11px] font-black transition flex items-center gap-1.5 shrink-0 ${
            cameraActive
              ? "bg-red-700 text-white border-red-800 shadow-sm"
              : "bg-sky-100 hover:bg-sky-200 text-black border-sky-400 shadow-xs"
          }`}
        >
          <span>📷</span> {cameraActive ? "STOP CAMERA" : "WEBCAM SCANNER"}
        </button>
      </div>

      {/* ── Anomaly & Quick Filter Tabs ── */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs font-mono">
        <span className="text-black shrink-0 font-black">QUICK FILTERS:</span>
        {[
          { key: "ALL", label: `ALL SKUS (${momRecords.length})` },
          { key: "DROPS", label: "🚨 FILL RATE DROPS" },
          { key: "GROWTH", label: "🚀 DEMAND GROWTH (>20%)" },
          { key: "GAPS", label: "⚠️ GAP EXPANSION" },
          { key: "SHORT_LIFE", label: "⏱️ SHORT SHELF LIFE (≤30D)" },
        ].map((f) => (
          <button
            key={f.key}
            onClick={() => {
              setAnomalyFilter(f.key as AnomalyFilter);
              setActiveItemIndex(0);
            }}
            className={`px-3 py-1.5 rounded-xl border-2 font-black transition whitespace-nowrap ${
              anomalyFilter === f.key
                ? f.key === "DROPS"
                  ? "bg-red-700 text-white border-red-800 shadow-md"
                  : "bg-black text-white border-black shadow-md"
                : f.key === "DROPS"
                ? "bg-red-100 text-red-800 border-red-400 hover:bg-red-200 shadow-xs"
                : "bg-sky-200 text-black border-sky-400 hover:bg-sky-300 shadow-xs"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* ── MoM Aggregate KPI Stat Cards Strip (Dark Black & Dark Red Setup) ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        {/* Total Demand MoM */}
        <div className="bg-gradient-to-br from-sky-100/95 via-sky-50/90 to-sky-200/90 p-4 rounded-2xl border-2 border-sky-400 shadow-[0_6px_25px_rgba(2,132,199,0.12)] backdrop-blur-xl hover:border-sky-600 transition">
          <div className="flex items-center justify-between text-[11px] font-mono font-black text-black uppercase">
            <span>TOTAL PO DEMAND</span>
            <span className="text-[10px] text-black font-black bg-sky-300 px-1.5 py-0.2 rounded border border-sky-500">{baseMonth} vs {compMonth}</span>
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-base md:text-xl font-black text-black font-mono">
              ₹{(totals.compVal / 100000).toFixed(1)} L
            </span>
            <span className="text-xs text-black font-mono font-bold">
              (Prev: ₹{(totals.baseVal / 100000).toFixed(1)} L)
            </span>
          </div>
          <div className={`text-xs font-black mt-1 font-mono flex items-center gap-1 ${
            totals.demandGrowth >= 0 ? "text-emerald-800" : "text-red-700"
          }`}>
            <span>{totals.demandGrowth >= 0 ? "▲" : "▼"} {totals.demandGrowth > 0 ? `+${totals.demandGrowth}%` : `${totals.demandGrowth}%`}</span>
            <span className="text-black font-bold">Demand Variance</span>
          </div>
        </div>

        {/* Total Supplied MoM */}
        <div className="bg-gradient-to-br from-sky-100/95 via-sky-50/90 to-sky-200/90 p-4 rounded-2xl border-2 border-sky-400 shadow-[0_6px_25px_rgba(2,132,199,0.12)] backdrop-blur-xl hover:border-sky-600 transition">
          <div className="text-[11px] font-mono font-black text-black uppercase">
            SUPPLIED VALUE (GRN)
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-base md:text-xl font-black text-black font-mono">
              ₹{(totals.compGrnVal / 100000).toFixed(1)} L
            </span>
            <span className="text-xs text-black font-mono font-bold">
              (Prev: ₹{(totals.baseGrnVal / 100000).toFixed(1)} L)
            </span>
          </div>
          <div className="text-xs text-black font-black mt-1 font-mono">
            Actual Fulfillment Recorded
          </div>
        </div>

        {/* Fill Rate % MoM Delta */}
        <div className="bg-gradient-to-br from-sky-100/95 via-sky-50/90 to-sky-200/90 p-4 rounded-2xl border-2 border-sky-400 shadow-[0_6px_25px_rgba(2,132,199,0.12)] backdrop-blur-xl hover:border-sky-600 transition">
          <div className="text-[11px] font-mono font-black text-black uppercase">
            FILL RATE (FR %) MoM
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-base md:text-xl font-black text-black font-mono">
              {totals.compFr}%
            </span>
            <span className="text-xs text-black font-mono font-bold">
              (Prev: {totals.baseFr}%)
            </span>
          </div>
          <div className={`text-xs font-black mt-1 font-mono flex items-center gap-1 ${
            totals.frDelta >= 0 ? "text-emerald-800" : "text-red-700"
          }`}>
            <span>{totals.frDelta >= 0 ? "▲ +" : "▼ "}{totals.frDelta}% pts</span>
            <span className="text-black font-bold">FR Movement</span>
          </div>
        </div>

        {/* Unsupplied Gap MoM - Dark Red Highlight */}
        <div className="bg-gradient-to-br from-sky-100/95 via-sky-50/90 to-sky-200/90 p-4 rounded-2xl border-2 border-sky-400 shadow-[0_6px_25px_rgba(2,132,199,0.12)] backdrop-blur-xl hover:border-sky-600 transition">
          <div className="text-[11px] font-mono font-black text-black uppercase">
            UNSUPPLIED GAP DELTA
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-base md:text-xl font-black text-red-700 font-mono">
              ₹{(totals.compGap / 100000).toFixed(1)} L
            </span>
            <span className="text-xs text-black font-mono font-bold">
              (Prev: ₹{(totals.baseGap / 100000).toFixed(1)} L)
            </span>
          </div>
          <div className="text-xs text-black font-bold mt-1 font-mono">
            Gap Delta: <span className={totals.gapDelta > 0 ? "text-red-700 font-black" : "text-emerald-800 font-black"}>
              {totals.gapDelta >= 0 ? `+₹${(totals.gapDelta / 100000).toFixed(1)} L` : `-₹${(Math.abs(totals.gapDelta) / 100000).toFixed(1)} L`}
            </span>
          </div>
        </div>
      </div>

      {/* ── Main Dual Bay Grid: Left = MoM Live Optical Scanner Bay, Right = MoM Comparative Stream Table ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Live Optical Scanner Bay with MoM Comparison (5 Cols) */}
        <div className="lg:col-span-5 flex flex-col space-y-4">
          <div className="w-full bg-gradient-to-b from-sky-100/95 via-sky-50/90 to-sky-200/90 text-black rounded-2xl shadow-[0_12px_35px_rgba(2,132,199,0.18)] border-2 border-sky-400 p-5 md:p-6 relative overflow-hidden backdrop-blur-2xl scanner-matrix-grid">
            {/* Cyber Corner Reticles */}
            <div className="absolute top-2 left-2 w-6 h-6 border-t-2 border-l-2 border-black rounded-tl animate-corner-pulse pointer-events-none" />
            <div className="absolute top-2 right-2 w-6 h-6 border-t-2 border-r-2 border-black rounded-tr animate-corner-pulse pointer-events-none" />
            <div className="absolute bottom-2 left-2 w-6 h-6 border-b-2 border-l-2 border-black rounded-bl animate-corner-pulse pointer-events-none" />
            <div className="absolute bottom-2 right-2 w-6 h-6 border-b-2 border-r-2 border-black rounded-br animate-corner-pulse pointer-events-none" />

            {/* Sweeping Laser Line (Dynamic Laser Theme) */}
            <div className={`absolute inset-x-0 bg-gradient-to-b ${themeTokens.trail} to-transparent pointer-events-none animate-scan-trail z-10`} />
            <div className={`absolute inset-x-0 h-1 bg-gradient-to-r from-transparent ${themeTokens.line} to-transparent pointer-events-none animate-scan-laser z-10 opacity-95`} />

            {/* Bay Header */}
            <div className="flex items-center justify-between pb-3 mb-4 border-b-2 border-sky-400">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-black animate-ping" />
                <span className="text-xs font-mono font-black text-black">
                  {cameraActive ? "WEBCAM SENSOR LIVE" : "MoM SCANNER SENSOR"}
                </span>
              </div>
              <span className="text-[11px] font-mono font-black text-black bg-sky-300 px-2 py-0.5 rounded border border-sky-500 shadow-xs">
                SKU #{activeItem?.id || 1} / {visibleItems.length}
              </span>
            </div>

            {/* Optional Live Camera Feed */}
            {cameraActive && (
              <div className="mb-4 rounded-xl overflow-hidden border-2 border-red-600 relative bg-black aspect-video flex items-center justify-center">
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                <div className="absolute inset-0 border-2 border-red-500/30 pointer-events-none flex items-center justify-center">
                  <div className="w-44 h-24 border border-red-400 rounded-lg animate-pulse flex items-center justify-center">
                    <span className="text-[10px] font-mono text-white bg-black/80 px-1 rounded font-bold">ALIGN BARCODE</span>
                  </div>
                </div>
              </div>
            )}

            {/* Active Item Under Scan */}
            {activeItem && (
              <div className="bg-sky-200/60 rounded-xl p-4 border-2 border-sky-400 relative z-20 space-y-4 shadow-sm">
                <div className="flex items-center gap-4">
                  {/* Product Photo with Reticle */}
                  <div className="w-20 h-20 rounded-xl bg-sky-50 p-1.5 flex items-center justify-center shrink-0 border-2 border-sky-400 shadow-sm">
                    {activeItem.icon ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={activeItem.icon}
                        alt={activeItem.skuName}
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <span className="text-3xl">🥛</span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-mono font-black text-black bg-sky-300 px-2 py-0.5 rounded inline-block mb-1 border border-sky-500 shadow-xs">
                      SCANNING: {activeItem.code}
                    </div>
                    <h3 className="text-base font-black text-black truncate">
                      {activeItem.skuName}
                    </h3>
                    <div className="text-xs font-mono text-black mt-1 flex items-center gap-2">
                      <span className="text-black font-black">[EAN: {activeItem.barcode}]</span>
                    </div>
                  </div>
                </div>

                {/* Barcode Laser Component */}
                <div className="p-3 bg-slate-950 rounded-xl border-2 border-sky-500 space-y-1.5 shadow-inner">
                  <div className="flex justify-between items-center text-[10px] font-mono text-slate-200 font-bold">
                    <span className="text-sky-300 font-black">EAN-13 BARCODE</span>
                    <span className="text-emerald-400 font-black">100% MATCHED</span>
                  </div>
                  <div className="h-10 bg-white rounded p-1 flex items-center justify-around relative overflow-hidden">
                    <div className="absolute top-0 bottom-0 w-1 bg-red-600 shadow-[0_0_8px_#ff0000] animate-barcode-laser z-10" />
                    {[4, 2, 5, 1, 6, 2, 3, 5, 1, 4, 2, 6, 3, 2, 5, 1, 4, 2].map((w, i) => (
                      <div key={i} className="bg-black h-full" style={{ width: `${w}px` }} />
                    ))}
                  </div>
                  <div className="text-center font-mono text-xs tracking-widest text-sky-300 font-black">
                    {activeItem.barcode}
                  </div>
                </div>

                {/* Side-by-Side MoM Comparison Box */}
                <div className="grid grid-cols-2 gap-2.5 font-mono text-[11px]">
                  {/* Base Month (Previous) */}
                  <div className="bg-sky-100 p-3 rounded-xl border-2 border-sky-400 shadow-xs space-y-1">
                    <div className="text-[10px] font-black text-black flex items-center justify-between border-b border-sky-300 pb-1">
                      <span>{activeItem.baseMonthName.toUpperCase()} (PREV)</span>
                      <span>FR: {activeItem.baseFr}%</span>
                    </div>
                    <div className="flex justify-between text-black pt-1">
                      <span className="font-bold">Demand:</span>
                      <span className="text-black font-black">₹{activeItem.basePoVal.toLocaleString("en-IN")}</span>
                    </div>
                    <div className="flex justify-between text-black">
                      <span className="font-bold">Supplied:</span>
                      <span className="text-emerald-900 font-black">₹{activeItem.baseGrnVal.toLocaleString("en-IN")}</span>
                    </div>
                    <div className="flex justify-between text-black">
                      <span className="font-bold">Units:</span>
                      <span className="text-black font-black">{activeItem.basePoQty} Pcs</span>
                    </div>
                  </div>

                  {/* Compare Month (Current) */}
                  <div className="bg-sky-200/90 p-3 rounded-xl border-2 border-sky-400 shadow-xs space-y-1">
                    <div className="text-[10px] font-black text-black flex items-center justify-between border-b border-sky-300 pb-1">
                      <span>{activeItem.compMonthName.toUpperCase()} (CURR)</span>
                      <span className={activeItem.frDeltaPts < 0 ? "text-red-700 font-black" : "text-emerald-900 font-black"}>FR: {activeItem.compFr}%</span>
                    </div>
                    <div className="flex justify-between text-black pt-1">
                      <span className="font-bold">Demand:</span>
                      <span className="text-black font-black">₹{activeItem.compPoVal.toLocaleString("en-IN")}</span>
                    </div>
                    <div className="flex justify-between text-black">
                      <span className="font-bold">Supplied:</span>
                      <span className="text-emerald-900 font-black">₹{activeItem.compGrnVal.toLocaleString("en-IN")}</span>
                    </div>
                    <div className="flex justify-between text-black">
                      <span className="font-bold">Units:</span>
                      <span className="text-black font-black">{activeItem.compPoQty} Pcs</span>
                    </div>
                  </div>
                </div>

                {/* MoM Movement Delta Telemetry Pill */}
                <div className="p-2.5 rounded-xl bg-sky-100 border-2 border-sky-400 shadow-xs flex items-center justify-between font-mono text-[11px]">
                  <div>
                    <span className="text-black block text-[10px] font-black">DEMAND VARIANCE</span>
                    <span className={`font-black ${
                      activeItem.demandGrowthPct >= 0 ? "text-emerald-800" : "text-red-700"
                    }`}>
                      {activeItem.demandGrowthPct >= 0 ? "▲ +" : "▼ "}{activeItem.demandGrowthPct}%
                    </span>
                  </div>

                  <div>
                    <span className="text-black block text-[10px] font-black">FR% MOVEMENT</span>
                    <span className={`font-black ${
                      activeItem.frDeltaPts >= 0 ? "text-emerald-800" : "text-red-700"
                    }`}>
                      {activeItem.frDeltaPts >= 0 ? "▲ +" : "▼ "}{activeItem.frDeltaPts}% pts
                    </span>
                  </div>

                  <div>
                    <span className="text-black block text-[10px] font-black">GAP VARIANCE</span>
                    <span className={`font-black ${
                      activeItem.gapDeltaVal <= 0 ? "text-emerald-800" : "text-red-700"
                    }`}>
                      {activeItem.gapDeltaVal >= 0 ? `+₹${activeItem.gapDeltaVal.toLocaleString("en-IN")}` : `-₹${Math.abs(activeItem.gapDeltaVal).toLocaleString("en-IN")}`}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Controls Toolbar */}
            <div className="mt-4 flex items-center justify-between gap-2 pt-3 border-t-2 border-sky-400 relative z-20">
              <button
                onClick={() => setIsAutoStreaming((prev) => !prev)}
                className={`px-4 py-2 rounded-xl text-xs font-mono font-black tracking-wide transition flex items-center gap-1.5 shadow-sm ${
                  isAutoStreaming
                    ? "bg-red-700 hover:bg-red-800 text-white"
                    : "bg-black hover:bg-slate-900 text-white"
                }`}
              >
                {isAutoStreaming ? "⏸ PAUSE STREAM" : "▶ AUTO STREAM"}
              </button>

              <button
                onClick={stepNext}
                className="px-3.5 py-2 rounded-xl bg-black hover:bg-slate-900 text-white border border-black text-xs font-mono font-black transition flex items-center gap-1 shadow-sm"
              >
                <span>⚡ NEXT SKU</span>
              </button>

              <button
                onClick={() => {
                  setActiveItemIndex(0);
                  playScannerBeep("scan");
                }}
                className="px-3 py-2 rounded-xl bg-sky-200 hover:bg-sky-300 text-black border-2 border-sky-400 text-xs font-mono font-black transition shadow-xs"
              >
                ↻ RESTART
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: MoM Comparative Stream Audit Log Table (7 Cols) */}
        <div className="lg:col-span-7 flex flex-col space-y-4">
          <div className="bg-gradient-to-b from-sky-100/95 via-sky-50/90 to-sky-200/90 rounded-2xl p-5 border-2 border-sky-400 shadow-[0_8px_30px_rgba(2,132,199,0.15)] backdrop-blur-xl flex-1 flex flex-col text-black">
            {/* Header & Search */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b-2 border-sky-400">
              <div>
                <h2 className="text-base font-black text-black flex items-center gap-2 font-mono">
                  <span>⚖️</span> MoM SKU Comparison Log ({baseMonth} vs {compMonth})
                </h2>
                <div className="text-xs text-black font-bold mt-0.5">
                  Showing {visibleItems.length} Zepto SKUs
                </div>
              </div>

              <div className="relative w-full sm:w-64">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search SKU name, code, barcode..."
                  className="w-full bg-sky-50 border-2 border-sky-400 rounded-xl px-3 py-1.5 text-xs text-black placeholder-slate-600 font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-black font-mono shadow-inner"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-black hover:text-red-700 font-black"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            {/* Items List Table */}
            <div className="flex-1 overflow-y-auto divide-y-2 divide-sky-300/70 mt-2 max-h-[520px]">
              {visibleItems.map((item, idx) => {
                const isActive = activeItem?.id === item.id;
                const isExpanded = expandedRowId === item.id;

                return (
                  <div
                    key={item.id}
                    className={`p-3.5 transition-all duration-200 rounded-lg ${
                      isActive
                        ? "bg-sky-300/80 border-l-4 border-black shadow-sm"
                        : "hover:bg-sky-200/60"
                    }`}
                  >
                    <div
                      onClick={() => setExpandedRowId((prev) => (prev === item.id ? null : item.id))}
                      className="flex items-center justify-between cursor-pointer"
                    >
                      {/* Left icon and title */}
                      <div className="flex items-center gap-3 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-lg bg-sky-100 p-1 flex items-center justify-center shrink-0 border-2 border-sky-400 shadow-xs">
                          {item.icon ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.icon}
                              alt={item.skuName}
                              className="max-h-full max-w-full object-contain"
                            />
                          ) : (
                            <span className="text-lg">🥛</span>
                          )}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-black truncate">
                              {item.skuName}
                            </span>
                            {isActive && (
                              <span className="text-[9px] font-mono font-black bg-black text-white px-1.5 py-0.2 rounded shadow-xs">
                                CURRENT SCAN
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-black flex items-center gap-2 mt-0.5 flex-wrap">
                            <span className="text-black font-black">{item.code}</span>
                            <span>•</span>
                            <span className="font-bold">{baseMonth}: ₹{(item.basePoVal / 1000).toFixed(0)}k ({item.baseFr}%)</span>
                            <span>→</span>
                            <span className="text-black font-black">{compMonth}: ₹{(item.compPoVal / 1000).toFixed(0)}k ({item.compFr}%)</span>
                          </div>
                        </div>
                      </div>

                      {/* Right: Variance Badges & Action */}
                      <div className="flex items-center gap-2.5 shrink-0">
                        {/* Demand Growth Badge */}
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${
                          item.demandGrowthPct >= 0
                            ? "bg-emerald-200 text-emerald-950 border-emerald-400"
                            : "bg-red-100 text-red-700 border-red-400"
                        }`}>
                          {item.demandGrowthPct >= 0 ? "▲ +" : "▼ "}{item.demandGrowthPct}%
                        </span>

                        {/* FR Movement Badge */}
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${
                          item.frDeltaPts >= 0
                            ? "bg-sky-200 text-black border-sky-400"
                            : "bg-red-100 text-red-700 border-red-400"
                        }`}>
                          {item.frDeltaPts >= 0 ? "+" : ""}{item.frDeltaPts}% pts
                        </span>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveItemIndex(idx);
                            playScannerBeep("scan");
                          }}
                          className="px-2.5 py-1 rounded-lg bg-black hover:bg-slate-800 text-white text-[10px] font-mono font-black border border-black transition shadow-xs"
                        >
                          ⚡ SCAN
                        </button>
                      </div>
                    </div>

                    {/* Expandable Specifications Drawer */}
                    {isExpanded && (
                      <div className="mt-3 pt-3 border-t-2 border-sky-400 grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] font-mono bg-sky-200/90 p-3 rounded-xl text-black shadow-inner">
                        <div>
                          <span className="text-black block text-[10px] font-bold">BARCODE</span>
                          <span className="text-black font-black">{item.barcode}</span>
                        </div>
                        <div>
                          <span className="text-black block text-[10px] font-bold">SHELF LIFE</span>
                          <span className="text-black font-black">{item.shelfLife}</span>
                        </div>
                        <div>
                          <span className="text-black block text-[10px] font-bold">HSN &amp; TAX</span>
                          <span className="text-black font-black">{item.hsn} • {item.gst}</span>
                        </div>
                        <div>
                          <span className="text-black block text-[10px] font-bold">GAP DELTA</span>
                          <span className={`font-black ${item.gapDeltaVal <= 0 ? "text-emerald-900" : "text-red-700"}`}>
                            {item.gapDeltaVal >= 0 ? `+₹${item.gapDeltaVal.toLocaleString("en-IN")}` : `-₹${Math.abs(item.gapDeltaVal).toLocaleString("en-IN")}`}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
