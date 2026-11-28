/** Talks to the server as a camera, using the camera's own key. */
import type { ReadResult } from '@plategate/core';

const KEY_STORE = 'plategate.cameraKey';

export function loadKey(): string {
  // A key in the link (from the QR code) wins, then is removed from the address bar.
  const m = /[#&]key=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (m) {
    saveKey(m[1]);
    history.replaceState(null, '', location.pathname);
    return m[1];
  }
  try { return localStorage.getItem(KEY_STORE) ?? ''; } catch { return ''; }
}
export function saveKey(key: string) {
  try { localStorage.setItem(KEY_STORE, key); } catch { /* private mode: key lasts for this visit */ }
}
export function forgetKey() {
  try { localStorage.removeItem(KEY_STORE); } catch { /* ignore */ }
}

async function call<T>(key: string, method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Server said ${res.status}.`), { status: res.status });
  return data as T;
}

export interface CameraIdentity { camera: string; gate: string; direction: 'entry' | 'exit' }

export const heartbeat = (key: string) => call<CameraIdentity & { ok: true }>(key, 'POST', '/api/device/heartbeat');

export const sendRead = (key: string, plate: string, confidence?: number) =>
  call<ReadResult>(key, 'POST', '/api/device/reads', { plate, ...(confidence != null ? { confidence } : {}) });

export interface BarrierCommand { gateId: string; action: 'open'; reason: string; at: string }

/**
 * Listen for barrier commands (payment taken, opened by an operator).
 * EventSource cannot send an Authorization header, so this reads the stream with fetch.
 * Reconnects until the returned stop function is called.
 */
export function listenForCommands(key: string, onCommand: (c: BarrierCommand) => void, onStatus: (connected: boolean) => void) {
  let stopped = false;
  let ctrl: AbortController | null = null;
  (async () => {
    let delay = 1000;
    while (!stopped) {
      ctrl = new AbortController();
      try {
        const res = await fetch('/api/device/commands', { headers: { authorization: `Bearer ${key}` }, signal: ctrl.signal });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        onStatus(true);
        delay = 1000;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (ev === 'barrier' && data) onCommand(JSON.parse(data));
          }
        }
      } catch { /* fall through to reconnect */ }
      onStatus(false);
      if (stopped) break;
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 15000);
    }
  })();
  return () => { stopped = true; ctrl?.abort(); };
}
