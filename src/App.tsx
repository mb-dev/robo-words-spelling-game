import { useEffect, useReducer, useRef, useState } from 'react';
import { audioAvailable, say, sfx, stop, unlock } from './audio.js';
import { LADDER, line } from './content/index.js';
import { ZONES } from './content/defs.js';
import { COLORS, JOKES, type Act } from './content/reactions.js';
import { applyPlacement, bossReady, GEAR, localDay, MAX_PROFILES, newProfile, newProfileId, practiceWords, rungState, type Profile } from './engine.js';
import { Play, type Session, type Snap } from './Play.js';
import { Robot } from './Robot.js';
import { deleteProfile, keepLocal, loadProfiles, loadSnap, loadWhere, saveProfile, saveSnap, saveWhere } from './store.js';
import { pageInfo, setContext, track } from './telemetry.js';
import { robot, robotSettings, robotType, ROBOT_TYPES, setRobotSettings, type RobotStatus } from './robots/index.js';
import { checkGate, gatePrompt, makeGate } from './gate.js';
import { signupCanGo, signupSteps } from './signup.js';
import { APP } from './target.js';
import { PairSection, usePairing } from './Pair.js';

type Screen = { name: 'who' } | { name: 'home' } | { name: 'play'; session: Session; key: number } | { name: 'grownups' };

export function App() {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const boot = useRef(loadWhere()); // where this device was before a reload
  const [who, setWho] = useState<string>(boot.current?.who ?? '');
  const [screen, setScreen] = useState<Screen>(() => {
    if (!APP && location.hash === '#grownups') return { name: 'grownups' }; // direct link for adults
    const w = boot.current;
    return w?.session ? { name: 'play', session: w.session as Session, key: 0 } : w?.who ? { name: 'home' } : { name: 'who' };
  });
  useEffect(() => {
    if (screen.name === 'grownups') return;
    const playing = screen.name === 'play';
    saveWhere(screen.name === 'who' || !who ? null : { who, session: playing ? screen.session : undefined });
    if (!playing) saveSnap(null);
  }, [who, screen]);
  useEffect(() => { setContext({ who: screen.name === 'who' ? undefined : who || undefined }); }, [who, screen.name]);
  useEffect(() => { track('screen', { name: screen.name }); }, [screen.name]);
  const [online, setOnline] = useState(true);
  const [teamNote, setTeamNote] = useState('');
  const [pair, setPair] = useState<string[] | null>(null); // together mode: the children picked so far
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  const playKey = useRef(0);
  useEffect(() => { void loadProfiles().then(r => { setProfiles(r.profiles); setOnline(r.online); track('app_load', { ...pageInfo(), online: r.online, resumed: Boolean(boot.current?.session) }); }); }, []);
  const paired = usePairing(screen.name, profiles, (list, renamed) => {
    keepLocal(list); setProfiles(list); setWho(w => renamed[w] ?? w);
  });
  if (!profiles) return <div className="loading">Waking up Robo…</div>;
  const profile = profiles.find(p => p.id === who);
  const save = (p: Profile) => { saveProfile(p, profiles, setOnline); redraw(); };
  const create = (p: Profile) => { const all = [...profiles, p]; setProfiles(all); saveProfile(p, all, setOnline); track('profile_create', { who: p.id }); };
  const remove = (p: Profile) => {
    const rest = profiles.filter(x => x.id !== p.id);
    setProfiles(rest); void deleteProfile(p.id, rest, setOnline); paired.forget(p.id); track('profile_delete', { who: p.id });
    if (who === p.id) setWho('');
  };
  const play = (session: Session) => setScreen({ name: 'play', session, key: ++playKey.current });

  if (screen.name === 'grownups') return <Grownups paired={paired} profiles={profiles} online={online} onSave={save} onCreate={create} onDelete={remove} onBack={() => setScreen({ name: 'who' })} />;
  if (profiles.length === 0) return <CreateProfile first existing={profiles} onCreate={p => { create(p); setWho(p.id); setScreen({ name: 'home' }); }} />;
  const together = screen.name === 'play' && screen.session.kind === 'together' ? screen.session : undefined;
  const partner = together && profiles.find(p => p.id === together.partner);
  if (screen.name === 'who' || !profile || (together && !partner)) return (
    <main className="who">
      <Robot mood="happy" size={210} onPoke={() => { track('robo_poke', { where: 'who' }); unlock(); sfx('boop'); void say([line('tickle')]); }} />
      <h1>{pair ? 'Who is playing together?' : 'Who is playing?'}</h1>
      <div className="who-buttons">{profiles.map((p, i) => (
        <button key={p.id} className="who-btn" data-n={i % 2} data-picked={pair?.includes(p.id)} aria-pressed={pair ? pair.includes(p.id) : undefined}
          onClick={() => {
            unlock(); sfx('good');
            if (pair) return setPair(pair.includes(p.id) ? pair.filter(x => x !== p.id) : [...pair, p.id].slice(-2));
            track('profile_pick', { who: p.id }); setWho(p.id); setScreen({ name: 'home' });
          }}>
          <span className="who-stars">⭐ {p.stars}</span>{p.name}
        </button>))}</div>
      {profiles.length >= 2 && (pair
        ? <div className="start-buttons">
          <button className="btn team-btn" disabled={pair.length < 2} onClick={() => {
            unlock();
            const two = pair.map(id => profiles.find(p => p.id === id)!), waiting = two.filter(p => !p.placed).map(p => p.name);
            if (waiting.length) return setTeamNote(`${waiting.join(' and ')} ${waiting.length > 1 ? 'need' : 'needs'} to do the warm-up first.`);
            sfx('good'); setWho(two[0].id); setPair(null); setTeamNote(''); play({ kind: 'together', partner: two[1].id });
          }}>🚀 Start</button>
          <button className="btn soft" onClick={() => { setPair(null); setTeamNote(''); }}>Cancel</button>
        </div>
        : <button className="btn team-btn" onClick={() => { unlock(); setPair([]); }}>🚀 Play together</button>)}
      {teamNote && <p className="offline">{teamNote}</p>}
      <HoldButton onHold={() => setScreen({ name: 'grownups' })} />
      {!online && <p className="offline">Not connected to the laptop. Progress is kept on this device for now.</p>}
    </main>
  );
  if (screen.name === 'play') return (
    <Play key={screen.key} resume={screen.key === 0 ? loadSnap<Snap>() : undefined} profile={profile} partner={partner} session={screen.session}
      onSave={() => { save(profile); if (partner) save(partner); }}
      onExit={() => setScreen(partner ? { name: 'who' } : { name: 'home' })}
      onAgain={() => play(partner ? { kind: 'together', partner: partner.id } : { kind: 'mission' })} />
  );
  return <Home profile={profile} onPlay={() => { unlock(); play(profile.placed ? { kind: 'mission' } : { kind: 'warmup', start: profile.warmupStart ?? 0 }); }}
    onBack={() => setScreen({ name: 'who' })} onSave={() => save(profile)} />;
}

/** App build: after the hold, a grown-up check (digits as words) before the page opens. */
function Gate({ onPass, onCancel }: { onPass: () => void; onCancel: () => void }) {
  const [digits] = useState(() => makeGate());
  const [tapped, setTapped] = useState<number[]>([]);
  const tap = (d: number) => {
    const next = [...tapped, d], r = checkGate(digits, next);
    if (r === 'wrong') onCancel(); else if (r === 'done') onPass(); else setTapped(next);
  };
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Grown-ups only">
      <div className="card gate-card">
        <p className="gate-q">{gatePrompt(digits)}</p>
        <div className="gate-dots" aria-hidden="true">{digits.map((_, i) => <i key={i} data-on={i < tapped.length} />)}</div>
        <div className="gate-pad">{[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(d => <button key={d} className="btn gate-key" onClick={() => tap(d)}>{d}</button>)}</div>
        <button className="btn soft" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function HoldButton({ onHold }: { onHold: () => void }) {
  const [gate, setGate] = useState(false);
  return <>
    <HoldPress onHold={APP ? () => setGate(true) : onHold} />
    {gate && <Gate onPass={() => { setGate(false); onHold(); }} onCancel={() => setGate(false)} />}
  </>;
}

function HoldPress({ onHold }: { onHold: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [holding, setHolding] = useState(false);
  const log = useRef({ at: 0, type: '', cancelAt: -1 }); // for the event log only
  const note = (outcome: 'opened' | 'released') => track('hold', { outcome, ms: Math.round(performance.now() - log.current.at), pointerType: log.current.type, cancel: log.current.cancelAt >= 0, ...(log.current.cancelAt >= 0 ? { cancelAt: log.current.cancelAt } : {}) });
  const start = (e: React.PointerEvent<HTMLButtonElement>) => {
    log.current = { at: performance.now(), type: e.pointerType, cancelAt: -1 };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* fine without it */ } // a finger that drifts still counts; only lifting the finger cancels (iPads can 'cancel' a long press on their own)
    clearTimeout(timer.current); setHolding(true); timer.current = setTimeout(() => { timer.current = undefined; note('opened'); onHold(); }, 1000);
  };
  const cancel = () => { if (timer.current) note('released'); setHolding(false); clearTimeout(timer.current); };
  useEffect(() => () => clearTimeout(timer.current), []);
  return <button className="hold" data-holding={holding} onPointerDown={start} onPointerUp={cancel} onPointerCancel={() => { log.current.cancelAt = Math.round(performance.now() - log.current.at); }} onContextMenu={e => e.preventDefault()}
    onKeyDown={e => { if (e.key === 'Enter') { log.current = { at: performance.now(), type: 'key', cancelAt: -1 }; note('opened'); onHold(); } }}>Grown-ups: press and hold</button>;
}

function Home({ profile, onPlay, onBack, onSave }: { profile: Profile; onPlay: () => void; onBack: () => void; onSave: () => void }) {
  const current = LADDER.rungs[profile.rung];
  const boss = profile.placed && bossReady(profile, current);
  const stoneState = (id: string, index: number) => !profile.placed ? 'locked' : rungState(profile, id).done || index < profile.rung ? 'done' : index === profile.rung && !profile.finished ? 'now' : 'locked';
  const nextGear = GEAR.find(g => g.stars > profile.stars);
  const [gift, setGift] = useState<{ joke: number; color?: string } | null>(null);
  const today = localDay(), opened = profile.giftDay === today, ready = !opened && profile.missionDay === today;
  function openGift() {
    unlock();
    const n = profile.gifts ?? 0, owned = profile.colors ?? [];
    const color = COLORS.find(c => !owned.includes(c.id));
    profile.gifts = n + 1; profile.giftDay = today; track('gift_open', { joke: n % JOKES.length, color: color?.id });
    if (color) { profile.colors = [...owned, color.id]; profile.color = color.id; }
    onSave(); setGift({ joke: n % JOKES.length, color: color?.id });
  }
  return (
    <main className="home">
      {gift && <Gift joke={gift.joke} color={gift.color} profile={profile} onClose={() => setGift(null)} />}
      <header className="home-top">
        <button className="back-pill" onClick={onBack} aria-label="Back to players">‹ Players</button>
        <h1>{profile.name}</h1>
        <div className="star-count">⭐ {profile.stars}</div>
      </header>
      <section className="home-main">
        <Robot mood="happy" gear={profile.gear} color={profile.color} size={230} onPoke={() => { track('robo_poke', { where: 'home' }); unlock(); sfx('boop'); void say([line('tickle')]); }} />
        <div className="home-cta">
          {profile.placed
            ? <p className="level-line">{ZONES[current.zone].icon} {ZONES[current.zone].name}<br /><b>{current.icon} {current.kid}</b></p>
            : <p className="level-line">Let’s find your level!</p>}
          <button className="btn play-btn" data-boss={boss} onClick={onPlay}>{!profile.placed ? 'Warm up ▶' : boss ? '👾 Boss round!' : 'Play ▶'}</button>
          {profile.placed && (ready
            ? <button className="btn gift-btn" onClick={openGift}>🎁 Open today’s surprise!</button>
            : <p className="gift-note">{opened ? '🎁 Come back tomorrow for a new surprise' : '🎁 Finish a mission to open today’s surprise'}</p>)}
        </div>
      </section>
      <section className="closet" aria-label="Robo’s closet">
        {GEAR.map(g => {
          const have = profile.stars >= g.stars;
          return <button key={g.id} className="gear" data-have={have} data-on={profile.gear === g.id} disabled={!have}
            onClick={() => { profile.gear = profile.gear === g.id ? null : g.id; track('gear', { id: profile.gear }); sfx('place'); onSave(); }} aria-label={have ? `Wear ${g.name}` : `${g.name}, needs ${g.stars} stars`}>
            <span>{have ? g.icon : '🔒'}</span><small>{have ? g.name : `⭐ ${g.stars}`}</small></button>;
        })}
        {(profile.colors?.length ?? 0) > 0 && <div className="colors" aria-label="Robo’s colors">
          {[{ id: '', name: 'Blue', fill: '#7295f3' }, ...COLORS.filter(c => profile.colors!.includes(c.id))].map(c => (
            <button key={c.id} className="color-dot" style={{ background: c.fill }} data-on={(profile.color ?? '') === c.id} aria-label={`Make Robo ${c.name}`}
              onClick={() => { profile.color = c.id || null; track('color', { id: profile.color }); sfx('place'); onSave(); }} />))}
        </div>}
        {nextGear && <p className="closet-note">{nextGear.stars - profile.stars} more ⭐ for a new surprise</p>}
      </section>
      <section className="map" aria-label="World map">
        <header className="map-head"><h2>Your journey</h2><p>{profile.placed ? `Level ${Math.min(profile.rung + 1, LADDER.rungs.length)} of ${LADDER.rungs.length}` : 'The warm-up finds your starting level'}</p></header>
        <div className="zones">{ZONES.map((zone, z) => {
          const stones = LADDER.rungs.filter(r => r.zone === z).map(r => ({ r, state: stoneState(r.id, r.index) }));
          const done = stones.filter(s => s.state === 'done').length;
          const state = done === stones.length ? 'done' : done > 0 || stones.some(s => s.state === 'now') ? 'now' : 'locked';
          return (
            <div key={zone.name} className="zone" data-state={state} style={{ ['--zone' as string]: zone.color }}>
              <div className="zone-head"><span className="zone-icon">{zone.icon}</span><h3>{zone.name}</h3><span className="zone-count">{state === 'done' ? '⭐ Done' : `${done} / ${stones.length}`}</span></div>
              <div className="zone-bar"><span style={{ width: `${(done / stones.length) * 100}%` }} /></div>
              <ol className="stones">{stones.map(({ r, state: st }) => (
                <li key={r.id} className="stone" data-state={st} title={r.title}><span className="stone-dot">{st === 'locked' ? r.index + 1 : r.icon}</span><small>{r.kid}</small></li>))}
              </ol>
            </div>);
        })}</div>
      </section>
    </main>
  );
}

/** Today's present: Robo tells a joke, and hands over a new color while there are still some to collect. */
function Gift({ joke, color, profile, onClose }: { joke: number; color?: string; profile: Profile; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [act, setAct] = useState<Act | undefined>('hop');
  const [q, a] = JOKES[joke];
  useEffect(() => {
    let alive = true;
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    void (async () => {
      sfx('win');
      await say([line('gift'), { path: `j/q${joke}`, text: q }]); if (!alive) return;
      await wait(900); if (!alive) return;
      setStep(1); setAct('shake'); sfx('good');
      await say([{ path: `j/a${joke}`, text: a }]); if (!alive) return;
      await wait(500); if (!alive) return;
      setStep(2);
      if (color) { setAct('spin'); await say([line('gift_color')]); }
    })();
    return () => { alive = false; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="modal" role="dialog" aria-label="Today’s surprise">
      <div className="card gift-card">
        <Robot mood="cheer" gear={profile.gear} color={profile.color} act={act} size={190} />
        <p className="joke-q">{q}</p>
        <p className="joke-a" data-show={step >= 1}>{a} {step >= 1 && '😂'}</p>
        {step >= 2 && color && <p className="big-line">🎨 New Robo color: {COLORS.find(c => c.id === color)?.name}!</p>}
        <button className="btn go" onClick={onClose}>{step >= 2 ? 'Yay!' : 'Close'}</button>
      </div>
    </div>
  );
}

const STARTS = [
  { start: 0, icon: '🌱', title: 'Just starting', note: 'knows letter sounds' },
  { start: 5, icon: '📗', title: 'Spells short words', note: 'like “frog” and “ship”' },
  { start: 12, icon: '📚', title: 'Reads chapter books', note: 'ready for trickier spelling' },
];
/** Make a child profile: a name, where the warm-up starts looking, and whether each letter is checked as it is placed.
 *  Robo moves a child to the full keyboard on its own when the warm-up places them at "ai / ay" or above; the grown-ups page can change it. */
const HELPS = [
  { on: true, icon: '✅', title: 'Letter by letter', note: 'Robo says straight away whether each letter is right. Best for most children.' },
  { on: false, icon: '📝', title: 'Whole word', note: 'Your child builds the whole word, then Robo checks it.' },
];
/** Ref callback for the name field: focus on mount (the lint rule bans autoFocus); module-level so it only runs when the field appears. */
const focusNow = (el: HTMLInputElement | null) => el?.focus();
function CreateProfile({ existing, first, onCreate, onCancel }: { existing: Profile[]; first?: boolean; onCreate: (p: Profile) => void; onCancel?: () => void }) {
  const steps = signupSteps(Boolean(first));
  const [at, setAt] = useState(0);
  const [name, setName] = useState('');
  const [start, setStart] = useState(0);
  const [letterCheck, setLetterCheck] = useState(true);
  const clean = name.trim(), full = existing.length >= MAX_PROFILES, step = steps[at], last = at === steps.length - 1;
  const ok = signupCanGo(step, clean, full);
  const next = () => {
    if (!ok) return;
    unlock(); sfx('tap');
    if (last) onCreate(newProfile(newProfileId(clean, existing.map(p => p.id)), clean, { letterCheck, warmupStart: start })); else setAt(at + 1);
  };
  const back = () => { if (at > 0) setAt(at - 1); else onCancel?.(); };
  const pick = (fn: () => void) => () => { unlock(); sfx('place'); fn(); };
  return (
    <main className="signup" data-first={Boolean(first)}>
      <div className="card signup-card">
        <header className="signup-top">
          {at > 0 || onCancel ? <button className="round-btn" onClick={back} aria-label={at > 0 ? 'Back' : 'Cancel'}>←</button> : <span />}
          <div className="signup-dots" role="progressbar" aria-label="Sign-up progress" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={at + 1}>
            {steps.map((s, i) => <i key={s} data-state={i < at ? 'done' : i === at ? 'now' : 'todo'} />)}</div>
          <span />
        </header>
        <section className="signup-page" key={step}>
          {step === 'welcome' && <>
            <Robot mood="happy" size={170} />
            <p className="eyebrow">For a grown-up</p>
            <h1>Welcome to Robo Words!</h1>
            <p>A spelling game that finds your child’s level and grows with them. Setting up takes about a minute.</p>
            <ul className="signup-points">
              <li><span>🪜</span>32 levels, from “cat” to “because”</li>
              <li><span>🎯</span>A short warm-up finds the right level</li>
              <li><span>🔒</span>Progress stays on this {APP ? 'iPad' : 'computer'}</li>
            </ul>
          </>}
          {step === 'name' && <>
            <p className="eyebrow">{first ? 'Step 1 of 3' : 'Add a child · step 1 of 3'}</p>
            <h1>What is your child’s name?</h1>
            <p>Robo shows it on screen, and each child keeps their own progress.</p>
            <input className="signup-name" value={name} maxLength={20} placeholder="Child’s name" aria-label="Child’s name" ref={focusNow} autoComplete="off" autoCapitalize="words" enterKeyHint="next"
              onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') next(); }} />
          </>}
          {step === 'start' && <>
            <p className="eyebrow">Step 2 of 3</p>
            <h1>Where should Robo start with {clean}?</h1>
            <p>Pick the closest. A three-minute warm-up then finds the exact level.</p>
            <fieldset className="options"><legend className="sr-only">Starting point</legend>{STARTS.map(o => (
              <label key={o.start} className="option" data-on={start === o.start}>
                <input type="radio" name="start" checked={start === o.start} onChange={pick(() => setStart(o.start))} />
                <span className="o-icon">{o.icon}</span><span><b>{o.title}</b><small>{o.note}</small></span><i className="o-mark" /></label>))}
            </fieldset>
          </>}
          {step === 'help' && <>
            <p className="eyebrow">Step 3 of 3</p>
            <h1>How should Robo check new words?</h1>
            <p>This applies on new levels, while the letter tray is showing. You can change it later.</p>
            <fieldset className="options"><legend className="sr-only">How Robo checks</legend>{HELPS.map(o => (
              <label key={o.title} className="option" data-on={letterCheck === o.on}>
                <input type="radio" name="help" checked={letterCheck === o.on} onChange={pick(() => setLetterCheck(o.on))} />
                <span className="o-icon">{o.icon}</span><span><b>{o.title}</b><small>{o.note}</small></span><i className="o-mark" /></label>))}
            </fieldset>
          </>}
          {step === 'ready' && <>
            <Robot mood="happy" size={130} />
            <h1>{clean} is ready!</h1>
            <dl className="signup-summary">
              <div><dt>Starts at</dt><dd>{STARTS.find(o => o.start === start)?.title}</dd></div>
              <div><dt>Robo checks</dt><dd>{HELPS.find(o => o.on === letterCheck)?.title}</dd></div>
            </dl>
            <p>To add another child or change these later, press and hold “Grown-ups” on the player screen.</p>
          </>}
        </section>
        <footer className="signup-foot">
          <button className="btn go signup-next" disabled={!ok} onClick={next}>{step === 'welcome' ? 'Get started' : step === 'ready' ? 'Meet Robo ▶' : last ? `Add ${clean || 'child'}` : 'Next'}</button>
          {full && <p className="offline">At most {MAX_PROFILES} children.</p>}
        </footer>
      </div>
    </main>
  );
}

function Grownups({ paired, profiles, online, onSave, onCreate, onDelete, onBack }: { paired: ReturnType<typeof usePairing>; profiles: Profile[]; online: boolean; onSave: (p: Profile) => void; onCreate: (p: Profile) => void; onDelete: (p: Profile) => void; onBack: () => void }) {
  const [adding, setAdding] = useState(false);
  const credits = useAudioCredits();
  return (
    <main className="grownups">
      <header className="home-top"><button className="round-btn" onClick={onBack} aria-label="Back">←</button><h1>For grown-ups</h1><div /></header>
      <p className="note">{APP ? (paired.on ? 'Progress is saved on this iPad and on your computer.' : 'Progress is saved on this iPad.') : online ? 'Progress is saved on this computer.' : 'The computer running the game is not reachable, so changes stay on this device.'}</p>
      {APP && <p className="note">Privacy: {paired.on ? 'children’s names and progress go to the computer you paired, and nowhere else.' : 'everything stays on this device.'} Robo Words collects nothing, and has no ads, no accounts and no tracking.</p>}
      {!APP && <RobotSection />}
      {profiles.map(p => {
        const current = LADDER.rungs[p.rung], st = rungState(p, current.id);
        const misses = p.log.filter(l => l.stars < 3).slice(-12).reverse();
        const tried = Object.keys(p.words).length;
        return (
          <section key={p.id} className="card gu-card">
            <div className="gu-row">
              <label>Name <input value={p.name} maxLength={20} onChange={e => { p.name = e.target.value; onSave(p); }} /></label>
              <label>Level <select value={p.placed ? p.rung : -1} onChange={e => { applyPlacement(p, Number(e.target.value), LADDER); onSave(p); }}>
                {!p.placed && <option value={-1}>Not set — warm-up will find it</option>}
                {LADDER.rungs.map(r => <option key={r.id} value={r.index}>{r.index + 1}. {r.title}</option>)}
              </select></label>
              <label className="check"><input type="checkbox" checked={p.keyboard} onChange={e => { p.keyboard = e.target.checked; onSave(p); }} /> Full keyboard (no letter tray)</label>
              <label className="check"><input type="checkbox" checked={p.letterCheck !== false} onChange={e => { p.letterCheck = e.target.checked; onSave(p); }} /> Check each letter as it is placed</label>
            </div>
            <p>{p.placed
              ? <>Working on <b>{current.title}</b>. {st.clean.length} of {Math.min(8, practiceWords(current).length)} words spelled first try with no help; the boss round opens at 8 with 80% recent accuracy.</>
              : <>Has not done the warm-up yet.</>} {p.missions} missions · {p.stars} stars · {tried} different words tried.</p>
            {misses.length > 0 && <p className="misses"><b>Recent tricky words:</b> {misses.map((m, i) => <span key={i}>{m.word}{m.answer ? ` (wrote “${m.answer}”)` : ''}</span>)}</p>}
            <div className="gu-row">
              <label>Warm-up starts at <select value={p.warmupStart ?? 0} onChange={e => { p.warmupStart = Number(e.target.value); onSave(p); }}>
                {STARTS.map(o => <option key={o.start} value={o.start}>{o.title}</option>)}
              </select></label>
              <button className="btn soft" onClick={() => { p.placed = false; onSave(p); }}>Redo the warm-up</button>
              <button className="btn soft danger" onClick={() => {
                if (!window.confirm(`Erase all of ${p.name}’s progress? This cannot be undone.`)) return;
                Object.assign(p, newProfile(p.id, p.name, { letterCheck: p.letterCheck, warmupStart: p.warmupStart })); onSave(p);
              }}>Erase progress</button>
              <button className="btn soft danger" onClick={() => {
                if (!window.confirm(`Delete ${p.name}’s profile and all of their progress${paired.on ? ', here and on the paired computer' : ''}? This cannot be undone.`)) return;
                onDelete(p);
              }}>Delete profile</button>
            </div>
          </section>
        );
      })}
      {adding
        ? <CreateProfile existing={profiles} onCreate={p => { onCreate(p); setAdding(false); }} onCancel={() => setAdding(false)} />
        : <button className="btn soft" onClick={() => setAdding(true)}>+ Add a child</button>}
      {APP && <PairSection paired={paired} />}
      <section className="card gu-card">
        <h2>How it works</h2>
        <ul>
          <li><b>One ladder, 32 levels, {Object.keys(LADDER.words).length} words.</b> Every child climbs the same ladder from wherever the warm-up places them.</li>
          <li><b>Missions</b> are about seven words: mostly the current level, plus two review words from earlier levels.</li>
          <li><b>Help fades.</b> New patterns start with a small letter tray; later the whole word is checked at once, then (for older spellers) typed on a full keyboard.</li>
          <li><b>Boss rounds</b> use five words that were held back from practice, with no hints. Four right opens the next level.</li>
          <li><b>It adjusts.</b> A perfect mission offers the boss early. Two hard missions in a row step down a level.</li>
        </ul>
        {(credits.voice || credits.letters) && <p className="note">
          {credits.letters && (APP ? <>Phonics sounds: Phonicademy (phonicademy.com). </> : <>Letter sounds: <a href="https://phonicademy.com/audio-license" target="_blank" rel="noopener">Phonicademy</a>. </>)}
          {credits.voice && (APP ? <>Robo’s voice: generated with Kokoro (Apache 2.0).</> : <>Robo’s voice: recorded locally with Kokoro (af_heart).</>)}</p>}
      </section>
    </main>
  );
}

/** Credits are shown only when the recordings they belong to are actually installed. */
function useAudioCredits() {
  const [found, setFound] = useState({ voice: false, letters: false });
  useEffect(() => { void audioAvailable().then(setFound); }, []);
  return found;
}

const ROBOT_STATUS: Record<RobotStatus, string> = {
  ready: 'The robot is ready.', asleep: 'The robot is asleep or out of range.', unreachable: 'Can’t reach the robot from this device.', unconfigured: 'Enter the robot’s address.',
};
/** Pick the optional robot and its address. These choices stay on this device only. */
function RobotSection() {
  const [s, setS] = useState(robotSettings);
  const [status, setStatus] = useState<RobotStatus | 'checking'>('checking');
  const type = robotType(s.type), address = s.address || type.defaultAddress;
  const change = (p: Partial<typeof s>) => { setRobotSettings(p); setS(robotSettings()); };
  useEffect(() => {
    if (type.id === 'none') return;
    let alive = true;
    setStatus('checking');
    void robot.status().then(r => { if (alive) setStatus(r); });
    return () => { alive = false; };
  }, [type.id, address]);
  return (
    <section className="card gu-card">
      <h2>Robot</h2>
      <p className="note">Optional. A robot can act out words and turn to face whoever’s turn it is. These choices stay on this device.</p>
      <div className="gu-row">
        <label>Robot <select value={type.id} onChange={e => change({ type: e.target.value })}>
          {ROBOT_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select></label>
        {type.id !== 'none' && <label>Address <input value={s.address} placeholder={type.defaultAddress || 'http://robot.example.ts.net'} spellCheck={false} autoCapitalize="off" onChange={e => change({ address: e.target.value })} /></label>}
      </div>
      <p className="note">{type.blurb}</p>
      {type.id !== 'none' && <p aria-live="polite">{status === 'checking' ? 'Looking for the robot…' : ROBOT_STATUS[status]}</p>}
      {type.mtinyOptions && <>
        <div className="gu-row">
          <label className="check"><input type="radio" name="robot-mode" checked={s.mode === 'table'} onChange={() => change({ mode: 'table' })} /> Table</label>
          <label className="check"><input type="radio" name="robot-mode" checked={s.mode === 'floor'} onChange={() => change({ mode: 'floor' })} /> Floor</label>
        </div>
        <p className="note">Table: the robot only turns on the spot. Floor: it may drive a hand’s width and come back.</p>
        <div className="gu-row">
          <label className="check"><input type="checkbox" checked={s.sounds} onChange={e => change({ sounds: e.target.checked })} /> The robot’s own sounds (untested)</label>
        </div>
        <p className="note">Animal and object sounds from the robot’s built-in library. Nobody has listened to them yet, so they may not match.</p>
      </>}
    </section>
  );
}
