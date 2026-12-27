/** The pairing part of the grown-ups page (app build only), and the hook that keeps a paired iPad up to date. */
import { useEffect, useRef, useState } from 'react';
import type { Profile } from './engine.js';
import { forget, loadPairing, pair, pairing, sync, unpair, type PairProblem, type SyncState } from './pairing.js';
import { APP } from './target.js';

/** Syncs when the app opens, comes back, or a child is between games; never during one. Unpaired it does nothing. */
function useRealPairing(screen: string, profiles: Profile[] | null, apply: (profiles: Profile[], renamed: Record<string, string>) => void) {
  const now = useRef({ screen, profiles, apply });
  now.current = { screen, profiles, apply };
  const [ready, setReady] = useState(false);
  const [result, setResult] = useState<SyncState | 'busy'>('off');
  const run = async () => {
    if (!pairing()) return;
    setResult('busy');
    setResult(await sync({ read: () => now.current.profiles ?? [], idle: () => now.current.screen !== 'play', apply: (...a) => now.current.apply(...a) }));
  };
  const go = useRef(run);
  go.current = run;
  useEffect(() => { void loadPairing().then(() => setReady(true)); }, []);
  const loaded = profiles !== null;
  useEffect(() => { if (ready && loaded && screen !== 'play') void go.current(); }, [ready, loaded, screen]);
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible' && now.current.screen !== 'play') void go.current(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  return {
    on: Boolean(pairing()), result, sync: () => void go.current(),
    connect: async (address: string, code: string) => { const problem = await pair(address, code); if (!problem) await go.current(); return problem; },
    disconnect: () => { unpair(); setResult('off'); },
    forget: (id: string) => { forget(id); void go.current(); },
  };
}

type Paired = ReturnType<typeof useRealPairing>;
/** The web build has no pairing: APP never changes, so this is always the same hook. */
export const usePairing: typeof useRealPairing = APP ? useRealPairing : () => ({ on: false, result: 'off', sync() {}, connect: async () => undefined, disconnect() {}, forget() {} });

const PROBLEM: Record<PairProblem, string> = {
  address: 'That is not an address the iPad can use. It starts with https:// and is shown next to the code.',
  code: 'That code did not work. A code works once, for ten minutes. Make a new one on the computer.',
  unreachable: 'Can’t reach the computer. Check that it is awake, and that Tailscale is on, on both this iPad and the computer.',
  server: 'Something answered, but not the Robo Words server. Check the address, and that the game on the computer is up to date.',
};
const RESULT: Record<SyncState | 'busy', string> = {
  off: '', busy: 'Checking…', ok: 'Up to date.', later: 'Almost up to date. The rest follows by itself.',
  unreachable: 'Can’t reach the computer right now. Playing works as usual, and the iPad catches up by itself later.',
  refused: 'The computer no longer accepts this iPad. Unpair, then pair again with a new code.',
  full: 'Up to date, but the computer has more children than fit on this iPad.',
};
export function PairSection({ paired }: { paired: Paired }) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<PairProblem>();
  const can = Boolean(address.trim() && code.trim()) && !busy, p = pairing();
  const connect = async () => {
    if (!can) return;
    setBusy(true); setProblem(undefined);
    const bad = await paired.connect(address, code);
    setBusy(false); setProblem(bad);
    if (!bad) { setOpen(false); setCode(''); }
  };
  return (
    <section className="card gu-card">
      <h2>Pair with a computer</h2>
      {paired.on && p ? <>
        <p>Paired with <b>{new URL(p.url).host}</b>. Children’s names, levels, stars and words are kept the same on both.</p>
        <p className="note" aria-live="polite">{RESULT[paired.result]}{p.last ? ` Last up to date: ${new Date(p.last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : ''}</p>
        <div className="gu-row">
          <button className="btn soft" disabled={paired.result === 'busy'} onClick={paired.sync}>Check now</button>
          <button className="btn soft danger" onClick={paired.disconnect}>Unpair</button>
        </div>
        <p className="note">After unpairing, this iPad and the computer each keep their own copy. If the computer was off, also run <code>npm run pair -- list</code> and <code>npm run pair -- remove &lt;id&gt;</code> there.</p>
      </> : <>
        <p className="note">Optional. If you run the Robo Words server on your own computer, pairing keeps a copy of each child’s progress there, and lets them carry on in its browser version. Without it, the game works just the same.</p>
        {!open ? <div className="gu-row"><button className="btn soft" onClick={() => setOpen(true)}>Pair…</button></div> : <>
          <p>On the computer, run <code>npm run pair</code> in the game’s folder. Type the address and code it shows. Tailscale must be on, on both.</p>
          <div className="gu-row">
            <label>Address <input className="pair-address" value={address} placeholder="https://your-computer.example.ts.net" inputMode="url" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} onChange={e => setAddress(e.target.value)} /></label>
            <label>Code <input className="pair-code" value={code} maxLength={12} placeholder="ABCD-EFGH" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false}
              onChange={e => setCode(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void connect(); }} /></label>
            <button className="btn go" disabled={!can} onClick={() => void connect()}>{busy ? 'Pairing…' : 'Pair'}</button>
            <button className="btn soft" onClick={() => { setOpen(false); setProblem(undefined); }}>Cancel</button>
          </div>
          <p className="note">Children with the same name on both become one, with the progress of both.</p>
          {problem && <p className="offline" role="alert">{PROBLEM[problem]}</p>}
        </>}
      </>}
    </section>
  );
}
