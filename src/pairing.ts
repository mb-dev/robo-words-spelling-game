/** Optional pairing of the iPad app with the family's own game server (app build only). Off until a grown-up types a code.
 *  Unpaired, nothing here touches the network. Paired, only children's profiles travel: the event log stays switched off.
 *  The iPad's copy is always complete, so the game never waits for the computer. */
import { MAX_PROFILES, newProfile, newProfileId, rungState, type LogEntry, type Profile } from './engine.js';
import { nativeCopy, type Mirror } from './store.js';

/** A profile as both sides last had it: the server's version and a fingerprint of ours. */
interface Synced { rev: string; mine: string }
export interface Pairing {
  url: string; token: string; synced: Record<string, Synced>;
  /** Deleted on this iPad, still to be deleted on the computer. */
  gone: string[];
  /** Last time everything was up to date. */
  last?: number;
  /** The computer no longer accepts this iPad. */
  refused?: boolean;
}
export interface Remote { profiles: { rev: string; profile: Profile }[]; deleted: string[] }
export type PairProblem = 'address' | 'code' | 'unreachable' | 'server';
export type SyncState = 'off' | 'ok' | 'later' | 'unreachable' | 'refused' | 'full';

/** What a grown-up typed, as an https origin. iPadOS refuses plain http, so that is caught here. */
export function cleanAddress(typed: string): string | undefined {
  const t = typed.trim();
  try { const u = new URL(t.includes('://') ? t : `https://${t}`); return u.protocol === 'https:' && u.hostname ? u.origin : undefined; } catch { return undefined; }
}
const EMPTY_RUNG = JSON.stringify(rungState(newProfile('', ''), ''));
/** Short fingerprint, to notice a changed profile (cyrb53; not for security).
 *  Only looking at a level adds an empty record for it (`rungState`), so those do not count as a change. */
export function fingerprint(p: Profile): string {
  const s = JSON.stringify({ ...p, rungs: Object.fromEntries(Object.entries(p.rungs).filter(([, st]) => JSON.stringify(st) !== EMPTY_RUNG)) });
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const sameName = (a: Profile, b: Profile) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
const last = (p: Profile) => p.log.at(-1)?.t ?? 0;
/** The same child played in both places: carry on from the later one, and lose no word, star or present from the other. */
export function mergeProfiles(a: Profile, b: Profile): Profile {
  const [on, other] = last(a) >= last(b) ? [a, b] : [b, a];
  const words = { ...other.words };
  for (const [w, st] of Object.entries(on.words)) { const o = words[w]; words[w] = o && o.seen > st.seen ? o : st; }
  const log = new Map<string, LogEntry>();
  for (const l of [...other.log, ...on.log]) log.set(`${l.t} ${l.word}`, l);
  const colors = [...new Set([...(on.colors ?? []), ...(other.colors ?? [])])];
  const later = (x?: string, y?: string) => ((x ?? '') > (y ?? '') ? x : y);
  const missionDay = later(on.missionDay, other.missionDay), giftDay = later(on.giftDay, other.giftDay), gifts = Math.max(on.gifts ?? 0, other.gifts ?? 0);
  // A child who has done the warm-up in only one place keeps that level.
  const level = on.placed || !other.placed ? on : other;
  return structuredClone({ ...on, placed: level.placed, rung: level.rung, keyboard: level.keyboard, rungs: level.rungs, finished: level.finished,
    stars: Math.max(on.stars, other.stars), missions: Math.max(on.missions, other.missions), words, log: [...log.values()].sort((x, y) => x.t - y.t).slice(-400),
    ...(colors.length ? { colors } : {}), ...(missionDay ? { missionDay } : {}), ...(giftDay ? { giftDay } : {}), ...(gifts ? { gifts } : {}) });
}
/** Stars and missions only grow, so fewer means an old copy was saved over newer play, unless a grown-up erased the progress. */
const older = (p: Profile, than: Profile) => (p.stars < than.stars || p.missions < than.missions) && p.log.length > 0;

export interface Plan { profiles: Profile[]; synced: Record<string, Synced>; push: { profile: Profile; base: string | null }[]; renamed: Record<string, string>; full: boolean }
/** Compare this iPad with the computer. Pure: returns the iPad's new list and what to send. */
export function planSync(state: Pick<Pairing, 'synced' | 'gone'>, mine: Profile[], remote: Remote): Plan {
  const theirs = new Map(remote.profiles.filter(r => !state.gone.includes(r.profile.id)).map(r => [r.profile.id, r]));
  const profiles: Profile[] = [], synced: Record<string, Synced> = {}, push: Plan['push'] = [], renamed: Record<string, string> = {};
  const claimed = new Set(mine.filter(p => state.synced[p.id]).map(p => p.id));
  const send = (profile: Profile, base: string | null) => push.push({ profile, base });
  /** Join two copies. If the result is not what the computer has, it is sent. */
  const join = (a: Profile, r: Remote['profiles'][number]) => {
    const p = mergeProfiles(a, r.profile), theirsNow = fingerprint(r.profile);
    profiles.push(p); synced[p.id] = { rev: r.rev, mine: theirsNow };
    if (fingerprint(p) !== theirsNow) send(p, r.rev);
  };
  for (const p of mine) {
    const was = state.synced[p.id], now = fingerprint(p);
    if (!was) { // never sent: the same name on the computer is the same child
      const r = [...theirs.values()].find(x => !claimed.has(x.profile.id) && sameName(x.profile, p));
      let own = p;
      if (r) { own = { ...p, id: r.profile.id }; claimed.add(own.id); join(own, r); }
      else {
        if (theirs.has(p.id) || claimed.has(p.id)) own = { ...p, id: newProfileId(p.name, [...theirs.keys(), ...claimed, ...mine.map(x => x.id)]) };
        claimed.add(own.id); profiles.push(own); send(own, null);
      }
      if (own.id !== p.id) renamed[p.id] = own.id;
      continue;
    }
    const r = theirs.get(p.id), changed = was.mine !== now;
    if (!r) {
      if (remote.deleted.includes(p.id) && !changed) continue; // deleted on the computer
      profiles.push(p); send(p, null); // played here since, or the computer started afresh
    } else if (r.rev === was.rev) { profiles.push(p); synced[p.id] = was; if (changed) send(p, r.rev); }
    else if (changed || older(r.profile, p)) join(p, r);
    else { profiles.push(r.profile); synced[p.id] = { rev: r.rev, mine: fingerprint(r.profile) }; }
  }
  let full = false;
  for (const [id, r] of theirs) if (!claimed.has(id)) {
    if (profiles.length >= MAX_PROFILES) { full = true; continue; }
    profiles.push(r.profile); synced[id] = { rev: r.rev, mine: fingerprint(r.profile) };
  }
  return { profiles, synced, push, renamed, full };
}

// ---------- Talking to the computer ----------
let state: Pairing | undefined, keep: Mirror | undefined;
export const pairing = () => state;
const save = () => { try { keep?.set(state ? JSON.stringify(state) : '').catch(() => {}); } catch { /* never block on storage */ } };
/** Read the pairing kept on this iPad. No network. Tests pass their own storage. */
export async function loadPairing(storage: Mirror | undefined = nativeCopy('robo2.pairing')): Promise<Pairing | undefined> {
  keep = storage; state = undefined;
  try { const v = JSON.parse((await keep?.get()) || 'null') as Pairing | null; if (v?.url && v.token) state = { ...v, synced: v.synced ?? {}, gone: v.gone ?? [] }; } catch { /* unreadable: not paired */ }
  return state;
}
const call = (p: { url: string; token?: string }, method: string, path: string, body?: object) => fetch(`${p.url}/api/ipad/${path}`, { method, signal: AbortSignal.timeout(8000), cache: 'no-store', credentials: 'omit',
  headers: { ...(p.token ? { Authorization: `Bearer ${p.token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });

/** Swap the code for this iPad's own token. Returns what went wrong, or undefined when paired. */
export async function pair(address: string, code: string): Promise<PairProblem | undefined> {
  const url = cleanAddress(address);
  if (!url) return 'address';
  let res: Response;
  try { res = await call({ url }, 'POST', 'pair', { code, device: 'iPad' }); } catch { return 'unreachable'; }
  if (res.status === 403) return 'code';
  const token = res.ok ? ((await res.json().catch(() => ({}))) as { token?: unknown }).token : undefined;
  if (typeof token !== 'string') return 'server';
  state = { url, token, synced: {}, gone: [] }; save();
  return undefined;
}
/** Forget the computer at once; tell it if it can be reached. Both sides keep their copy. */
export function unpair() {
  const old = state;
  state = undefined; save();
  if (old && !old.refused) void call(old, 'DELETE', 'pair').catch(() => {});
}
/** A child deleted here is deleted on the computer too, at the next sync. */
export function forget(id: string) {
  if (!state?.synced[id]) return;
  delete state.synced[id]; state.gone.push(id); save();
}

export interface Local { read(): Profile[]; /** False while a child is playing: nothing is swapped under them. */ idle(): boolean; apply(profiles: Profile[], renamed: Record<string, string>): void }
let running: Promise<SyncState> | undefined, again = false;
/** Bring both sides up to date. One at a time; a call during a run adds one more run after it. */
export function sync(local: Local): Promise<SyncState> {
  if (!state) return Promise.resolve('off');
  if (running) { again = true; return running; }
  running = (async () => {
    let out: SyncState;
    do { again = false; out = await once(local); } while (again && out === 'ok');
    return out;
  })().finally(() => { running = undefined; });
  return running;
}
async function once(local: Local): Promise<SyncState> {
  const p = state;
  if (!p) return 'off';
  if (p.refused) return 'refused';
  const gone401 = () => { p.refused = true; if (state === p) save(); return 'refused' as const; };
  try {
    for (const id of [...p.gone]) {
      const res = await call(p, 'DELETE', `profiles/${id}`);
      if (res.status === 401) return gone401();
      if (!res.ok) return 'unreachable';
      if (state !== p) return 'off';
      p.gone = p.gone.filter(x => x !== id); save();
    }
    const res = await call(p, 'GET', 'profiles');
    if (res.status === 401) return gone401();
    if (!res.ok) return 'unreachable';
    const remote = await res.json() as Remote;
    if (state !== p) return 'off'; // unpaired while waiting
    if (!local.idle()) return 'later';
    const plan = planSync(p, local.read(), remote);
    p.synced = plan.synced; save(); local.apply(plan.profiles, plan.renamed);
    let missed = false;
    for (const { profile, base } of plan.push) {
      const mine = fingerprint(profile), sent = await call(p, 'PUT', `profiles/${profile.id}`, { base, profile });
      if (sent.status === 401) return gone401();
      if (state !== p) return 'off';
      if (!sent.ok) { missed = true; continue; } // changed there meanwhile: the next sync joins them
      const { rev } = await sent.json() as { rev: string };
      if (!p.gone.includes(profile.id)) { p.synced[profile.id] = { rev, mine }; save(); }
    }
    if (missed) return 'later';
    p.last = Date.now(); save();
    return plan.full ? 'full' : 'ok';
  } catch { return 'unreachable'; }
}
