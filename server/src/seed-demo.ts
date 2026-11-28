/**
 * Adds two demo gates with cameras and a few staff plates, and prints the
 * camera keys for the simulator. Safe to run more than once.
 *   npm run seed:demo -w server
 */
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { newCameraKey } from './auth.js';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { displayPlate, plateKey } from '@plategate/core';

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
await migrate(db);

const gates = [
  { name: 'Main Gate', staffOnly: false, cameras: [['Main entry lane', 'entry'], ['Main exit lane', 'exit']] },
  { name: 'Staff Gate', staffOnly: true, cameras: [['Staff entry', 'entry'], ['Staff exit', 'exit']] },
] as const;

const cameras: { name: string; gate: string; direction: string; staffOnly: boolean; key: string }[] = [];
for (const g of gates) {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO gates (name, staff_only) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET staff_only = EXCLUDED.staff_only RETURNING id`,
    [g.name, g.staffOnly],
  );
  for (const [name, direction] of g.cameras) {
    const k = newCameraKey();
    await db.query('DELETE FROM cameras WHERE gate_id = $1 AND name = $2', [rows[0].id, name]);
    await db.query('INSERT INTO cameras (gate_id, name, direction, key_hash, key_hint) VALUES ($1,$2,$3,$4,$5)', [rows[0].id, name, direction, k.hash, k.hint]);
    cameras.push({ name, gate: g.name, direction, staffOnly: g.staffOnly, key: k.key });
  }
}
for (const [plate, owner, dept] of [['KX70 RTA', 'J. Okafor', 'IT'], ['LB19 MWD', 'S. Patel', 'Facilities'], ['GN68 PLE', 'A. Mensah', 'Security']]) {
  await db.query(
    `INSERT INTO staff_vehicles (plate_key, plate, owner_name, department) VALUES ($1,$2,$3,$4) ON CONFLICT (plate_key) DO NOTHING`,
    [plateKey(plate), displayPlate(plate), owner, dept],
  );
}
const out = new URL('../../simulator/cameras.json', import.meta.url);
writeFileSync(out, JSON.stringify({ server: `http://localhost:${config.PORT}`, cameras }, null, 2));
console.log('Demo gates, cameras and staff plates are ready.');
for (const c of cameras) console.log(`  ${`${c.gate} / ${c.name}`.padEnd(32)} ${c.direction}`);
console.log(`Camera keys saved to ${fileURLToPath(out)} for the simulator (keep this file private).`);
await db.end();
