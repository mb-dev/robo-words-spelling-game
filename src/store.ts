/** Progress lives on the laptop so both devices and the grown-ups page see the same thing; the browser keeps a copy. */
import type { Profile } from './engine.js';
import { APP } from './target.js';
import { track } from './telemetry.js';

const KEY = 'robo2.profiles';

function local(): Profile[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Profile[]; } catch { return []; }
}
/** Native copy of the profiles JSON (app build): iOS can clear WebView storage, native Preferences survive. */
export interface Mirror { get(): Promise<string | null | undefined>; set(json: string): Promise<void> }
// Dynamic import behind APP: the web build and tsx tests never load Capacitor.
const nativeMirror = (key: string): Mirror => {
  // Keep the module, not m.Preferences: a Capacitor plugin proxy answers `.then`, so a promise resolved with it never settles.
  const mod = () => import('@capacitor/preferences');
  return { get: async () => (await (await mod()).Preferences.get({ key })).value, set: async json => { await (await mod()).Preferences.set({ key, value: json }); } };
};
// __APP__ (not APP) so the bundler can drop the import from the web build
declare const __APP__: boolean | undefined;
export const nativeCopy = (key: string): Mirror | undefined => (typeof __APP__ !== 'undefined' && __APP__ ? nativeMirror(key) : undefined);
let mirror = nativeCopy(KEY);
/** Tests inject a fake mirror (or undefined to switch it off). */
export const setMirror = (m: Mirror | undefined) => { mirror = m; };
export function keepLocal(profiles: Profile[]) {
  const json = JSON.stringify(profiles);
  try { localStorage.setItem(KEY, json); } catch { /* private mode */ }
  try { mirror?.set(json).catch(() => {}); } catch { /* never block on storage */ }
}
/** Device copy first; if it is empty (storage was cleared) restore from the mirror. */
async function restore(): Promise<Profile[]> {
  const here = local();
  if (here.length || !mirror) return here;
  try {
    // A native call that never answers must not leave the game on the loading screen.
    const late = new Promise<null>(r => { (setTimeout(r, 2000, null) as { unref?: () => void }).unref?.(); });
    const back = JSON.parse((await Promise.race([mirror.get(), late])) ?? '[]') as Profile[];
    if (Array.isArray(back) && back.length) { keepLocal(back); return back; }
  } catch { /* no mirror: start empty */ }
  return here;
}
// App build: the device copy is complete (and mirrored to native storage), and nothing here touches the network; see pairing.ts.
export async function loadProfiles(app = APP): Promise<{ profiles: Profile[]; online: boolean }> {
  if (APP || app) return { profiles: await restore(), online: true };
  let saved: Profile[] = [], online = false;
  try {
    const res = await fetch('/api/profiles');
    if (res.ok) { saved = ((await res.json()) as { profiles: Profile[] }).profiles; online = true; }
  } catch { /* offline: use the browser copy */ }
  if (!online) saved = local();
  keepLocal(saved); // no profiles yet is normal on a first run: the app shows the create-a-profile page
  return { profiles: saved, online };
}
const pending: Record<string, { timer: ReturnType<typeof setTimeout>; send: (keepalive?: boolean) => void }> = {};
export function saveProfile(profile: Profile, all: Profile[], onStatus?: (ok: boolean) => void, app = APP) {
  keepLocal(all);
  if (APP || app) { onStatus?.(true); return; }
  clearTimeout(pending[profile.id]?.timer);
  const send = async (keepalive = false) => {
    delete pending[profile.id];
    try {
      const res = await fetch(`/api/profiles/${profile.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile), keepalive });
      if (!res.ok) track('save', { id: profile.id, status: res.status });
      onStatus?.(res.ok);
    } catch (e) { track('save', { id: profile.id, error: String((e as Error)?.message ?? e) }); onStatus?.(false); }
  };
  pending[profile.id] = { timer: setTimeout(send, 400), send };
}
/** Remove a child's profile for good, here and on the laptop. */
export async function deleteProfile(id: string, remaining: Profile[], onStatus?: (ok: boolean) => void, app = APP) {
  clearTimeout(pending[id]?.timer); delete pending[id];
  keepLocal(remaining);
  if (APP || app) { onStatus?.(true); return; }
  try {
    const res = await fetch(`/api/profiles/${id}`, { method: 'DELETE' });
    if (!res.ok) track('save', { id, status: res.status, deleted: true });
    onStatus?.(res.ok);
  } catch (e) { track('save', { id, error: String((e as Error)?.message ?? e), deleted: true }); onStatus?.(false); }
}
/** A reload or closing the tab must not drop a save that is still waiting. */
if (typeof addEventListener === 'function') addEventListener('pagehide', () => {
  for (const job of Object.values(pending)) { clearTimeout(job.timer); job.send(true); }
});

// ---------- Where this device was, so a reload carries on in the same place ----------
const WHERE = 'robo2.where', SNAP = 'robo2.snap', FRESH = 3 * 60 * 60 * 1000;
function readFresh<T>(key: string): T | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as (T & { time?: number }) | null;
    return v && Date.now() - (v.time ?? 0) < FRESH ? v : undefined;
  } catch { return undefined; }
}
function put(key: string, v: object | null) {
  try { if (v) localStorage.setItem(key, JSON.stringify({ ...v, time: Date.now() })); else localStorage.removeItem(key); } catch { /* private mode */ }
}
/** Which player and, when in a game, which kind of game. */
export interface Where { who: string; session?: unknown }
export const loadWhere = () => readFresh<Where>(WHERE);
export const saveWhere = (w: Where | null) => put(WHERE, w);
/** The game in progress: saved at the start of every word, cleared when the game ends. */
export const loadSnap = <T>() => readFresh<T>(SNAP);
export const saveSnap = (s: object | null) => put(SNAP, s);
