import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** Fetch a URL and refetch whenever the server reports a change (via /api/stream). */
export function useLive<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number>();

  const load = useCallback(async () => {
    if (!url) return;
    try {
      setData(await api<T>('GET', url));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [url]);

  useEffect(() => {
    load();
    return onServerChange(() => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(load, 150);
    });
  }, [load]);

  return { data, error, reload: load };
}

// One shared EventSource for the whole dashboard.
const listeners = new Set<() => void>();
let source: EventSource | null = null;
let connected = false;
const statusListeners = new Set<(c: boolean) => void>();

function ensureSource() {
  if (source) return;
  source = new EventSource('/api/stream');
  source.addEventListener('change', () => listeners.forEach((l) => l()));
  source.onopen = () => {
    if (!connected) listeners.forEach((l) => l()); // catch up after a reconnect
    connected = true;
    statusListeners.forEach((l) => l(true));
  };
  source.onerror = () => {
    connected = false;
    statusListeners.forEach((l) => l(false));
  };
}

export function closeServerStream() {
  source?.close();
  source = null;
  connected = false;
}

export function onServerChange(fn: () => void) {
  ensureSource();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useStreamStatus() {
  const [ok, setOk] = useState(connected);
  useEffect(() => {
    ensureSource();
    statusListeners.add(setOk);
    return () => { statusListeners.delete(setOk); };
  }, []);
  return ok;
}

/** Re-render every `ms` (for live timers). */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}
