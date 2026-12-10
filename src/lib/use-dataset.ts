"use client";

import { useEffect, useSyncExternalStore } from "react";

/* ============================================================
   Shared client-side store for /api/data (~8 MB, 100k+ rows).

   Every dashboard page, plus the side nav, ticker and SyncStatus badge,
   used to fetch + JSON.parse the full dataset on its own and re-download
   it every 30s — 3-4 parallel 8 MB downloads per page view, and every poll
   handed React a brand-new object so all page-level useMemos recomputed.

   Now:
   - one in-flight request is shared by everyone who asks at the same time;
   - the parsed dataset is kept for the whole session, so switching between
     dashboards is instant (the dashboard layout never unmounts);
   - change detection hits the tiny /api/data?meta=1 at most once per
     CHECK_MS, and the full dataset is only re-downloaded when its meta
     actually changed. Unchanged data keeps the SAME object reference, so
     setState(sameData) is a no-op and nothing recomputes.

   loadDataset()  — Promise drop-in for fetch("/api/data").then(r => r.json())
   useDataset()   — hook form for components that just render from the data
   ============================================================ */

type Meta = { generated?: string; rows?: number; po_count?: number; [k: string]: any };
type State = { data: any | null; error: string };

const CHECK_MS = 60_000;

let state: State = { data: null, error: "" };
let inflight: Promise<any> | null = null;
let checking: Promise<void> | null = null;
let lastCheck = 0;
const listeners = new Set<() => void>();
const SERVER_STATE: State = { data: null, error: "" };

const metaKey = (m: Meta | undefined) => (m ? `${m.generated}|${m.rows}|${m.po_count}` : "");

function setState(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function fetchFull(force = false): Promise<any> {
  if (inflight) return inflight;
  inflight = fetch(force ? "/api/data?refresh=1" : "/api/data", force ? { cache: "no-store" } : undefined)
    .then(async (r) => {
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        throw new Error(body?.error || "HTTP " + r.status);
      }
      return r.json();
    })
    .then((d) => {
      lastCheck = Date.now();
      // Keep the old reference if nothing changed, so consumers don't recompute.
      const data = state.data && metaKey(state.data.meta) === metaKey(d?.meta) ? state.data : d;
      setState({ data, error: "" });
      return data;
    })
    .catch((e) => {
      setState({ data: state.data, error: String(e?.message || e) });
      throw e;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Cheap "has the dataset changed?" check; downloads the full dataset only if so. */
function checkForUpdate(): Promise<void> {
  if (checking || inflight) return checking || Promise.resolve();
  if (typeof document !== "undefined" && document.hidden) return Promise.resolve();
  lastCheck = Date.now();
  checking = fetch("/api/data?meta=1", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((res) => {
      if (res?.meta && metaKey(res.meta) !== metaKey(state.data?.meta)) {
        return fetchFull().then(() => undefined);
      }
    })
    .catch(() => {})
    .finally(() => {
      checking = null;
    });
  return checking;
}

/** Resolves with the shared dataset. Cached after the first load; a
    background change-check runs at most once per minute. */
export function loadDataset(): Promise<any> {
  if (state.data) {
    if (Date.now() - lastCheck > CHECK_MS) void checkForUpdate();
    return Promise.resolve(state.data);
  }
  return fetchFull();
}

/** Force a Google Sheet re-sync on the server and replace the shared copy. */
export function refreshDataset(): Promise<any> {
  return (inflight || Promise.resolve()).catch(() => {}).then(() => fetchFull(true));
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/* One poller for the whole app, alive while any useDataset() consumer is
   mounted (the ticker lives in the dashboard layout, so effectively always). */
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollUsers = 0;
const onVisible = () => {
  if (!document.hidden && Date.now() - lastCheck > CHECK_MS) void checkForUpdate();
};

function startPolling() {
  if (pollUsers++ > 0) return;
  pollTimer = setInterval(() => {
    if (!state.data) fetchFull().catch(() => {});
    else void checkForUpdate();
  }, CHECK_MS);
  document.addEventListener("visibilitychange", onVisible);
}

function stopPolling() {
  if (--pollUsers > 0) return;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  document.removeEventListener("visibilitychange", onVisible);
}

export function useDataset(): { data: any | null; error: string; loading: boolean } {
  const s = useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
  useEffect(() => {
    if (!state.data) loadDataset().catch(() => {});
    startPolling();
    return stopPolling;
  }, []);
  return { data: s.data, error: s.error, loading: !s.data && !s.error };
}
