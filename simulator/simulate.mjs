#!/usr/bin/env node
/**
 * PlateGate gate simulator. Pretends to be the ANPR cameras at your gates and
 * sends plate reads to the server exactly as real cameras would.
 *
 *   node simulator/simulate.mjs                  run continuous traffic
 *   node simulator/simulate.mjs read "Main entry lane" AB12CDE [confidence]
 *   node simulator/simulate.mjs listen "Main exit lane"   print barrier commands for that camera's gate
 *
 * Options (env): CAMERAS=path/to/cameras.json  SERVER=http://host:port  RATE=seconds-between-arrivals
 *                STAY=max-stay-seconds  STAFF_PLATES="KX70RTA,LB19MWD"
 * cameras.json is written by `npm run seed:demo -w server`, or by hand:
 *   { "server": "http://localhost:8080", "cameras": [{ "name": "...", "gate": "...", "direction": "entry", "staffOnly": false, "key": "pgcam_..." }] }
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = process.env.CAMERAS ?? fileURLToPath(new URL('./cameras.json', import.meta.url));
let config;
try {
  config = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  console.error(`Could not read ${file}. Run "npm run seed:demo -w server" first, or set CAMERAS=path.`);
  process.exit(1);
}
const SERVER = (process.env.SERVER ?? config.server ?? 'http://localhost:8080').replace(/\/$/, '');
const cams = config.cameras;
const RATE = Number(process.env.RATE ?? 4);
const STAY = Number(process.env.STAY ?? 90);
const STAFF = (process.env.STAFF_PLATES ?? 'KX70RTA,LB19MWD,GN68PLE').split(',').filter(Boolean);

const L = 'ABCDEFGHJKLMNOPRSTUVWXYZ';
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const randPlate = () => `${pick(L)}${pick(L)}${String(10 + Math.floor(Math.random() * 64)).padStart(2, '0')} ${pick(L)}${pick(L)}${pick(L)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const findCam = (name) => {
  const c = cams.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  if (!c) { console.error(`No camera named "${name}". Known: ${cams.map((x) => x.name).join(', ')}`); process.exit(1); }
  return c;
};

async function sendRead(cam, plate, confidence = 90 + Math.random() * 9.9) {
  const res = await fetch(`${SERVER}/api/device/reads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cam.key}` },
    body: JSON.stringify({ plate, confidence: Math.round(confidence * 10) / 10 }),
  });
  const body = await res.json().catch(() => ({}));
  const t = new Date().toLocaleTimeString();
  if (!res.ok) { console.log(`${t}  ${cam.gate.padEnd(12)} ${cam.direction.padEnd(5)} ${plate.padEnd(10)} ERROR ${res.status} ${body.error ?? ''}`); return body; }
  const icon = body.action === 'open' ? 'OPEN' : 'HOLD';
  console.log(`${t}  ${cam.gate.padEnd(12)} ${cam.direction.padEnd(5)} ${plate.padEnd(10)} ${icon}  ${body.decision.padEnd(24)} ${body.message}`);
  return body;
}

async function listen(cam) {
  console.log(`Listening for barrier commands for ${cam.gate} (Ctrl+C to stop)...`);
  const res = await fetch(`${SERVER}/api/device/commands`, { headers: { authorization: `Bearer ${cam.key}` } });
  if (!res.ok) { console.error(`Server said ${res.status}: ${await res.text()}`); process.exit(1); }
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const ev = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (ev === 'barrier') console.log(`${new Date().toLocaleTimeString()}  OPEN BARRIER  ${JSON.parse(data).reason}`);
    }
  }
}

async function traffic() {
  const entries = cams.filter((c) => c.direction === 'entry');
  const exits = cams.filter((c) => c.direction === 'exit');
  if (!entries.length || !exits.length) { console.error('Need at least one entry and one exit camera.'); process.exit(1); }
  console.log(`Simulating traffic against ${SERVER}: a car every ~${RATE}s, stays up to ${STAY}s. Ctrl+C to stop.\n`);
  const inside = new Set();
  for (;;) {
    const staff = Math.random() < 0.25;
    let plate = staff ? pick(STAFF.filter((p) => !inside.has(p)).concat([])) : randPlate();
    if (!plate) plate = randPlate();
    const pool = staff ? entries : entries.filter((c) => !c.staffOnly);
    const entryCam = pick(pool.length ? pool : entries);
    const lowConf = Math.random() < 0.08;
    const r = await sendRead(entryCam, plate, lowConf ? 40 + Math.random() * 20 : undefined).catch((e) => console.error(e.message));
    if (Math.random() < 0.2) await sendRead(entryCam, plate).catch(() => {}); // camera reads the waiting car again
    if (r?.action === 'open') {
      inside.add(plate);
      const stay = (5 + Math.random() * STAY) * 1000;
      setTimeout(async () => {
        const exitPool = exits.filter((c) => !c.staffOnly || staff);
        await sendRead(pick(exitPool.length ? exitPool : exits), plate).catch((e) => console.error(e.message));
        inside.delete(plate);
      }, stay);
    }
    await sleep(RATE * 1000 * (0.5 + Math.random()));
  }
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'read') {
  if (!args[1]) { console.error('Usage: simulate.mjs read "<camera name>" <plate> [confidence]'); process.exit(1); }
  await sendRead(findCam(args[0]), args[1], args[2] ? Number(args[2]) : 95);
} else if (cmd === 'listen') {
  await listen(findCam(args[0] ?? cams[0].name));
} else {
  await traffic();
}
