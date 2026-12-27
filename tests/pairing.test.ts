import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MAX_PROFILES, newProfile, rungState, type Profile } from '../src/engine.js';
import { cleanAddress, fingerprint, forget, loadPairing, mergeProfiles, pair, pairing, planSync, sync, unpair, type Local } from '../src/pairing.js';
import type { Mirror } from '../src/store.js';
// @ts-expect-error plain JavaScript shared with the server
import { openPairing, serveAddress } from '../pairing.mjs';

const root = join(import.meta.dirname, '..');
const played = (id: string, name: string, words: [string, number][], more: Partial<Profile> = {}): Profile => ({ ...newProfile(id, name), placed: true, stars: words.length * 3, missions: 1,
  words: Object.fromEntries(words.map(([w, t]) => [w, { seen: 1, clean: 1, miss: 0, last: t, lastClean: true }])),
  log: words.map(([word, t]) => ({ t, word, rung: 'r', stars: 3, kind: 'practice' as const })), ...more });
const held = (...ps: Profile[]) => ({ profiles: ps.map(p => ({ rev: `r-${fingerprint(p)}`, profile: p })), deleted: [] as string[] });
const both = (...ps: Profile[]) => Object.fromEntries(ps.map(p => [p.id, { rev: `r-${fingerprint(p)}`, mine: fingerprint(p) }]));

// ---------- Rules ----------
test('address: https only, scheme optional, path dropped', () => {
  assert.equal(cleanAddress(' mac.example.ts.net:8443/ '), 'https://mac.example.ts.net:8443');
  assert.equal(cleanAddress('https://mac.example.ts.net/api/ipad'), 'https://mac.example.ts.net');
  assert.equal(cleanAddress('http://mac.example.ts.net'), undefined);
  assert.equal(cleanAddress(''), undefined);
});
test('merge keeps every word, star and present from both copies and carries on from the later one', () => {
  const a = played('sam', 'Sam', [['cat', 1], ['dog', 5]], { rung: 4, colors: ['red'], giftDay: '2026-01-02' }), b = played('sam', 'Sam', [['cat', 1], ['sun', 3], ['hat', 4]], { rung: 2, colors: ['green'], gifts: 2 });
  const m = mergeProfiles(a, b);
  assert.deepEqual(Object.keys(m.words).sort(), ['cat', 'dog', 'hat', 'sun']);
  assert.deepEqual(m.log.map(l => l.word), ['cat', 'sun', 'hat', 'dog']);
  assert.deepEqual([m.rung, m.stars, m.gifts, m.giftDay], [4, 9, 2, '2026-01-02']);
  assert.deepEqual([...m.colors!].sort(), ['green', 'red']);
  assert.equal(fingerprint(mergeProfiles(m, b)), fingerprint(m)); // merging again changes nothing
  const fresh = newProfile('sam', 'Sam');
  assert.equal(mergeProfiles(fresh, b).rung, 2); // no warm-up here yet: keep the level found there
});
test('first sync: same name joins, a clashing id gets a new one, the rest are exchanged', () => {
  const mine = [played('sam', 'Sam', [['cat', 9]]), played('kit', 'Max', [['dog', 2]])];
  const remote = held(played('sam-2ab', 'sam ', [['sun', 3]]), played('kit', 'Kit', [['hat', 4]]));
  const plan = planSync({ synced: {}, gone: [] }, mine, remote);
  assert.deepEqual(plan.profiles.map(p => p.name).sort(), ['Kit', 'Max', 'Sam']);
  assert.equal(plan.renamed.sam, 'sam-2ab');
  assert.match(plan.renamed.kit, /^max/);
  assert.deepEqual(plan.push.map(p => [p.profile.name, p.base]), [['Sam', remote.profiles[0].rev], ['Max', null]]);
  assert.deepEqual(Object.keys(plan.profiles[0].words).sort(), ['cat', 'sun']);
});
test('later syncs: send what changed here, take what changed there, join when both did', () => {
  const was = played('sam', 'Sam', [['cat', 1]]), here = played('sam', 'Sam', [['cat', 1], ['dog', 2]]), there = played('sam', 'Sam', [['cat', 1], ['sun', 3]]);
  const state = { synced: both(was), gone: [] };
  assert.deepEqual(planSync(state, [was], held(was)).push, []);
  assert.deepEqual(planSync(state, [here], held(was)).push, [{ profile: here, base: state.synced.sam.rev }]);
  const take = planSync(state, [was], held(there));
  assert.deepEqual([take.profiles, take.push], [[there], []]);
  const join = planSync(state, [here], held(there));
  assert.deepEqual(join.profiles[0].log.map(l => l.word), ['cat', 'dog', 'sun']);
  assert.equal(join.push[0].base, held(there).profiles[0].rev);
});
test('only looking at a child here is not a change: a rename on the computer still arrives', () => {
  const was = newProfile('alex', 'Alex'), seen = structuredClone(was), renamed = { ...was, name: 'Alexa' };
  rungState(seen, 'first'); // what showing the grown-ups page does
  const plan = planSync({ synced: both(was), gone: [] }, [seen], held(renamed));
  assert.deepEqual([plan.profiles[0].name, plan.push], ['Alexa', []]);
});
test('an old browser copy does not undo play, but an erase on the computer counts', () => {
  const now = played('sam', 'Sam', [['cat', 1], ['dog', 2]]), stale = played('sam', 'Sam', [['cat', 1]]), erased = newProfile('sam', 'Sam');
  const state = { synced: both(now), gone: [] };
  assert.deepEqual(planSync(state, [now], held(stale)).profiles[0].stars, 6);
  assert.equal(planSync(state, [now], held(stale)).push.length, 1);
  assert.deepEqual(planSync(state, [now], held(erased)).profiles, [erased]);
});
test('deleting: known deletes are followed, an empty computer never empties the iPad', () => {
  const p = played('sam', 'Sam', [['cat', 1]]), state = { synced: both(p), gone: [] };
  assert.deepEqual(planSync(state, [p], { profiles: [], deleted: ['sam'] }).profiles, []);
  const afresh = planSync(state, [p], { profiles: [], deleted: [] });
  assert.deepEqual([afresh.profiles, afresh.push], [[p], [{ profile: p, base: null }]]);
  const more = played('sam', 'Sam', [['cat', 1], ['dog', 2]]);
  assert.equal(planSync(state, [more], { profiles: [], deleted: ['sam'] }).push.length, 1); // played since: kept
  assert.deepEqual(planSync({ synced: {}, gone: ['sam'] }, [], held(p)).profiles, []); // deleted here while the answer was on its way
});
test('the iPad takes at most as many children as it can list, and never drops its own', () => {
  const mine = [played('own', 'Own', [['cat', 1]])], many = Array.from({ length: MAX_PROFILES }, (_, i) => newProfile(`c${i}`, `C${i}`));
  const plan = planSync({ synced: {}, gone: [] }, mine, held(...many));
  assert.equal(plan.profiles.length, MAX_PROFILES); assert.equal(plan.profiles[0].id, 'own'); assert.equal(plan.full, true);
});
test('the address is read from Tailscale only when it serves this port', () => {
  const web = (path: string, to: string) => ({ Web: { 'mac.example.ts.net:8443': { Handlers: { [path]: { Proxy: to } } } } });
  assert.equal(serveAddress(web('/api/ipad', 'http://127.0.0.1:8000/api/ipad'), 8000), 'https://mac.example.ts.net:8443');
  assert.equal(serveAddress({ Web: { 'mac.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8000' } } } } }, 8000), 'https://mac.example.ts.net');
  assert.equal(serveAddress(web('/', 'http://127.0.0.1:9000'), 8000), undefined);
  assert.equal(serveAddress(web('/other', 'http://127.0.0.1:8000/other'), 8000), undefined);
  assert.equal(serveAddress({ Services: { 'svc:game': { Web: { 'game.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8000' } } } } } } }, 8000), 'https://game.example.ts.net');
  assert.equal(serveAddress({}, 8000), undefined);
});
test('codes: work once, run out after ten minutes, and are stored only as hashes', () => {
  const db = new DatabaseSync(':memory:'), p = openPairing(db), t = 1_000_000;
  const code = p.makeCode(t) as string;
  assert.match(code, /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM pair_codes').all()).includes(code.replace('-', '')));
  const token = p.redeem(code.toLowerCase().replace('-', ' '), 'iPad', t + 599_000) as string;
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(p.devices()).includes(token));
  assert.equal(p.redeem(code, 'iPad', t), undefined);
  assert.equal(p.redeem(p.makeCode(t), 'iPad', t + 600_001), undefined);
  assert.equal(p.device(token).name, 'iPad'); assert.equal(p.device('x'), undefined);
});

// ---------- With a real server ----------
let proc: ChildProcess, base = '', dir = '', db = '';
const freePort = () => new Promise<number>(res => { const s = createServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'robo-pair-')); db = join(dir, 'test.sqlite3');
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [join(root, 'server.mjs'), '--port', String(port), '--db', db], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((ok, no) => { proc.stdout!.on('data', d => { if (String(d).includes('Robo Words on')) ok(); }); proc.on('exit', () => no(new Error('server exited'))); });
});
after(() => { proc?.kill(); rmSync(dir, { recursive: true, force: true }); });
const tool = (...a: string[]) => execFileSync(process.execPath, [join(root, 'tools/pair.mjs'), ...a, '--db', db, '--port', '1'], { encoding: 'utf8' });
const newCode = () => /Code +(\S+)/.exec(tool())![1];
const web = async () => ((await (await fetch(`${base}/api/profiles`)).json()) as { profiles: Profile[] }).profiles;
const webPut = (p: Profile) => fetch(`${base}/api/profiles/${p.id}`, { method: 'PUT', body: JSON.stringify(p) });

/** An iPad: its storage, its children and the requests it made. The app only accepts https, so requests to the example address go to the test server. */
const realFetch = globalThis.fetch;
function ipad(children: Profile[]) {
  const box: { kept: string | null; children: Profile[]; calls: string[]; up: boolean; idle: boolean } = { kept: null, children, calls: [], up: true, idle: true };
  const storage: Mirror = { get: async () => box.kept, set: async s => { box.kept = s; } };
  globalThis.fetch = (async (u: string | URL, init?: RequestInit) => {
    const s = String(u);
    if (!s.startsWith('https://mac.example.ts.net')) return realFetch(u, init);
    box.calls.push(`${init?.method} ${new URL(s).pathname}`);
    if (!box.up) throw new TypeError('Load failed');
    return realFetch(s.replace('https://mac.example.ts.net', base), init);
  }) as typeof fetch;
  const local: Local = { read: () => box.children, idle: () => box.idle, apply: ps => { box.children = ps; } };
  return { box, storage, sync: () => sync(local) };
}

test('unpaired: opening, syncing and deleting make no request and store nothing', async () => {
  const { box, storage, sync: go } = ipad([newProfile('sam', 'Sam')]);
  try {
    assert.equal(await loadPairing(storage), undefined);
    assert.equal(await go(), 'off'); forget('sam'); unpair();
    assert.deepEqual(box.calls, []); assert.ok(!box.kept);
  } finally { globalThis.fetch = realFetch; }
});

test('pair, play on both sides, lose the computer, catch up, delete, unpair', async () => {
  const { box, storage, sync: go } = ipad([played('sam', 'Sam', [['cat', 1]])]);
  try {
    await loadPairing(storage);
    await webPut(played('alex', 'Alex', [['sun', 2]]));
    assert.equal(await pair('http://mac.example.ts.net', 'x'), 'address');
    assert.equal(await pair('mac.example.ts.net', 'AAAA-AAAA'), 'code');
    assert.equal(pairing(), undefined);
    assert.equal(await pair('mac.example.ts.net', newCode()), undefined);
    assert.equal(await go(), 'ok');
    assert.deepEqual(box.children.map(p => p.name), ['Sam', 'Alex']);
    assert.deepEqual((await web()).map(p => p.id).sort(), ['alex', 'sam']);
    assert.match(tool('list'), /iPad +paired/);

    // the computer is off: the iPad keeps playing, also after a restart, and nothing is lost
    box.up = false;
    box.children = [played('sam', 'Sam', [['cat', 1], ['dog', 5]]), box.children[1]];
    assert.equal(await go(), 'unreachable');
    await webPut(played('sam', 'Sam', [['cat', 1], ['hat', 4]])); // and played in the browser meanwhile
    await loadPairing(storage); box.up = true;
    assert.equal(await go(), 'ok');
    assert.deepEqual((await web()).find(p => p.id === 'sam')!.log.map(l => l.word), ['cat', 'hat', 'dog']);
    assert.equal(fingerprint(box.children[0]), fingerprint((await web()).find(p => p.id === 'sam')!));

    // in the middle of a game nothing is swapped
    box.idle = false; const before = box.children;
    await webPut(played('sam', 'Sam', [['cat', 1], ['hat', 4], ['dog', 5], ['pig', 6]]));
    assert.equal(await go(), 'later'); assert.equal(box.children, before);
    box.idle = true; assert.equal(await go(), 'ok'); assert.equal(box.children[0].stars, 12);

    // deleted here while the computer is off, then there; and deleted there, then here
    box.up = false; box.children = box.children.filter(p => p.id !== 'sam'); forget('sam');
    assert.equal(await go(), 'unreachable'); box.up = true; assert.equal(await go(), 'ok');
    assert.deepEqual((await web()).map(p => p.id), ['alex']);
    await fetch(`${base}/api/profiles/alex`, { method: 'DELETE' });
    assert.equal(await go(), 'ok'); assert.deepEqual(box.children, []);

    box.children = [newProfile('sam', 'Sam')]; assert.equal(await go(), 'ok');
    unpair(); assert.equal(pairing(), undefined); assert.ok(!box.kept);
    await new Promise(r => setTimeout(r, 100));
    assert.match(tool('list'), /No iPads/); // the computer forgot the token too
    assert.equal(box.children.length, 1); assert.equal((await web()).length, 1); // both keep their copy
    const n = box.calls.length; assert.equal(await go(), 'off'); assert.equal(box.calls.length, n);
  } finally { globalThis.fetch = realFetch; }
});

test('an iPad removed on the computer stops asking', async () => {
  const { box, storage, sync: go } = ipad([]);
  try {
    await loadPairing(storage); await pair('mac.example.ts.net', newCode());
    tool('remove', /^\w+/.exec(tool('list'))![0]);
    assert.equal(await go(), 'refused');
    const n = box.calls.length; assert.equal(await go(), 'refused'); assert.equal(box.calls.length, n);
    unpair();
  } finally { globalThis.fetch = realFetch; }
});

test('server: no token no data, only the app may read answers, old versions do not overwrite, guessing ends the open codes', async () => {
  const call = (method: string, path: string, body?: object, token?: string) => fetch(`${base}/api/ipad/${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
  for (const [m, p] of [['GET', 'profiles'], ['PUT', 'profiles/sam'], ['DELETE', 'profiles/sam'], ['DELETE', 'pair']]) assert.equal((await call(m, p, m === 'PUT' ? {} : undefined, 'wrong')).status, 401);
  const pre = await call('OPTIONS', 'profiles');
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  const { token } = await (await call('POST', 'pair', { code: newCode(), device: 'iPad' })).json() as { token: string };
  const p = newProfile('kit', 'Kit');
  assert.equal((await call('PUT', 'profiles/kit', { base: null, profile: p }, token)).status, 200);
  assert.equal((await call('PUT', 'profiles/kit', { base: null, profile: p }, token)).status, 409);
  assert.equal((await call('PUT', 'profiles/kit', { base: 'old', profile: p }, token)).status, 409);
  assert.equal((await call('PUT', 'profiles/kit', { base: null, profile: { ...p, id: 'sam' } }, token)).status, 400);
  const code = newCode();
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', 'pair', { code: 'nope' })).status, 403);
  assert.equal((await call('POST', 'pair', { code })).status, 403);
  assert.ok(!readFileSync(db).includes(token));
});
