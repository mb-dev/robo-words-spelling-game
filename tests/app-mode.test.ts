import test from 'node:test';
import assert from 'node:assert/strict';
import { newProfile, type Profile } from '../src/engine.js';
import { checkGate, DIGIT_WORDS, gatePrompt, makeGate } from '../src/gate.js';
import { robotTypes } from '../src/robots/index.js';
import { deleteProfile, loadProfiles, type Mirror, saveProfile, setMirror } from '../src/store.js';
import { APP } from '../src/target.js';
import { pending, track } from '../src/telemetry.js';

const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
} });
const real = globalThis.fetch;
const noFetch = () => { const calls: string[] = []; globalThis.fetch = (async (u: string) => { calls.push(String(u)); throw new Error('network is off'); }) as typeof fetch; return calls; };
const tick = () => new Promise(r => setTimeout(r, 450));

test('the flag is false under tsx', () => assert.equal(APP, false));

test('app store: load, save and delete use the device copy and never fetch', async () => {
  const calls = noFetch();
  try {
    mem.clear();
    assert.deepEqual(await loadProfiles(true), { profiles: [], online: true });
    const a = newProfile('sam', 'Sam'), b = newProfile('alex', 'Alex');
    const statuses: boolean[] = [];
    saveProfile(a, [a, b], ok => statuses.push(ok), true);
    assert.deepEqual(statuses, [true]); // reported at once, nothing waits on a server
    const back = await loadProfiles(true);
    assert.deepEqual(back.profiles.map((p: Profile) => p.id), ['sam', 'alex']);
    assert.equal(back.online, true);
    await deleteProfile('sam', [b], ok => statuses.push(ok), true);
    assert.deepEqual((await loadProfiles(true)).profiles.map((p: Profile) => p.id), ['alex']);
    assert.deepEqual(statuses, [true, true]);
    await tick(); // no 400 ms save timer was left behind
    assert.deepEqual(calls, []);
  } finally { globalThis.fetch = real; }
});

test('app telemetry records and sends nothing', () => {
  const calls = noFetch();
  mem.clear();
  try {
    track('screen', { name: 'home' }, true);
    track('error', { message: 'x' }, true);
    assert.deepEqual(pending(), []);
    assert.deepEqual([...mem.keys()], []); // no backlog, no device id
    assert.deepEqual(calls, []);
  } finally { globalThis.fetch = real; }
});

test('app robot list has only "none"; the web list keeps the others', () => {
  assert.deepEqual(robotTypes(true).map(t => t.id), ['none']);
  assert.deepEqual(robotTypes(false).map(t => t.id), ['none', 'mtiny', 'fake-tiny']);
});

test('gate: challenge, prompt and answer checking', () => {
  assert.deepEqual(makeGate(() => 0), [0, 1, 2]);
  assert.deepEqual(makeGate(() => 0.9999), [9, 8, 7]);
  assert.equal(new Set(makeGate()).size, 3);
  assert.equal(DIGIT_WORDS.length, 10);
  assert.equal(gatePrompt([7, 2, 9]), 'Grown-ups only. Tap these numbers: seven, two, nine');
  assert.equal(checkGate([7, 2, 9], []), 'more');
  assert.equal(checkGate([7, 2, 9], [7, 2]), 'more');
  assert.equal(checkGate([7, 2, 9], [7, 2, 9]), 'done');
  assert.equal(checkGate([7, 2, 9], [7, 3]), 'wrong');
  assert.equal(checkGate([7, 2, 9], [1]), 'wrong');
});

test('app store: empty device copy is restored from the native mirror, and saves write it', async () => {
  const calls = noFetch();
  let held: string | null = null;
  const fake: Mirror = { get: async () => held, set: async j => { held = j; } };
  setMirror(fake);
  try {
    mem.clear();
    const a = newProfile('sam', 'Sam');
    saveProfile(a, [a], undefined, true);
    assert.deepEqual((JSON.parse(held!) as Profile[]).map(p => p.id), ['sam']); // save wrote the mirror
    mem.clear(); // iOS cleared the WebView storage
    const back = await loadProfiles(true);
    assert.deepEqual(back.profiles.map(p => p.id), ['sam']);
    assert.deepEqual(JSON.parse(mem.get('robo2.profiles')!).map((p: Profile) => p.id), ['sam']); // and the device copy is back
    mem.clear(); held = '{not json';
    assert.deepEqual((await loadProfiles(true)).profiles, []); // a broken mirror never blocks
    setMirror({ get: async () => { throw new Error('native is down'); }, set: async () => { throw new Error('native is down'); } });
    assert.deepEqual((await loadProfiles(true)).profiles, []);
    saveProfile(a, [a], undefined, true); // a failing mirror is swallowed
    await tick();
    assert.deepEqual(calls, []);
  } finally { setMirror(undefined); globalThis.fetch = real; }
});

test('sign-up pages: the first run wraps the three questions in a welcome and a ready page', async () => {
  const { signupSteps, signupCanGo } = await import('../src/signup.js');
  assert.deepEqual(signupSteps(true), ['welcome', 'name', 'start', 'help', 'ready']);
  assert.deepEqual(signupSteps(false), ['name', 'start', 'help']);
  assert.equal(signupCanGo('welcome', '', false), true);
  assert.equal(signupCanGo('name', '   ', false), false); // a name is needed before moving on
  assert.equal(signupCanGo('name', ' Sam ', false), true);
  assert.equal(signupCanGo('help', 'Sam', true), false); // no room for another child
});
