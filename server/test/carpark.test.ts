import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, backdate, gate, read, setup, type Harness } from './helpers.js';

let h: Harness;
let main: Awaited<ReturnType<typeof gate>>;
let side: Awaited<ReturnType<typeof gate>>;
let staffGate: Awaited<ReturnType<typeof gate>>;

beforeAll(async () => {
  h = await setup();
  main = await gate(h, 'Main Gate');
  side = await gate(h, 'Side Gate');
  staffGate = await gate(h, 'Staff Gate', true);
  await api(h, 'POST', '/api/staff', { plate: 'KX70 RTA', ownerName: 'J. Okafor', department: 'IT' });
  // Turn off the repeat filter for most tests; one test turns it back on.
  const s = (await api(h, 'GET', '/api/settings')).body;
  await api(h, 'PUT', '/api/settings', { ...s, dedupeSeconds: 0 });
});
afterAll(async () => h?.close());
beforeEach(async () => {
  h.barriers.length = 0;
  await h.db.query('DELETE FROM payments; DELETE FROM plate_reads; DELETE FROM parking_sessions;');
});

describe('auth', () => {
  it('rejects requests without a session', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/overview' });
    expect(res.statusCode).toBe(401);
  });
  it('rejects a wrong password', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'nope' } });
    expect(res.statusCode).toBe(401);
  });
  it('rejects an unknown camera key', async () => {
    const r = await read(h, 'pgcam_wrong', 'AB12 CDE');
    expect(r.status).toBe(401);
  });
});

describe('guest parking', () => {
  it('admits a guest, holds them at exit until they pay, then opens', async () => {
    const entry = await read(h, main.entryKey, 'AB12 CDE', { confidence: 97 });
    expect(entry.body).toMatchObject({ action: 'open', decision: 'entry_open' });
    await backdate(h, entry.body.sessionId, 125); // 2h05m: 3 started hours at £2.50

    const exit = await read(h, main.exitKey, 'AB12CDE', { confidence: 95 });
    expect(exit.body).toMatchObject({ action: 'hold', decision: 'exit_pay', feeCents: 750, dueCents: 750 });
    expect(h.barriers).toHaveLength(1); // only the entry opened

    const pay = await api(h, 'POST', `/api/sessions/${entry.body.sessionId}/pay`, { method: 'card' });
    expect(pay.status).toBe(200);
    expect(pay.body).toMatchObject({ amountCents: 750, released: true });
    expect(pay.body.session.status).toBe('closed');
    expect(h.barriers.at(-1)).toMatchObject({ gateId: main.id, action: 'open', reason: 'paid' });

    const ov = await api(h, 'GET', '/api/overview');
    expect(ov.body.inside).toHaveLength(0);
    expect(ov.body.today.takings).toBe(750);
  });

  it('lets a guest out free within the grace period', async () => {
    const entry = await read(h, main.entryKey, 'AB12 CDE');
    await backdate(h, entry.body.sessionId, 8);
    const exit = await read(h, main.exitKey, 'AB12 CDE');
    expect(exit.body).toMatchObject({ action: 'open', decision: 'exit_open', feeCents: 0 });
  });

  it('lets a car enter at one gate and leave by another', async () => {
    const entry = await read(h, main.entryKey, 'YH21 BZU');
    await backdate(h, entry.body.sessionId, 30);
    const exit = await read(h, side.exitKey, 'YH21 BZU');
    expect(exit.body.decision).toBe('exit_pay');
    await api(h, 'POST', `/api/sessions/${entry.body.sessionId}/pay`, { method: 'cash' });
    expect(h.barriers.at(-1)?.gateId).toBe(side.id);
    const s = await api(h, 'GET', `/api/sessions/${entry.body.sessionId}`);
    expect(s.body).toMatchObject({ entryGate: 'Main Gate', exitGate: 'Side Gate', status: 'closed', paidCents: 250 });
  });

  it('opens straight away for a guest who prepaid at a pay station', async () => {
    const entry = await read(h, main.entryKey, 'MA16 TGF');
    await backdate(h, entry.body.sessionId, 90);
    const pay = await api(h, 'POST', `/api/sessions/${entry.body.sessionId}/pay`, { method: 'card' });
    expect(pay.body).toMatchObject({ amountCents: 500, released: false });
    const exit = await read(h, main.exitKey, 'MA16 TGF');
    expect(exit.body).toMatchObject({ action: 'open', decision: 'exit_open', feeCents: 500 });
  });

  it('charges the difference when a prepaid guest stays past the exit window', async () => {
    const entry = await read(h, main.entryKey, 'MA16 TGF');
    await backdate(h, entry.body.sessionId, 50);
    await api(h, 'POST', `/api/sessions/${entry.body.sessionId}/pay`, { method: 'card' }); // pays 250
    await h.db.query(`UPDATE parking_sessions SET paid_at = now() - interval '30 minutes', entry_at = entry_at - interval '30 minutes' WHERE id = $1`, [entry.body.sessionId]);
    const exit = await read(h, main.exitKey, 'MA16 TGF');
    expect(exit.body).toMatchObject({ decision: 'exit_pay', feeCents: 500, dueCents: 250 });
  });

  it('matches a plate misread with a look-alike character', async () => {
    const entry = await read(h, main.entryKey, 'AB12 CDE');
    await backdate(h, entry.body.sessionId, 5);
    const exit = await read(h, main.exitKey, 'A812 CDE');
    expect(exit.body).toMatchObject({ decision: 'exit_open', sessionId: entry.body.sessionId });
  });
});

describe('staff parking', () => {
  it('lets staff park free all day', async () => {
    const entry = await read(h, main.entryKey, 'kx70rta');
    expect(entry.body.message).toContain('J. Okafor');
    await backdate(h, entry.body.sessionId, 600);
    const exit = await read(h, main.exitKey, 'KX70 RTA');
    expect(exit.body).toMatchObject({ action: 'open', decision: 'exit_open', feeCents: 0 });
  });

  it('keeps guests out of a staff-only gate', async () => {
    const r = await read(h, staffGate.entryKey, 'AB12 CDE');
    expect(r.body).toMatchObject({ action: 'hold', decision: 'entry_denied_staff_only' });
    const s = await read(h, staffGate.entryKey, 'KX70 RTA');
    expect(s.body).toMatchObject({ action: 'open', decision: 'entry_open' });
  });

  it('ignores an expired staff permit', async () => {
    await api(h, 'POST', '/api/staff', { plate: 'OLD1 PRM', ownerName: 'Former staff', validUntil: '2020-01-01' });
    const r = await read(h, staffGate.entryKey, 'OLD1 PRM');
    expect(r.body.decision).toBe('entry_denied_staff_only');
  });
});

describe('flagged reads', () => {
  it('sends a low-confidence entry read to an operator, who admits the corrected plate', async () => {
    const r = await read(h, main.entryKey, 'AB1Z CDE', { confidence: 42 });
    expect(r.body).toMatchObject({ action: 'hold', decision: 'entry_review' });
    const ov = await api(h, 'GET', '/api/overview');
    expect(ov.body.pending).toHaveLength(1);
    const res = await api(h, 'POST', `/api/reads/${r.body.readId}/resolve`, { resolution: 'admit', plate: 'AB12 CDE' });
    expect(res.body).toMatchObject({ action: 'open' });
    expect(h.barriers.at(-1)?.gateId).toBe(main.id);
    const ov2 = await api(h, 'GET', '/api/overview');
    expect(ov2.body.pending).toHaveLength(0);
    expect(ov2.body.inside[0].plate).toBe('AB12 CDE');
  });

  it('holds an exit with no matching entry until an operator releases it', async () => {
    const r = await read(h, main.exitKey, 'ZZ99 ZZZ');
    expect(r.body).toMatchObject({ action: 'hold', decision: 'exit_no_entry' });
    const res = await api(h, 'POST', `/api/reads/${r.body.readId}/resolve`, { resolution: 'release' });
    expect(res.body.action).toBe('open');
    expect(h.barriers.at(-1)?.gateId).toBe(main.id);
    const again = await api(h, 'POST', `/api/reads/${r.body.readId}/resolve`, { resolution: 'release' });
    expect(again.status).toBe(409);
  });

  it('releasing a flagged exit for a car that is inside still charges the guest', async () => {
    const entry = await read(h, main.entryKey, 'AB12 CDE');
    await backdate(h, entry.body.sessionId, 70);
    const r = await read(h, main.exitKey, 'AB?? CDE', { confidence: 30 });
    expect(r.body.decision).toBe('exit_review');
    const res = await api(h, 'POST', `/api/reads/${r.body.readId}/resolve`, { resolution: 'release', plate: 'AB12 CDE' });
    expect(res.body).toMatchObject({ action: 'hold', dueCents: 500 });
  });

  it('flags a car that enters while already recorded inside', async () => {
    await read(h, main.entryKey, 'AB12 CDE');
    const again = await read(h, side.entryKey, 'AB12 CDE');
    expect(again.body).toMatchObject({ action: 'open', decision: 'already_inside' });
  });
});

describe('repeat reads', () => {
  it('ignores repeat reads at the same camera within the window', async () => {
    const s = (await api(h, 'GET', '/api/settings')).body;
    await api(h, 'PUT', '/api/settings', { ...s, dedupeSeconds: 30 });
    const a = await read(h, main.entryKey, 'AB12 CDE');
    const b = await read(h, main.entryKey, 'AB12 CDE');
    expect(b.body).toMatchObject({ decision: 'duplicate', action: 'open', sessionId: a.body.sessionId });
    expect(h.barriers).toHaveLength(1);
    await api(h, 'PUT', '/api/settings', { ...s, dedupeSeconds: 0 });
  });
});

describe('operator actions', () => {
  it('only lets an admin waive a fee', async () => {
    await api(h, 'POST', '/api/users', { username: 'op1', password: 'operator-pass-1', role: 'operator' });
    const login = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'op1', password: 'operator-pass-1' } });
    const cookie = String(login.headers['set-cookie']).split(';')[0];
    const entry = await read(h, main.entryKey, 'AB12 CDE');
    const res = await h.app.inject({ method: 'POST', url: `/api/sessions/${entry.body.sessionId}/pay`, headers: { cookie }, payload: { method: 'waived' } });
    expect(res.statusCode).toBe(403);
    const gates = await h.app.inject({ method: 'POST', url: '/api/gates', headers: { cookie }, payload: { name: 'Nope' } });
    expect(gates.statusCode).toBe(403);
  });

  it('records a manual barrier open in the audit log', async () => {
    await api(h, 'POST', `/api/gates/${main.id}/open`, { reason: 'Ambulance' });
    expect(h.barriers.at(-1)).toMatchObject({ gateId: main.id });
    const audit = await api(h, 'GET', '/api/audit');
    expect(audit.body[0]).toMatchObject({ action: 'barrier_open', gate: 'Main Gate' });
  });

  it('exports sessions as CSV', async () => {
    await read(h, main.entryKey, 'AB12 CDE');
    const res = await h.app.inject({ method: 'GET', url: '/api/sessions.csv', headers: { cookie: h.cookie } });
    expect(res.body.split('\n')[0]).toContain('plate,type');
    expect(res.body).toContain('AB12 CDE');
  });

  it('imports staff plates from CSV', async () => {
    const res = await api(h, 'POST', '/api/staff/import', { csv: 'plate,name,dept\nLB19 MWD,S. Patel,Facilities\nX,,\n' });
    expect(res.body).toMatchObject({ added: 1, updated: 0 });
    expect(res.body.errors).toHaveLength(1);
  });
});
