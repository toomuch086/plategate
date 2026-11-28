/**
 * Turns a phone or laptop into a gate camera: it reads plates through its
 * camera (or by typing), sends them to the server, and shows the barrier
 * decision full screen.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { plateKey, type ReadResult } from '@plategate/core';
import { forgetKey, heartbeat, listenForCommands, loadKey, saveKey, sendRead, type CameraIdentity } from './device';
import { grabPlateImage, GUIDE, loadOcr, readPlate } from './ocr';
import './gate.css';

type Shown = { kind: 'open' | 'hold' | 'info'; title: string; plate?: string; detail: string; at: number };

const AUTO_INTERVAL_MS = 1200;
const SAME_PLATE_COOLDOWN_MS = 15_000;

export function GatePage() {
  const [key, setKey] = useState(loadKey);
  const [me, setMe] = useState<CameraIdentity | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const beat = () => heartbeat(key).then((r) => alive && (setMe(r), setError('')), (e) => {
      if (!alive) return;
      setError(e.message);
      if (e.status === 401) setMe(null);
    });
    beat();
    const t = window.setInterval(beat, 60_000);
    return () => { alive = false; window.clearInterval(t); };
  }, [key]);

  if (!key || (!me && error)) {
    return <Pair error={error} onKey={(k) => { saveKey(k); setError(''); setKey(k); }} />;
  }
  if (!me) return <div className="gatepage center"><p>Connecting…</p></div>;
  return <Camera k={key} me={me} onForget={() => { forgetKey(); setKey(''); setMe(null); }} />;
}

function Pair({ error, onKey }: { error: string; onKey: (k: string) => void }) {
  const [v, setV] = useState('');
  return (
    <div className="gatepage center">
      <form className="pair" onSubmit={(e) => { e.preventDefault(); onKey(v.trim()); }}>
        <div className="psign">P</div>
        <h1>Set up this device as a gate camera</h1>
        <p>On the dashboard, open <b>Gates &amp; cameras</b>, add a camera (or press <b>New key</b> on one) and scan the QR code with this device. Or paste the camera key here.</p>
        <input id="pair-key" value={v} onChange={(e) => setV(e.target.value)} placeholder="pgcam_…" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        {error && <p className="err" role="alert">{error === 'Unknown camera key.' ? 'That key is not recognised. Make a new one on the Gates page.' : error}</p>}
        <button disabled={!v.trim().startsWith('pgcam_')}>Connect</button>
      </form>
    </div>
  );
}

function Camera({ k, me, onForget }: { k: string; me: CameraIdentity; onForget: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [camState, setCamState] = useState<'off' | 'starting' | 'on' | 'denied' | 'unsupported'>('off');
  const [ocrState, setOcrState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState('');
  const [typed, setTyped] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [linked, setLinked] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const lastSent = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const previous = useRef('');
  const audio = useRef<AudioContext | null>(null);

  const beep = (good: boolean) => {
    const ctx = audio.current;
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = good ? 880 : 220;
    g.gain.value = 0.15;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (good ? 0.15 : 0.4));
  };

  const show = useCallback((r: ReadResult, plate: string) => {
    const title = r.action === 'open' ? 'Barrier open' : r.decision === 'exit_pay' ? 'Please pay' : 'Please wait';
    setShown({ kind: r.action === 'open' ? 'open' : 'hold', title, plate, detail: r.message, at: Date.now() });
    beep(r.action === 'open');
  }, []);

  const submit = useCallback(async (plate: string, confidence?: number) => {
    const pk = plateKey(plate);
    lastSent.current = { key: pk, at: Date.now() };
    setBusy(true);
    try {
      const r = await sendRead(k, plate, confidence);
      show(r, plate.toUpperCase());
    } catch (e) {
      setShown({ kind: 'info', title: 'Not sent', plate, detail: (e as Error).message, at: Date.now() });
    } finally {
      setBusy(false);
    }
  }, [k, show]);

  // Barrier commands pushed by the server (payment taken, manual open).
  useEffect(() => listenForCommands(k, (c) => {
    setShown({ kind: 'open', title: 'Barrier open', detail: c.reason === 'paid' ? 'Payment received. Thank you.' : `Opened by the office (${c.reason.replace(/^manual: /, '')}).`, at: Date.now() });
    beep(true);
  }, setLinked), [k]);

  // Keep the screen on while this page is used as a gate.
  useEffect(() => {
    let lock: any;
    const req = () => (navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l; }, () => {});
    req();
    const vis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release?.(); };
  }, []);

  const startCamera = async (mode = facing) => {
    audio.current ??= new AudioContext();
    if (!navigator.mediaDevices?.getUserMedia) { setCamState('unsupported'); return; }
    setCamState('starting');
    try {
      (video.current?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.current!.srcObject = stream;
      await video.current!.play();
      setCamState('on');
      setOcrState('loading');
      loadOcr().then(() => setOcrState('ready'), () => setOcrState('failed'));
    } catch (e) {
      setCamState((e as Error).name === 'NotAllowedError' ? 'denied' : 'unsupported');
    }
  };
  useEffect(() => () => (video.current?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop()), []);

  const scanOnce = useCallback(async (fromButton: boolean) => {
    if (!video.current || !canvas.current || ocrState !== 'ready') return;
    if (!grabPlateImage(video.current, canvas.current)) return;
    const r = await readPlate(canvas.current).catch(() => null);
    setSeen(r ? `${r.plate} (${r.confidence}%)` : '');
    if (!r) { previous.current = ''; if (fromButton) setShown({ kind: 'info', title: 'No plate found', detail: 'Fill the box with the plate and try again, or type it below.', at: Date.now() }); return; }
    const pk = plateKey(r.plate);
    const recent = lastSent.current.key === pk && Date.now() - lastSent.current.at < SAME_PLATE_COOLDOWN_MS;
    // In auto mode, wait until two scans in a row agree before sending.
    if (fromButton || (previous.current === pk && !recent)) {
      previous.current = '';
      await submit(r.plate, r.confidence);
    } else {
      previous.current = pk;
    }
  }, [ocrState, submit]);

  useEffect(() => {
    if (!auto || camState !== 'on' || ocrState !== 'ready') return;
    let stop = false;
    (async () => {
      while (!stop) {
        const t0 = Date.now();
        if (!busy) await scanOnce(false);
        await new Promise((r) => setTimeout(r, Math.max(150, AUTO_INTERVAL_MS - (Date.now() - t0))));
      }
    })();
    return () => { stop = true; };
  }, [auto, camState, ocrState, busy, scanOnce]);

  // Clear the result banner after a while.
  useEffect(() => {
    if (!shown) return;
    const t = window.setTimeout(() => setShown(null), shown.kind === 'hold' ? 20_000 : 6_000);
    return () => window.clearTimeout(t);
  }, [shown]);

  return (
    <div className="gatepage">
      <header className="gbar">
        <div><b>{me.gate}</b> · {me.camera}</div>
        <span className={`lane ${me.direction}`}>{me.direction === 'entry' ? 'Entry' : 'Exit'}</span>
        <span className={`link ${linked ? 'on' : ''}`} title={linked ? 'Connected to the server' : 'Reconnecting to the server'}>{linked ? 'Online' : 'Offline'}</span>
      </header>

      <div className="viewer">
        <video ref={video} playsInline muted className={camState === 'on' ? '' : 'hidden'} />
        {camState === 'on' && (
          <div className="guide" style={{ left: `${GUIDE.x * 100}%`, top: `${GUIDE.y * 100}%`, width: `${GUIDE.w * 100}%`, height: `${GUIDE.h * 100}%` }}>
            <span>{ocrState === 'loading' ? 'Loading plate reader…' : ocrState === 'failed' ? 'Plate reader failed to load. Type plates below.' : 'Fit the plate in this box'}</span>
          </div>
        )}
        {camState !== 'on' && (
          <div className="camoff">
            {camState === 'denied' && <p>Camera access was refused. Allow the camera for this site in the browser settings, then try again.</p>}
            {camState === 'unsupported' && <p>This browser can't use the camera here. Open this page over <b>https://</b> (see the pilot guide), or type plates below.</p>}
            <button onClick={() => startCamera()} disabled={camState === 'starting'}>{camState === 'starting' ? 'Starting…' : 'Start camera'}</button>
          </div>
        )}
        {shown && (
          <div className={`banner ${shown.kind}`} role="status" onClick={() => setShown(null)}>
            <div className="big">{shown.title}</div>
            {shown.plate && <div className="plate">{shown.plate}</div>}
            <div className="detail">{shown.detail}</div>
          </div>
        )}
      </div>

      <div className="controls">
        {camState === 'on' && (
          <div className="crow">
            <label className="tog"><input id="auto" type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Read plates automatically</label>
            <button onClick={() => scanOnce(true)} disabled={busy || ocrState !== 'ready'}>Read now</button>
            <button className="ghost" onClick={() => { const f = facing === 'environment' ? 'user' : 'environment'; setFacing(f); startCamera(f); }}>Switch camera</button>
          </div>
        )}
        {seen && <div className="seen">Camera sees: {seen}</div>}
        <form className="crow" onSubmit={(e) => { e.preventDefault(); audio.current ??= new AudioContext(); submit(typed.trim()).then(() => setTyped('')); }}>
          <input id="typed" value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} placeholder="Type a plate" autoCapitalize="characters" autoComplete="off" />
          <button disabled={busy || typed.trim().length < 2}>Send</button>
        </form>
        <canvas ref={canvas} className="hidden" />
        <button className="ghost small" onClick={onForget}>Use a different camera key</button>
      </div>
    </div>
  );
}
