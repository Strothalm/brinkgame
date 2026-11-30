// Zufallsprüfung der Spiellogik ohne Netzwerk: viele Spiele mit zufälligen Aktionen, nach jedem Schritt werden Regeln geprüft.
//   node tools/fuzz-game.mjs [Anzahl Spiele] [lives|vote|points|off|all]
import crypto from 'node:crypto';
import { Game, normalizeBoard } from '../server/src/game.js';

// the game shuffles with crypto.randomInt: route it through Math.random, which the run replaces with a seeded generator
crypto.randomInt = (n) => Math.floor(Math.random() * n);

// Controlled clock and timers, so a run does not depend on the speed of the machine and timeouts can be fired on demand.
const timers = new Map();
let timerId = 0;
let fakeNow = 1_700_000_000_000;
globalThis.setTimeout = (fn) => { const id = ++timerId; timers.set(id, fn); return { id, unref() {} }; };
globalThis.clearTimeout = (t) => { if (t) timers.delete(t.id); };
Date.now = () => (fakeNow += 3);
const fireTimers = () => { fakeNow += 2000; const due = [...timers.values()]; timers.clear(); for (const fn of due) fn(); };

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function makeBoard(rounds, cols) {
  return {
    rounds: Array.from({ length: rounds }, (_, ri) => ({ cats: Array.from({ length: cols }, (_, ci) => ({ title: `K${ci}`, pack: 'T', clues: Array.from({ length: 5 }, (_, ki) => ({ q: `Q${ri}${ci}${ki}`, a: `A${ri}${ci}${ki}` })) })) })),
    final: { category: 'F', q: 'fq', a: 'fa' },
  };
}

export function runGame(seed, opts = {}) {
  timers.clear();
  const r = rng(seed);
  // the game picks the first chooser at random: use the seeded generator so a failing seed can be replayed
  const realRandom = Math.random;
  Math.random = r;
  const pick = (a) => a[Math.floor(r() * a.length)];
  const style = opts.style ?? pick(['lives', 'points', 'vote', 'off']);
  const nPlayers = 2 + Math.floor(r() * 6);
  const players = Array.from({ length: nPlayers }, (_, i) => ({ id: `u${i}`, connected: true }));
  // some teams
  const teamOf = {};
  if (nPlayers >= 4 && r() < 0.5) { teamOf.u0 = 't1'; teamOf.u1 = 't1'; }
  if (nPlayers >= 6 && r() < 0.5) { teamOf.u2 = 't2'; teamOf.u3 = 't2'; }
  const entOf = (pid) => (teamOf[pid] ? `t_${teamOf[pid]}` : `p_${pid}`);
  const ents = () => {
    const out = [];
    for (const t of [...new Set(Object.values(teamOf))]) { const members = players.filter((p) => teamOf[p.id] === t).map((p) => p.id); out.push({ id: `t_${t}`, kind: 'team', name: t, color: '#fff', members, captainId: members[0] }); }
    for (const p of players) if (!teamOf[p.id]) out.push({ id: `p_${p.id}`, kind: 'solo', name: p.id, color: '#fff', members: [p.id], captainId: p.id });
    return out;
  };
  const ctx = { entities: ents, entityOf: entOf, isConnected: (pid) => players.find((p) => p.id === pid)?.connected, rtt: () => 0, changed() {} };
  const settings = {
    answerMode: pick(['chooser', 'buzzer']), mode: 'mixed', rounds: 1 + Math.floor(r() * 2), cols: 3, dailyDoubles: r() < 0.7, final: true, negative: r() < 0.5,
    buzzMode: pick(['manual', 'instant']), buzzTime: pick([0, 10]), answerTime: 0, finalTime: 0, teamLockout: r() < 0.5, rebuzz: r() < 0.5, duck: 20,
    elimination: style !== 'off', elimStyle: style, lives: 1 + Math.floor(r() * 3), elimEvery: pick([0, 1, 2, 3, 5]), typedAnswers: r() < 0.5,
  };
  const board = normalizeBoard(makeBoard(settings.rounds, settings.cols), settings);
  const g = new Game(board, { ...settings }, ctx);
  const mod = { id: 'mod', role: 'mod' };
  const pl = (p) => ({ id: p.id, role: 'player' });
  const log = [];
  const fail = (msg) => { Math.random = realRandom; throw new Error(`Seed ${seed} (${style}) nach ${log.length} Schritten: ${msg}\nLetzte: ${log.slice(-8).join(' | ')}`); };
  const ACTIONS = ['pick', 'pick', 'pick', 'openBuzz', 'buzz', 'judge', 'judge', 'judge', 'wager', 'reveal', 'unpick', 'next', 'next', 'next', 'next', 'endRound', 'adjust', 'adjustLives', 'setChooser', 'undo', 'vote', 'vote', 'vote', 'closeVote', 'closeVote', 'answer', 'answer', 'tick', 'tick', 'tick', 'discon'];
  const snapshotState = () => JSON.stringify({ phase: g.phase, round: g.round, scores: g.scores, chooser: g.chooser, out: g.out, lives: g.lives, elim: g.elim, cur: g.cur, used: g.rounds.map((x) => x.cats.map((c) => c.clues.map((k) => [k.used, k.result]))) });
  const snapshotting = new Set(['pick', 'judge', 'wager', 'reveal', 'unpick', 'next', 'endRound', 'adjust', 'adjustLives', 'closeVote']);

  const act = (name) => {
    const p = pick(players);
    switch (name) {
      case 'pick': return g.pick(r() < 0.4 ? mod : pl(pick(players)), Math.floor(r() * settings.cols), Math.floor(r() * 5));
      case 'openBuzz': return g.openBuzz(mod);
      case 'buzz': return g.buzz(pl(p));
      case 'judge': return g.judge(mod, r() < 0.5);
      case 'wager': return g.wager(r() < 0.5 ? mod : pl(p), 100 + Math.floor(r() * 5) * 100);
      case 'reveal': return g.reveal(mod);
      case 'unpick': return g.unpick(mod);
      case 'next': return g.next(mod);
      case 'endRound': return g.endRound(mod);
      case 'adjust': return g.adjust(mod, pick(ents()).id, pick([-200, 100, 500]));
      case 'adjustLives': return g.adjustLives?.(mod, pick(ents()).id, pick([-1, 1, -2]));
      case 'setChooser': return g.setChooser(mod, pick(ents()).id);
      case 'undo': return g.undo(mod);
      case 'vote': return g.vote?.(pl(p), pick(ents()).id);
      case 'closeVote': return g.closeVote?.(mod);
      case 'answer': return g.answerText?.(pl(p), pick(['Berlin', ' ', 'x'.repeat(300), 'Rom']));
      case 'tick': fireTimers(); return { ok: true };
      case 'discon': { if (r() < 0.2) p.connected = !p.connected; return { ok: true }; }
    }
  };

  const check = () => {
    const v = g.view('mod');
    const cv = (globalThis.__cov ??= {}); cv[`${style}:${g.phase}`] = (cv[`${style}:${g.phase}`] ?? 0) + 1; if (g.cur?.typed) cv[`${style}:typed`] = (cv[`${style}:typed`] ?? 0) + 1; if (g.out.length) cv[`${style}:mit Ausgeschiedenen`] = (cv[`${style}:mit Ausgeschiedenen`] ?? 0) + 1; if (g.elim?.last?.losers?.length) cv[`${style}:Abstimmung hat getroffen`] = (cv[`${style}:Abstimmung hat getroffen`] ?? 0) + 1; if (g.elim?.last?.draw) cv[`${style}:Abstimmung Gleichstand`] = (cv[`${style}:Abstimmung Gleichstand`] ?? 0) + 1;
    const PH = new Set(['board', 'clue', 'buzz_open', 'answering', 'dd_wager', 'dd_answer', 'reveal', 'round_end', 'elim', 'vote', 'final_wager', 'final_clue', 'final_reveal', 'ended']);
    if (!PH.has(g.phase)) fail(`unbekannte Phase ${g.phase}`);
    for (const [k, val] of Object.entries(g.scores)) if (!Number.isFinite(val)) fail(`Punkte von ${k} sind ${val}`);
    if (settings.elimination && g.final) fail('Finale darf im Ausscheidungsmodus nicht gespielt werden');
    if (new Set(g.out).size !== g.out.length) fail('doppelt ausgeschieden');
    if (settings.elimination && g.phase.startsWith('final')) fail('Finalphase im Ausscheidungsmodus');
    if (g.cur?.typed && g.cur.typed.text.length > 200) fail('getippte Antwort zu lang');
    if (g.cur?.typed && !['answering', 'dd_answer'].includes(g.phase)) fail(`getippte Antwort bleibt in Phase ${g.phase} stehen`);
    if (!settings.typedAnswers && g.cur?.typed) fail('getippte Antwort ohne eingeschalteten Modus');
    const active = g._ents();
    if (settings.elimination && g.chooser && g.phase !== 'ended' && g._isOut(g.chooser) && active.length) fail(`Wähler ${g.chooser} ist ausgeschieden`);
    if (g.lives) {
      for (const e of active) {
        const l = g.lives[e.id];
        if (!(l >= 0 && l <= 9)) fail(`Leben von ${e.id} ungültig: ${l}`);
        if (['board', 'clue', 'buzz_open', 'answering', 'dd_wager', 'dd_answer', 'vote'].includes(g.phase) && l <= 0) fail(`${e.id} hat 0 Leben, spielt aber noch (${g.phase})`);
      }
    }
    if (g.phase === 'ended' && settings.elimination && active.length > 1) {
      // allowed only if the board is exhausted or the moderator ended the game
      const done = g.rounds.every((rd) => rd.cats.every((c) => c.clues.every((k) => k.used)));
      if (!done && !g._endedByMod) fail('Spiel beendet obwohl mehrere übrig sind und das Board nicht leer ist');
    }
    if (g.phase === 'vote') {
      if (!(v.vote && Array.isArray(v.vote.eligible))) fail('Abstimmung ohne Ansicht');
    }
    JSON.stringify(v);
  };

  const origEnd = g.end.bind(g); g.end = (a) => { g._endedByMod = true; return origEnd(a); };
  const origEndRound = g.endRound.bind(g); g.endRound = (a) => { const res = origEndRound(a); if (res.ok) g._endedByMod = true; return res; };
  const steps = opts.steps ?? 400;
  for (let i = 0; i < steps && g.phase !== 'ended'; i++) {
    // mostly sensible: follow the phase
    let name;
    const sensible = r() < 0.75;
    if (sensible) {
      name = ({
        board: 'pick', clue: 'openBuzz', buzz_open: pick(['buzz', 'buzz', 'tick']), answering: 'judge', dd_wager: 'wager', dd_answer: 'judge', reveal: 'next', round_end: 'next', elim: 'next', vote: pick(['vote', 'vote', 'vote', 'closeVote']),
      })[g.phase] ?? pick(ACTIONS);
    } else name = pick(ACTIONS);
    const before = snapshotState();
    const wasSnap = snapshotting.has(name);
    const stack = g.undoStack.length;
    let res;
    try { res = act(name); } catch (e) { fail(`Ausnahme bei ${name}: ${e.stack}`); }
    log.push(`${name}${res && res.ok === false ? `(${res.error})` : ''}`);
    check();
    if (wasSnap && res?.ok && g.undoStack.length === stack + 1 && r() < 0.35) {
      const after = snapshotState();
      const u = g.undo(mod);
      if (!u.ok) fail('Rückgängig lieferte Fehler');
      const back = snapshotState();
      if (back !== before) fail(`Rückgängig stellt den Zustand nicht her nach ${name}.\nvorher : ${before.slice(0, 600)}\nnachher: ${back.slice(0, 600)}`);
      check();
      // redo the same state change is not possible; just continue
      void after;
    }
  }
  g.dispose();
  Math.random = realRandom;
  return { phase: g.phase, steps: log.length };
}

const n = Number(process.argv[2] ?? 500);
const style = process.argv[3] && process.argv[3] !== 'all' ? process.argv[3] : undefined;
let failures = 0; const seen = new Map();
for (let seed = 1; seed <= n; seed++) {
  try { runGame(seed, { style }); } catch (e) {
    failures++;
    const key = e.message.split('\n')[0].replace(/Seed \d+ \((\w+)\) nach \d+ Schritten/, '$1').replace(/[pt]_?u?\d+|t_t\d/g, 'X').slice(0, 110);
    if (!seen.has(key)) { seen.set(key, e.message); }
  }
}
console.log('Abdeckung:', JSON.stringify(globalThis.__cov));
console.log(`${n} Spiele, Fehler: ${failures}, verschiedene Fehlerarten: ${seen.size}`);
for (const [k, v] of [...seen].slice(0, 6)) console.log('\n##', k, '\n', v.slice(0, 1500));
