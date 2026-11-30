import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../src/index.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(port, name, client = 'desktop') {
    this.port = port;
    this.name = name;
    this.kind = client;
    this.rid = 0;
    this.pending = new Map();
    this.state = null;
    this.inbox = [];
  }

  async connect(token) {
    this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
    await new Promise((res, rej) => {
      this.ws.once('open', res);
      this.ws.once('error', rej);
    });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.t === 'res') {
        this.pending.get(msg.rid)?.(msg);
        this.pending.delete(msg.rid);
      } else if (msg.t === 'state') this.state = msg;
      else this.inbox.push(msg);
    });
    const hello = await this.req('hello', { name: this.name, client: this.kind, protocol: 1, token });
    assert.equal(hello.ok, true);
    this.id = hello.id;
    this.token = hello.token;
    return hello;
  }

  req(t, data = {}) {
    const rid = ++this.rid;
    return new Promise((resolve) => {
      this.pending.set(rid, resolve);
      this.ws.send(JSON.stringify({ t, rid, ...data }));
    });
  }

  do(action, data = {}) {
    return this.req('game.do', { action, ...data });
  }

  get game() {
    return this.state?.game;
  }

  close() {
    this.ws.close();
  }
}

function makeBoard(rounds = 1, cols = 3) {
  return {
    rounds: Array.from({ length: rounds }, (_, ri) => ({
      cats: Array.from({ length: cols }, (_, ci) => ({
        title: `Kat ${ci + 1}`,
        pack: 'Test',
        clues: Array.from({ length: 5 }, (_, ki) => ({ q: `Frage R${ri} C${ci} K${ki}`, a: `Antwort ${ci}-${ki}` })),
      })),
    })),
    final: { category: 'Finale', q: 'Letzte Frage', a: 'Letzte Antwort' },
  };
}

async function setup(t, settings = {}) {
  const app = createServer({ webDir: '/nonexistent' });
  const addr = await app.listen(0, '127.0.0.1');
  const mod = new Client(addr.port, 'Mod');
  const a = new Client(addr.port, 'Anna');
  const b = new Client(addr.port, 'Ben');
  const c = new Client(addr.port, 'Cem');
  for (const cl of [mod, a, b, c]) await cl.connect();
  t.after(async () => {
    for (const cl of [mod, a, b, c]) cl.close();
    await app.close();
  });
  const created = await mod.req('lobby.create', { name: 'Testlobby', public: true, settings });
  assert.equal(created.ok, true);
  for (const cl of [a, b, c]) assert.equal((await cl.req('lobby.join', { code: created.code })).ok, true);
  await sleep(30);
  return { app, mod, a, b, c, code: created.code };
}

test('lobby: roles, mixed teams and solo players', async (t) => {
  const { mod, a, b, c } = await setup(t);
  assert.equal(mod.state.you.role, 'mod');
  assert.equal(a.state.you.role, 'player');
  assert.equal(mod.state.lobby.entities.length, 3);

  const team = await a.req('team.create', { name: 'Die Füchse' });
  assert.equal(team.ok, true);
  assert.equal((await b.req('team.join', { teamId: team.teamId })).ok, true);
  await sleep(30);
  const ents = mod.state.lobby.entities;
  assert.equal(ents.length, 2, 'one team of two plus one solo player');
  assert.deepEqual(ents.map((e) => e.kind).sort(), ['solo', 'team']);
  assert.equal(ents.find((e) => e.kind === 'team').members.length, 2);
  assert.equal(c.state.you.entity, `p_${c.id}`);

  // "jeder für sich" dissolves all teams
  assert.equal((await mod.req('lobby.settings', { settings: { mode: 'solo' } })).ok, true);
  await sleep(30);
  assert.equal(mod.state.lobby.entities.length, 3);
  assert.equal((await a.req('team.create', { name: 'X' })).error, 'teams_closed');

  // players may not change settings
  assert.equal((await a.req('lobby.settings', { settings: { rounds: 1 } })).error, 'forbidden');

  const list = await c.req('lobby.list');
  assert.equal(list.lobbies.length, 1);
  assert.equal(list.lobbies[0].players, 3);
});

test('game: pick, buzz, judge, rebuzz and scores for team and solo', async (t) => {
  const { mod, a, b, c } = await setup(t, { answerMode: 'buzzer', rounds: 1, cols: 3, dailyDoubles: false, final: false, buzzTime: 0 });
  const team = await a.req('team.create', { name: 'Team A' });
  await b.req('team.join', { teamId: team.teamId });
  assert.equal((await a.req('game.start', { board: makeBoard() })).error, 'forbidden');
  assert.equal((await mod.req('game.start', { board: makeBoard() })).ok, true);
  await sleep(30);
  const teamEnt = `t_${team.teamId}`;
  const soloEnt = `p_${c.id}`;
  assert.equal(mod.game.phase, 'board');
  assert.deepEqual(Object.keys(mod.game.scores).sort(), [teamEnt, soloEnt].sort());

  // moderator may always pick; players only see the answer after the reveal
  assert.equal((await mod.do('pick', { c: 0, r: 1 })).ok, true);
  await sleep(30);
  assert.equal(a.game.phase, 'clue');
  assert.equal(a.game.cur.q, 'Frage R0 C0 K1');
  assert.equal(a.game.cur.a, undefined);
  assert.equal(mod.game.cur.a, 'Antwort 0-1');
  assert.equal(a.game.cur.value, 200);

  // too early
  assert.equal((await a.do('buzz')).error, 'early');
  await sleep(550);
  assert.equal((await mod.do('openBuzz')).ok, true);
  assert.equal((await a.do('buzz')).ok, true);
  await sleep(150);
  assert.equal(mod.game.phase, 'answering');
  assert.equal(mod.game.cur.buzzer, a.id);

  // wrong: team loses points and is locked as a whole, solo may still buzz
  assert.equal((await mod.do('judge', { correct: false })).ok, true);
  await sleep(30);
  assert.equal(mod.game.scores[teamEnt], -200);
  assert.equal(mod.game.phase, 'buzz_open');
  assert.equal((await b.do('buzz')).error, 'locked');
  assert.equal((await c.do('buzz')).ok, true);
  await sleep(150);
  assert.equal(mod.game.cur.buzzer, c.id);
  assert.equal((await mod.do('judge', { correct: true })).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'reveal');
  assert.equal(c.game.cur.a, 'Antwort 0-1');
  assert.equal(mod.game.scores[soloEnt], 200);
  assert.equal(mod.game.chooser, soloEnt);

  // undo the judgement, then judge again
  assert.equal((await mod.do('undo')).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'answering');
  assert.equal(mod.game.scores[soloEnt], 0);
  await mod.do('judge', { correct: true });
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.board[0].clues[1].used, true);

  // only the chooser (or moderator) may pick
  assert.equal((await a.do('pick', { c: 1, r: 0 })).error, 'not_chooser');
  assert.equal((await c.do('pick', { c: 1, r: 0 })).ok, true);
  assert.equal((await c.do('pick', { c: 1, r: 1 })).error, 'phase');
  // nobody knows it
  await mod.do('openBuzz');
  await mod.do('reveal');
  await sleep(30);
  assert.equal(mod.game.phase, 'reveal');
  assert.equal(mod.game.cur.winnerEnt, null);
  await mod.do('next');

  // manual score correction
  await mod.do('adjust', { ent: teamEnt, delta: 500 });
  await sleep(30);
  assert.equal(mod.game.scores[teamEnt], 300);
});

test('game: simultaneous buzzes resolve to exactly one winner', async (t) => {
  const { mod, a, b, c } = await setup(t, { answerMode: 'buzzer', rounds: 1, cols: 3, dailyDoubles: false, final: false, buzzMode: 'instant' });
  await mod.req('game.start', { board: makeBoard() });
  await mod.do('pick', { c: 0, r: 0 });
  const results = await Promise.all([a.do('buzz'), b.do('buzz'), c.do('buzz')]);
  assert.ok(results.every((r) => r.ok));
  await sleep(150);
  assert.equal(mod.game.phase, 'answering');
  assert.ok([a.id, b.id, c.id].includes(mod.game.cur.buzzer));
  assert.equal(mod.game.cur.buzzOrder.length, 3);
  assert.equal(mod.game.cur.answerers.length, 1);
});

test('game: buzz timer runs out', async (t) => {
  const { mod } = await setup(t, { answerMode: 'buzzer', rounds: 1, cols: 3, dailyDoubles: false, final: false, buzzMode: 'instant', buzzTime: 1 });
  await mod.req('game.start', { board: makeBoard() });
  await mod.do('pick', { c: 0, r: 0 });
  await sleep(30);
  assert.equal(mod.game.phase, 'buzz_open');
  assert.ok(mod.game.deadline > Date.now());
  await sleep(1150);
  assert.equal(mod.game.phase, 'reveal');
});

test('game: daily double, round change and final', async (t) => {
  const { mod, a, b, c } = await setup(t, { answerMode: 'buzzer', rounds: 2, cols: 3, dailyDoubles: true, final: true, buzzMode: 'instant', finalTime: 0 });
  await mod.req('game.start', { board: makeBoard(2) });
  await sleep(30);
  // find the daily double through the moderator view
  let dd = null;
  mod.game.board.forEach((cat, ci) => cat.clues.forEach((k, ki) => {
    if (k.dd) dd = { c: ci, r: ki };
  }));
  assert.ok(dd, 'round 1 has a daily double');
  assert.equal(a.game.board[dd.c].clues[dd.r].dd, undefined, 'players cannot see where it is');
  const chooser = mod.game.chooser;
  const chooserClient = [a, b, c].find((x) => `p_${x.id}` === chooser);
  const other = [a, b, c].find((x) => x !== chooserClient);
  await chooserClient.do('pick', dd);
  await sleep(30);
  assert.equal(mod.game.phase, 'dd_wager');
  assert.equal(other.game.cur.q, '', 'clue hidden until the wager is set');
  assert.equal((await other.do('wager', { amount: 300 })).error, 'not_yours');
  assert.equal((await chooserClient.do('wager', { amount: 99999 })).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'dd_answer');
  assert.equal(mod.game.cur.wager, 500, 'clamped to the round maximum when the score is lower');
  assert.equal((await other.do('buzz')).error, 'phase');
  await mod.do('judge', { correct: true });
  await sleep(30);
  assert.equal(mod.game.scores[chooser], 500);
  await mod.do('next');

  // skip the rest of round 1 and 2
  await mod.do('endRound');
  await sleep(30);
  assert.equal(mod.game.phase, 'round_end');
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.round, 1);
  assert.equal(mod.game.board[0].clues[0].value, 200);
  assert.notEqual(mod.game.chooser, chooser, 'trailing entity opens round 2');
  await mod.do('endRound');
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'final_wager');
  assert.equal(a.game.fin.q, '');

  await chooserClient.do('finalWager', { amount: 400 });
  await other.do('finalWager', { amount: 9999 });
  await sleep(30);
  assert.equal(other.game.fin.myWager, 500);
  assert.equal(mod.game.fin.wagered.length, 2);
  await mod.do('finalAdvance');
  await sleep(30);
  assert.equal(a.game.phase, 'final_clue');
  assert.equal(a.game.fin.q, 'Letzte Frage');
  assert.equal(a.game.fin.a, undefined);
  await chooserClient.do('finalAnswer', { text: 'Letzte Antwort' });
  await other.do('finalAnswer', { text: 'keine Ahnung' });
  await sleep(30);
  assert.equal(other.game.fin.answers, undefined, 'other answers stay private');
  await mod.do('finalAdvance');
  await sleep(30);
  assert.equal(mod.game.phase, 'final_reveal');
  assert.equal(mod.game.fin.order.length, 3);
  // judge in order: only the chooser was right
  for (let i = 0; i < 3; i++) {
    const ent = mod.game.fin.current.ent;
    await mod.do('finalJudge', { correct: ent === chooser });
    await sleep(30);
  }
  assert.equal(mod.game.phase, 'ended');
  assert.equal(mod.game.scores[chooser], 900);
  assert.equal(mod.game.scores[`p_${other.id}`], -500);
  assert.equal(a.game.fin.a, 'Letzte Antwort');

  assert.equal((await mod.req('game.lobby')).ok, true);
  await sleep(30);
  assert.equal(mod.state.game, null);
});

test('anti-cheat: consent, live window list and log only reach the moderator', async (t) => {
  const { mod, a, b, c } = await setup(t, { answerMode: 'buzzer', rounds: 1, cols: 3, dailyDoubles: false, final: false, anticheat: true, buzzMode: 'instant' });
  const blocked = await mod.req('game.start', { board: makeBoard() });
  assert.equal(blocked.error, 'ac_pending');
  assert.equal(blocked.names.length, 3);
  await a.req('ac.consent', { ok: true });
  await b.req('ac.consent', { ok: true });
  await c.req('ac.consent', { ok: false });
  await sleep(30);
  assert.equal(mod.state.lobby.members.find((m) => m.id === c.id).role, 'spectator', 'declining makes you a spectator');
  assert.equal((await mod.req('game.start', { board: makeBoard() })).ok, true);

  a.ws.send(JSON.stringify({ t: 'ac.report', windows: [{ title: 'Brinkgame', app: 'Brinkgame' }], focused: true, displays: 1 }));
  await sleep(30);
  await mod.do('pick', { c: 0, r: 0 });
  a.ws.send(JSON.stringify({
    t: 'ac.report',
    windows: [{ title: 'Brinkgame', app: 'Brinkgame' }, { title: 'Hauptstadt von Peru - Google Suche', app: 'chrome' }],
    fg: { title: 'Hauptstadt von Peru - Google Suche', app: 'chrome' },
    focused: false,
    displays: 1,
  }));
  await sleep(50);
  const live = mod.inbox.filter((m) => m.t === 'ac.live');
  const log = mod.inbox.filter((m) => m.t === 'ac.log').flatMap((m) => m.entries);
  assert.equal(live.at(-1).id, a.id);
  assert.equal(live.at(-1).live.windows.length, 2);
  assert.ok(log.some((e) => e.kind === 'open' && e.app === 'chrome' && e.hot), 'new window during a clue is flagged hot');
  assert.ok(log.some((e) => e.kind === 'blur'));
  assert.equal(b.inbox.filter((m) => m.t.startsWith('ac.')).length, 0, 'players never receive anti-cheat data');
  assert.equal((await b.req('ac.get')).error, 'forbidden');
  const snap = await mod.req('ac.get');
  assert.ok(snap.log.length >= 3);
});

test('connection: reconnect with token resumes the seat, signaling is relayed', async (t) => {
  const { mod, a, b } = await setup(t);
  b.ws.send(JSON.stringify({ t: 'rtc.signal', to: a.id, data: { sdp: 'x' } }));
  await sleep(30);
  assert.deepEqual(a.inbox.find((m) => m.t === 'rtc.signal'), { t: 'rtc.signal', from: b.id, data: { sdp: 'x' } });

  const oldId = a.id;
  a.close();
  await sleep(50);
  assert.equal(mod.state.lobby.members.find((m) => m.id === oldId).connected, false);
  const hello = await a.connect(a.token);
  assert.equal(hello.id, oldId);
  assert.equal(hello.lobby, mod.state.lobby.code);
  await sleep(50);
  assert.equal(mod.state.lobby.members.find((m) => m.id === oldId).connected, true);
  assert.equal(a.state.you.role, 'player');

  // moderator can hand over and kick
  assert.equal((await mod.req('lobby.transferMod', { id: a.id })).ok, true);
  await sleep(30);
  assert.equal(a.state.you.role, 'mod');
  assert.equal(mod.state.you.role, 'player');
  assert.equal((await a.req('lobby.kick', { id: b.id })).ok, true);
  await sleep(30);
  assert.ok(b.inbox.some((m) => m.t === 'lobby.closed' && m.reason === 'kicked'));
  assert.equal(a.state.lobby.members.length, 3);
});

test('server password and protocol check', async (t) => {
  const app = createServer({ webDir: '/nonexistent', password: 'geheim' });
  const addr = await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
  await new Promise((r) => ws.once('open', r));
  const ask = (data) => new Promise((resolve) => {
    ws.once('message', (raw) => resolve(JSON.parse(raw.toString())));
    ws.send(JSON.stringify(data));
  });
  assert.equal((await ask({ t: 'hello', rid: 1, name: 'X', protocol: 1 })).error, 'auth');
  assert.equal((await ask({ t: 'hello', rid: 2, name: 'X', protocol: 99, password: 'geheim' })).error, 'version');
  assert.equal((await ask({ t: 'hello', rid: 3, name: 'X', protocol: 1, password: 'geheim' })).ok, true);
  ws.close();
  const info = await (await fetch(`http://127.0.0.1:${addr.port}/api/info`)).json();
  assert.equal(info.needsPassword, true);
});

test('chooser answers: the picking team answers first, then the others may steal, then it rotates', async (t) => {
  const { mod, a, b, c } = await setup(t, { rounds: 1, cols: 3, dailyDoubles: false, final: false, buzzMode: 'instant', buzzTime: 0, answerMode: 'chooser' });
  const team = await a.req('team.create', { name: 'Team A' });
  await b.req('team.join', { teamId: team.teamId });
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  const teamEnt = `t_${team.teamId}`;
  const soloEnt = `p_${c.id}`;
  const order = mod.state.lobby.entities.map((e) => e.id);
  assert.deepEqual(order, [teamEnt, soloEnt], 'teams come first, then solo players');
  // make the team the chooser
  await mod.do('setChooser', { ent: teamEnt });
  await sleep(30);
  assert.equal((await c.do('pick', { c: 0, r: 0 })).error, 'not_chooser');
  assert.equal((await a.do('pick', { c: 0, r: 0 })).ok, true);
  await sleep(50);

  // no buzzer race: the team answers right away, everybody in the team is an answerer
  assert.equal(mod.game.phase, 'answering');
  assert.equal(mod.game.cur.teamAnswer, true);
  assert.equal(mod.game.cur.answerEnt, teamEnt);
  assert.deepEqual([...mod.game.cur.answerers].sort(), [a.id, b.id].sort());
  assert.equal(mod.game.cur.answerers[0], a.id, 'the captain comes first');
  assert.equal((await c.do('buzz')).error, 'phase', 'the others cannot buzz during the team answer');

  // wrong: the team loses points, is locked, the others may steal
  await mod.do('judge', { correct: false });
  await sleep(30);
  assert.equal(mod.game.scores[teamEnt], -100);
  assert.equal(mod.game.phase, 'buzz_open');
  assert.equal(mod.game.cur.teamAnswer, false);
  assert.equal((await a.do('buzz')).error, 'locked');
  assert.equal((await b.do('buzz')).error, 'locked');
  assert.equal((await c.do('buzz')).ok, true);
  await sleep(150);
  assert.equal(mod.game.phase, 'answering');
  assert.equal(mod.game.cur.buzzer, c.id);
  await mod.do('judge', { correct: true });
  await sleep(30);
  assert.equal(mod.game.scores[soloEnt], 100);
  assert.equal(mod.game.phase, 'reveal');
  assert.equal(a.game.cur.a, 'Antwort 0-0');

  // the turn goes on to the next in line, not to the one who stole
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.chooser, soloEnt, 'after the team comes the solo player');
  assert.equal((await c.do('pick', { c: 1, r: 1 })).ok, true);
  await sleep(50);
  assert.equal(mod.game.cur.answerEnt, soloEnt);
  assert.deepEqual(mod.game.cur.answerers, [c.id]);
  await mod.do('judge', { correct: true });
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.chooser, teamEnt, 'and then it is the team again');
  assert.equal(mod.game.scores[soloEnt], 300);
});

test('chooser answers: no stealing when rebuzz is off, and the manual release still works', async (t) => {
  const { mod, a, c } = await setup(t, { rounds: 1, cols: 3, dailyDoubles: false, final: false, buzzMode: 'manual', buzzTime: 0, rebuzz: false, answerMode: 'chooser' });
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  const chooser = mod.game.chooser;
  const pickerClient = [a, c].find((x) => `p_${x.id}` === chooser) ?? a;
  const picker = [a, c].find((x) => `p_${x.id}` === chooser) ? pickerClient : null;
  if (!picker) {
    // the random start chooser was somebody else: hand the turn to a player explicitly
    await mod.do('setChooser', { ent: `p_${a.id}` });
    await sleep(30);
  }
  const who = picker ?? a;
  const ent = `p_${who.id}`;
  assert.equal((await who.do('pick', { c: 0, r: 1 })).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'clue', 'in manual mode the moderator reads first');
  assert.equal(mod.game.cur.turnEnt, ent);
  const other = [a, c].find((x) => x !== who);
  assert.equal((await other.do('buzz')).error, 'not_your_turn');
  assert.equal((await mod.do('openBuzz')).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'answering');
  assert.equal(mod.game.cur.answerers[0], who.id);
  await mod.do('judge', { correct: false });
  await sleep(30);
  assert.equal(mod.game.phase, 'reveal', 'without rebuzz a wrong answer ends the clue');
  assert.equal(mod.game.scores[ent], -200);
  await mod.do('next');
  await sleep(30);
  assert.notEqual(mod.game.chooser, ent, 'the turn moved on');
});

// ---------- Der Dümmste fliegt ----------

const ELIM = { rounds: 1, cols: 3, dailyDoubles: false, final: true, buzzMode: 'instant', buzzTime: 0, answerMode: 'chooser', rebuzz: false, elimination: true, elimStyle: 'points', elimEvery: 3 };

/** Plays one clue: the chooser answers, the moderator judges, then "next". */
async function playClue(mod, chooserClient, cell, correct) {
  assert.equal((await chooserClient.do('pick', { c: cell[0], r: cell[1] })).ok, true);
  await sleep(40);
  assert.equal(mod.game.phase, 'answering');
  assert.equal((await mod.do('judge', { correct })).ok, true);
  await sleep(30);
  if (mod.game.phase === 'buzz_open') {
    // stealing is allowed: nobody steals here, the moderator closes the clue
    assert.equal((await mod.do('reveal')).ok, true);
    await sleep(30);
  }
  assert.equal(mod.game.phase, 'reveal');
  assert.equal((await mod.do('next')).ok, true);
  await sleep(30);
}

/** Anna +100, Ben -200, Cem -100: after three clues Ben is the dumbest and leaves. */
async function toFirstElimination(t, settings = {}) {
  const env = await setup(t, { ...ELIM, ...settings });
  const { mod, a, b, c } = env;
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  assert.deepEqual(mod.state.lobby.entities.map((e) => e.id), [`p_${a.id}`, `p_${b.id}`, `p_${c.id}`]);
  await mod.do('setChooser', { ent: `p_${a.id}` });
  await sleep(20);
  await playClue(mod, a, [0, 0], true); // Anna +100
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.chooser, `p_${b.id}`);
  await playClue(mod, b, [0, 1], false); // Ben -200
  await playClue(mod, c, [1, 0], false); // Cem -100
  return env;
}

test('elimination: the entity with the fewest points leaves, the game goes on without it', async (t) => {
  const { mod, a, b, c } = await toFirstElimination(t);
  const ben = `p_${b.id}`;
  assert.equal(mod.game.phase, 'elim', 'after three clues somebody has to go');
  assert.deepEqual(mod.game.elim.out, [ben]);
  assert.equal(mod.game.elim.last.victim, ben);
  assert.equal(mod.game.hasFinal, false, 'no final in this mode');
  assert.deepEqual([mod.game.scores[`p_${a.id}`], mod.game.scores[ben], mod.game.scores[`p_${c.id}`]], [100, -200, -100]);
  // everybody sees the same, the answer of the next clue is still hidden
  assert.equal(a.game.phase, 'elim');
  assert.equal(b.game.elim.out.includes(ben), true);

  // only the moderator moves on
  assert.equal((await a.do('next')).error, 'role');
  assert.equal((await mod.do('next')).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.elim.last, null);
  assert.equal(mod.game.chooser, `p_${a.id}`, 'the rotation goes on with Anna');

  // Ben may neither pick nor be chosen by the moderator
  assert.equal((await b.do('pick', { c: 2, r: 0 })).error, 'not_chooser');
  assert.equal((await mod.do('setChooser', { ent: ben })).error, 'entity');

  // Anna and Cem alternate, Ben is skipped
  await playClue(mod, a, [1, 1], false); // Anna -100 (200)
  assert.equal(mod.game.chooser, `p_${c.id}`, 'Ben is skipped in the rotation');
  await playClue(mod, c, [2, 0], true); // Cem +100
  assert.equal(mod.game.chooser, `p_${a.id}`);
  assert.equal(mod.game.phase, 'board');
  await playClue(mod, a, [2, 1], false); // Anna -200 -> -300... wait: 100 - 200 - 200 = -300
  assert.equal(mod.game.phase, 'elim');
  assert.equal(mod.game.elim.last.victim, `p_${a.id}`, 'Anna has the fewest points now');
  assert.deepEqual(mod.game.elim.out, [ben, `p_${a.id}`]);
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'ended', 'one entity is left, so the game is over');
  assert.equal(mod.game.elim.out.length, 2);
});

test('elimination: nobody who is out can buzz, not even to steal', async (t) => {
  const { mod, a, b, c } = await toFirstElimination(t, { rebuzz: true });
  await mod.do('next');
  await sleep(30);
  // Anna answers wrong, the others may steal, but Ben is out
  assert.equal((await a.do('pick', { c: 1, r: 1 })).ok, true);
  await sleep(40);
  await mod.do('judge', { correct: false });
  await sleep(30);
  assert.equal(mod.game.phase, 'buzz_open');
  assert.equal((await b.do('buzz')).error, 'eliminated');
  assert.equal((await c.do('buzz')).ok, true);
  await sleep(150);
  assert.equal(mod.game.cur.buzzer, c.id);
});

test('elimination: equal points and equal answers mean nobody leaves, one more clue decides', async (t) => {
  const env = await setup(t, ELIM);
  const { mod, a, b, c } = env;
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  await mod.do('setChooser', { ent: `p_${a.id}` });
  await sleep(20);
  await playClue(mod, a, [0, 0], true);
  await playClue(mod, b, [0, 1], true);
  // the last clue of the block: everybody has exactly one right answer, but different points
  await playClue(mod, c, [1, 0], true);
  // Anna 100, Ben 200, Cem 100: Anna and Cem are level on points and answers -> nobody leaves
  assert.equal(mod.game.phase, 'elim');
  assert.equal(mod.game.elim.last.victim, null);
  assert.deepEqual([...mod.game.elim.last.tie].sort(), [`p_${a.id}`, `p_${c.id}`].sort());
  assert.deepEqual(mod.game.elim.out, []);
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.elim.left, 1, 'the very next clue decides');
  // Anna is up again: a wrong answer makes her the dumbest
  assert.equal(mod.game.chooser, `p_${a.id}`);
  await playClue(mod, a, [1, 1], false);
  assert.equal(mod.game.phase, 'elim');
  assert.equal(mod.game.elim.last.victim, `p_${a.id}`);
});

test('elimination: undo takes an elimination back', async (t) => {
  const { mod, b } = await toFirstElimination(t);
  assert.equal(mod.game.phase, 'elim');
  assert.equal((await mod.do('undo')).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'reveal');
  assert.deepEqual(mod.game.elim.out, []);
  assert.equal(mod.game.elim.left, 1, 'two clues of the block are counted again');
  // playing on brings the same result
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'elim');
  assert.deepEqual(mod.game.elim.out, [`p_${b.id}`]);
});

test('elimination: a latecomer promoted to player only watches, and at least two are needed', async (t) => {
  const { mod, a, b, c, app, code } = await toFirstElimination(t);
  const d = new Client(mod.port, 'Dora');
  await d.connect();
  assert.equal((await d.req('lobby.join', { code })).ok, true);
  await sleep(30);
  assert.equal(mod.state.lobby.members.find((m) => m.id === d.id).role, 'spectator');
  assert.equal((await mod.req('lobby.role', { id: d.id, role: 'player' })).ok, true);
  await sleep(30);
  assert.equal(mod.game.elim.out.includes(`p_${d.id}`), true, 'she is out from the start');
  assert.equal((await d.do('buzz')).error, 'eliminated');
  assert.equal(mod.game.elim.out.length, 2);

  // a lobby with a single player cannot start the mode
  const solo = new Client(mod.port, 'Mod2');
  const lone = new Client(mod.port, 'Lena');
  await solo.connect();
  await lone.connect();
  const created = await solo.req('lobby.create', { name: 'Zu klein', public: false, settings: ELIM });
  assert.equal((await lone.req('lobby.join', { code: created.code })).ok, true);
  await sleep(30);
  assert.equal((await solo.req('game.start', { board: makeBoard() })).error, 'elim_min');
  // the server only stops once every connection is closed
  for (const cl of [d, solo, lone]) cl.close();
  void app; void a; void c;
});

test('elimination: the automatic pace fits the number of clues and settings are checked', async (t) => {
  const { mod } = await setup(t, { ...ELIM, elimEvery: 0, cols: 3 });
  // settings are cleaned up: a number is capped, something that is not a boolean is ignored
  assert.equal((await mod.req('lobby.settings', { settings: { elimEvery: 99, elimination: 'ja' } })).ok, true);
  await sleep(30);
  assert.equal(mod.state.lobby.settings.elimEvery, 10, '99 is capped at 10');
  assert.equal(mod.state.lobby.settings.elimination, true, 'a text does not switch the mode off');
  assert.equal((await mod.req('lobby.settings', { settings: { elimEvery: 0 } })).ok, true);
  await mod.req('game.start', { board: makeBoard(1, 3) });
  await sleep(30);
  // 15 clues, 3 entities: floor(15 / 2) = 7, capped at 6
  assert.equal(mod.game.elim.every, 6);
  assert.equal(mod.game.elim.left, 6);
});

test('elimination: a daily double works and counts as a clue', async (t) => {
  const { mod, a, b, c } = await setup(t, { ...ELIM, dailyDoubles: true, elimEvery: 2 });
  const board = makeBoard();
  await mod.req('game.start', { board });
  await sleep(30);
  // find the daily double the server placed (only the moderator sees it)
  const dd = mod.game.board.flatMap((cat, ci) => cat.clues.map((k, ri) => ({ ci, ri, dd: k.dd }))).find((x) => x.dd);
  assert.ok(dd, 'there is one daily double in a one round game');
  await mod.do('setChooser', { ent: `p_${a.id}` });
  await sleep(20);
  assert.equal((await a.do('pick', { c: dd.ci, r: dd.ri })).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'dd_wager');
  assert.equal((await b.do('wager', { amount: 200 })).error, 'not_yours');
  assert.equal((await a.do('wager', { amount: 200 })).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'dd_answer');
  await mod.do('judge', { correct: false });
  await sleep(30);
  assert.equal(mod.game.scores[`p_${a.id}`], -200);
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'board', 'the first clue of two is done');
  assert.equal(mod.game.chooser, `p_${b.id}`);
  // second clue: Ben answers right, so Anna (-200) has the fewest points and leaves
  const other = mod.game.board.flatMap((cat, ci) => cat.clues.map((k, ri) => ({ ci, ri, used: k.used, dd: k.dd }))).find((x) => !x.used && !x.dd);
  await playClue(mod, b, [other.ci, other.ri], true);
  assert.equal(mod.game.phase, 'elim');
  assert.equal(mod.game.elim.last.victim, `p_${a.id}`);
  void c;
});

// ---------- Leben (Schmobin-Stil) ----------

const LIVES = { rounds: 1, cols: 3, dailyDoubles: false, final: true, buzzMode: 'instant', buzzTime: 0, answerMode: 'buzzer', rebuzz: true, elimination: true, elimStyle: 'lives', lives: 2 };

test('lives: everybody answers in turn, a wrong answer costs a life, no life left means out', async (t) => {
  const { mod, a, b, c } = await setup(t, LIVES);
  const [A, B, C] = [`p_${a.id}`, `p_${b.id}`, `p_${c.id}`];
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  assert.deepEqual(mod.game.lives, { [A]: 2, [B]: 2, [C]: 2 }, 'two lives each');
  assert.equal(mod.game.answerMode, 'chooser', 'the lives style always lets the chooser answer');
  assert.equal(mod.game.hasFinal, false);
  await mod.do('setChooser', { ent: A });
  await sleep(20);

  // 1: Anna answers wrong -> one life less, and nobody may steal even though rebuzz was switched on
  assert.equal((await a.do('pick', { c: 0, r: 0 })).ok, true);
  await sleep(40);
  await mod.do('judge', { correct: false });
  await sleep(30);
  assert.equal(mod.game.phase, 'reveal', 'no stealing in this style');
  assert.equal(mod.game.lives[A], 1);
  assert.equal(mod.game.cur.lifeLost, A);
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.chooser, B, 'strictly in turn');
  await playClue(mod, b, [0, 1], false); // Ben 1 life left
  await playClue(mod, c, [1, 0], true); //  Cem right, still two lives
  assert.equal(mod.game.chooser, A);
  assert.deepEqual(mod.game.lives, { [A]: 1, [B]: 1, [C]: 2 });
  assert.equal(mod.game.elim.round, 1);

  // 4: Anna's second clue, wrong again: her last life is gone, she leaves once the clue is closed
  assert.equal((await a.do('pick', { c: 1, r: 1 })).ok, true);
  await sleep(40);
  await mod.do('judge', { correct: false });
  await sleep(30);
  assert.equal(mod.game.lives[A], 0);
  assert.deepEqual(mod.game.elim.out, [], 'still on the board of the reveal screen');
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'elim');
  assert.deepEqual(mod.game.elim.out, [A]);
  assert.deepEqual(mod.game.elim.last.out, [A]);
  assert.equal(mod.game.elim.last.roundDone, false, 'Ben and Cem have not had their second clue yet');
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.chooser, B, 'the order goes on without Anna');
  assert.equal((await a.do('pick', { c: 2, r: 0 })).error, 'not_chooser');

  // Ben and Cem answer their second clue: the round is over, the screen says so and nobody leaves
  await playClue(mod, b, [2, 0], true);
  assert.equal(mod.game.chooser, C);
  assert.equal(mod.game.phase, 'board');
  assert.equal((await c.do('pick', { c: 2, r: 1 })).ok, true);
  await sleep(40);
  await mod.do('judge', { correct: false });
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'elim');
  assert.equal(mod.game.elim.last.roundDone, true);
  assert.deepEqual(mod.game.elim.last.out, []);
  assert.equal(mod.game.elim.round, 2, 'round two begins');
  assert.deepEqual(mod.game.elim.asked, {}, 'everybody starts with zero clues again');
  assert.equal(mod.game.lives[C], 1);
  await mod.do('next');
  await sleep(30);

  // round two: Ben (1 life) answers wrong and is out, Cem stays as the only one: game over
  assert.equal(mod.game.chooser, B);
  assert.equal((await b.do('pick', { c: 0, r: 2 })).ok, true);
  await sleep(40);
  await mod.do('judge', { correct: false });
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'elim');
  assert.deepEqual(mod.game.elim.out, [A, B]);
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'ended', 'only Cem is left');
});

test('lives: undo, daily double, moderator correction and settings', async (t) => {
  const { mod, a, b } = await setup(t, { ...LIVES, dailyDoubles: true, lives: 1 });
  const [A, B] = [`p_${a.id}`, `p_${b.id}`];
  assert.equal((await mod.req('lobby.settings', { settings: { lives: 99 } })).ok, true);
  await sleep(20);
  assert.equal(mod.state.lobby.settings.lives, 5, 'capped at 5');
  assert.equal((await mod.req('lobby.settings', { settings: { lives: 0 } })).ok, true);
  await sleep(20);
  assert.equal(mod.state.lobby.settings.lives, 1, 'at least one life');
  assert.equal((await mod.req('lobby.settings', { settings: { elimStyle: 'quatsch' } })).ok, true);
  await sleep(20);
  assert.equal(mod.state.lobby.settings.elimStyle, 'lives', 'an unknown style is ignored');

  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  assert.deepEqual(mod.game.lives[A], 1);
  assert.equal((await a.do('adjustLives', { ent: A, delta: 1 })).error, 'role', 'only the moderator corrects lives');
  assert.equal((await mod.do('adjustLives', { ent: A, delta: 2 })).ok, true);
  assert.equal((await mod.do('adjustLives', { ent: 'x_gibt_es_nicht', delta: 1 })).error, 'entity');
  await sleep(20);
  assert.equal(mod.game.lives[A], 3);
  await mod.do('undo');
  await sleep(20);
  assert.equal(mod.game.lives[A], 1, 'undo takes the correction back');

  // daily double: a wrong answer costs a life too
  const dd = mod.game.board.flatMap((cat, ci) => cat.clues.map((k, ri) => ({ ci, ri, dd: k.dd }))).find((x) => x.dd);
  await mod.do('setChooser', { ent: B });
  await sleep(20);
  assert.equal((await b.do('pick', { c: dd.ci, r: dd.ri })).ok, true);
  await sleep(30);
  assert.equal((await b.do('wager', { amount: 100 })).ok, true);
  await sleep(30);
  await mod.do('judge', { correct: false });
  await sleep(30);
  assert.equal(mod.game.lives[B], 0);
  // undo gives the life back
  await mod.do('undo');
  await sleep(30);
  assert.equal(mod.game.lives[B], 1);
  assert.equal(mod.game.phase, 'dd_answer');
  await mod.do('judge', { correct: false });
  await mod.do('next');
  await sleep(30);
  assert.deepEqual(mod.game.elim.out, [B], 'the only life is gone after the wrong answer');
});

// ---------- Abstimmung ----------

const VOTE = { ...LIVES, elimStyle: 'vote', lives: 1 };

test('vote: after two clues each the players vote, the most votes loses a life', async (t) => {
  const { mod, a, b, c } = await setup(t, VOTE);
  const [A, B, C] = [`p_${a.id}`, `p_${b.id}`, `p_${c.id}`];
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  assert.equal(mod.game.elim.style, 'vote');
  await mod.do('setChooser', { ent: A });
  await sleep(20);

  // round one, strictly in turn: A B C A B C. Anna 300, Ben -300, Cem -100
  const cells = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]];
  const judged = [true, false, true, true, false, false];
  const clients = [a, b, c, a, b, c];
  for (let i = 0; i < 6; i++) {
    assert.equal(mod.game.phase, 'board', `clue ${i + 1} starts on the board`);
    assert.equal(mod.game.chooser, [A, B, C][i % 3], 'the order never changes');
    await playClue(mod, clients[i], cells[i], judged[i]);
    // a wrong answer costs no life in this style
    assert.equal(mod.game.lives[B], 1);
  }
  assert.equal(mod.game.phase, 'vote');
  assert.deepEqual([...mod.game.vote.eligible].sort(), [a.id, b.id, c.id].sort());
  assert.deepEqual(mod.game.vote.voted, []);
  assert.equal(mod.game.vote.log.length, 6, 'everybody can see what was asked this round');
  assert.equal(mod.game.vote.log.filter((x) => x.correct).length, 3);

  // voting rules
  assert.equal((await a.do('vote', { ent: A })).error, 'self', 'nobody votes for themselves');
  assert.equal((await a.do('vote', { ent: 'p_gibt_es_nicht' })).error, 'entity');
  assert.equal((await mod.do('vote', { ent: B })).error, 'role', 'the moderator does not vote');
  assert.equal((await a.do('vote', { ent: B })).ok, true);
  assert.equal((await b.do('vote', { ent: C })).ok, true);
  assert.equal((await c.do('vote', { ent: A })).ok, true);
  assert.equal((await c.do('vote', { ent: B })).ok, true, 'a vote can be changed until the moderator closes');
  await sleep(40);
  assert.equal(c.game.vote.mine, B);
  assert.equal(a.game.vote.mine, B);
  assert.equal(b.game.vote.mine, C);
  assert.equal(a.game.vote.voted.length, 3);
  assert.equal(a.game.vote.counts, undefined, 'the count stays secret');
  assert.equal(a.game.cur, null);
  assert.equal((await a.do('closeVote')).error, 'role');
  assert.equal(mod.game.phase, 'vote', 'it only ends when the moderator says so');

  assert.equal((await mod.do('closeVote')).ok, true);
  await sleep(40);
  assert.equal(mod.game.phase, 'elim');
  const last = mod.game.elim.last;
  assert.equal(last.style, 'vote');
  assert.deepEqual(last.counts, { [B]: 2, [C]: 1 });
  assert.deepEqual(last.losers, [B]);
  assert.equal(last.draw, false);
  assert.deepEqual(last.out, [B], 'Ben had one life and is out');
  assert.equal(mod.game.lives[B], 0);
  assert.deepEqual(last.cast, { [a.id]: B, [b.id]: C, [c.id]: B }, 'everybody sees who voted for whom');
  assert.equal((await b.do('vote', { ent: A })).error, 'phase');
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'board');
  assert.equal(mod.game.elim.round, 2);
  assert.deepEqual(mod.game.elim.asked, {});
  assert.equal(mod.game.chooser, A, 'the order goes on with Anna, Ben is skipped');

  // round two with Anna and Cem: only they vote, each for the other, a draw is decided by the points
  await playClue(mod, a, [0, 2], true);
  await playClue(mod, c, [1, 2], false);
  await playClue(mod, a, [2, 2], true);
  await playClue(mod, c, [0, 3], false);
  assert.equal(mod.game.phase, 'vote');
  assert.deepEqual([...mod.game.vote.eligible].sort(), [a.id, c.id].sort(), 'Ben is out and does not vote');
  assert.equal((await b.do('vote', { ent: A })).error, 'eliminated');
  assert.equal((await a.do('vote', { ent: B })).error, 'entity', 'nobody votes for someone who is out');
  await a.do('vote', { ent: C });
  await c.do('vote', { ent: A });
  await mod.do('closeVote');
  await sleep(40);
  assert.deepEqual(mod.game.elim.last.losers, [C], 'one vote each, so Cem with fewer points loses');
  assert.equal(mod.game.elim.last.draw, false);
  assert.deepEqual(mod.game.elim.out, [B, C]);
  await mod.do('next');
  await sleep(30);
  assert.equal(mod.game.phase, 'ended', 'Anna is the last one');
});

test('vote: undo, nobody voted, and a draw that cannot be decided', async (t) => {
  const { mod, a, b, c } = await setup(t, { ...VOTE, lives: 2 });
  const [A, B, C] = [`p_${a.id}`, `p_${b.id}`, `p_${c.id}`];
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  await mod.do('setChooser', { ent: A });
  await sleep(20);
  // everybody answers right, so all have the same points
  const cells = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]];
  const clients = [a, b, c, a, b, c];
  for (let i = 0; i < 6; i++) await playClue(mod, clients[i], [cells[i][0], cells[i][1] === 1 && i % 3 === 0 ? 0 : cells[i][1]].map((x, k) => (k === 1 ? [0, 1, 0, 1, 0, 1][i] : x)), true);
  assert.equal(mod.game.phase, 'vote');

  // nobody voted: nobody loses a life
  assert.equal((await mod.do('closeVote')).ok, true);
  await sleep(30);
  assert.deepEqual(mod.game.elim.last.losers, []);
  assert.deepEqual(mod.game.lives, { [A]: 2, [B]: 2, [C]: 2 });
  // undo goes back to the vote with the votes kept
  await a.do('vote', { ent: B });
  assert.equal((await mod.do('undo')).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'vote');
  assert.equal(mod.game.vote.voted.length, 0, 'the vote was empty when it was closed');

  // a three way draw with equal points: everybody with the most votes loses a life
  await a.do('vote', { ent: B });
  await b.do('vote', { ent: C });
  await c.do('vote', { ent: A });
  await mod.do('closeVote');
  await sleep(30);
  assert.equal(mod.game.elim.last.draw, true);
  assert.deepEqual([...mod.game.elim.last.losers].sort(), [A, B, C].sort());
  assert.deepEqual(mod.game.lives, { [A]: 1, [B]: 1, [C]: 1 });
  assert.equal((await mod.do('undo')).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'vote');
  assert.deepEqual(mod.game.lives, { [A]: 2, [B]: 2, [C]: 2 }, 'undo gives the lives back');
  assert.equal(mod.game.vote.voted.length, 3, 'and keeps the votes');
});

// ---------- getippte Antworten ----------

const TYPED = { rounds: 1, cols: 3, dailyDoubles: false, final: false, buzzMode: 'instant', buzzTime: 0, answerMode: 'chooser', rebuzz: true, typedAnswers: true };

test('typed answers: the answering team types, the moderator sees it, the others only after the judgement', async (t) => {
  const { mod, a, b, c } = await setup(t, TYPED);
  const team = await a.req('team.create', { name: 'Team A' });
  await b.req('team.join', { teamId: team.teamId });
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  const teamEnt = `t_${team.teamId}`;
  await mod.do('setChooser', { ent: teamEnt });
  await sleep(20);
  assert.equal((await a.do('answer', { text: 'zu früh' })).error, 'phase', 'before the clue nothing can be typed');
  await a.do('pick', { c: 0, r: 0 });
  await sleep(40);
  assert.equal(mod.game.phase, 'answering');

  assert.equal((await c.do('answer', { text: 'Rom' })).error, 'not_yours', 'only the answering team types');
  assert.equal((await a.do('answer', { text: '   ' })).error, 'empty');
  assert.equal((await mod.do('answer', { text: 'Rom' })).error, 'role');
  assert.equal((await a.do('answer', { text: 'Rom' })).ok, true);
  await sleep(40);
  assert.equal(mod.game.cur.typed.text, 'Rom');
  assert.equal(mod.game.cur.typed.by, a.id);
  assert.equal(b.game.cur.typed.text, 'Rom', 'a teammate sees it too');
  assert.equal(c.game.cur.typed, null, 'the others do not see the text yet');
  assert.equal(c.game.cur.typedSent, true, 'but they see that an answer came in');

  assert.equal((await b.do('answer', { text: 'Roma' })).ok, true, 'a teammate may change it, the last one counts');
  await sleep(30);
  assert.equal(mod.game.cur.typed.text, 'Roma');
  assert.equal(mod.game.cur.typed.by, b.id);
  assert.equal((await a.do('answer', { text: 'x'.repeat(300) })).ok, true);
  await sleep(30);
  assert.equal(mod.game.cur.typed.text.length, 200, 'long answers are cut');
  await b.do('answer', { text: 'Roma' });

  // wrong: the answer is kept with the attempt, the next one starts empty
  await mod.do('judge', { correct: false });
  await sleep(40);
  assert.equal(mod.game.phase, 'buzz_open');
  assert.equal(mod.game.cur.typed, null);
  assert.equal(c.game.cur.attempts[0].text, 'Roma', 'a judged answer is public');
  assert.equal((await c.do('answer', { text: 'zu früh' })).error, 'phase');
  await c.do('buzz');
  await sleep(150);
  assert.equal(mod.game.phase, 'answering');
  assert.equal((await a.do('answer', { text: 'Mailand' })).error, 'not_yours', 'the locked team cannot type any more');
  assert.equal((await c.do('answer', { text: 'Mailand' })).ok, true);
  await sleep(30);
  assert.equal(mod.game.cur.typed.text, 'Mailand');
  assert.equal(a.game.cur.typed, null);
  await mod.do('judge', { correct: true });
  await sleep(40);
  assert.equal(mod.game.phase, 'reveal');
  assert.deepEqual(a.game.cur.attempts.map((x) => x.text), ['Roma', 'Mailand']);
  assert.equal(a.game.cur.typed, null);
});

test('typed answers: off by default, and a daily double can be answered by typing', async (t) => {
  const off = await setup(t, { ...TYPED, typedAnswers: false, dailyDoubles: true });
  await off.mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  assert.equal(off.mod.state.lobby.settings.typedAnswers, false);
  const dd = off.mod.game.board.flatMap((cat, ci) => cat.clues.map((k, ri) => ({ ci, ri, dd: k.dd }))).find((x) => x.dd);
  await off.mod.do('setChooser', { ent: `p_${off.a.id}` });
  await sleep(20);
  await off.a.do('pick', { c: dd.ci, r: dd.ri });
  await sleep(30);
  await off.a.do('wager', { amount: 100 });
  await sleep(30);
  assert.equal(off.mod.game.phase, 'dd_answer');
  assert.equal((await off.a.do('answer', { text: 'Rom' })).error, 'not_typed', 'the switch is off');
});

test('typed answers: daily double with typing switched on', async (t) => {
  const { mod, a, b } = await setup(t, { ...TYPED, dailyDoubles: true });
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  assert.equal(mod.state.lobby.settings.typedAnswers, true);
  const dd = mod.game.board.flatMap((cat, ci) => cat.clues.map((k, ri) => ({ ci, ri, dd: k.dd }))).find((x) => x.dd);
  await mod.do('setChooser', { ent: `p_${a.id}` });
  await sleep(20);
  await a.do('pick', { c: dd.ci, r: dd.ri });
  await sleep(30);
  await a.do('wager', { amount: 100 });
  await sleep(30);
  assert.equal(mod.game.phase, 'dd_answer');
  assert.equal((await b.do('answer', { text: 'Rom' })).error, 'not_yours');
  assert.equal((await a.do('answer', { text: 'Paris' })).ok, true);
  await sleep(30);
  assert.equal(mod.game.cur.typed.text, 'Paris');
  await mod.do('judge', { correct: true });
  await sleep(30);
  assert.equal(a.game.cur.attempts[0].text, 'Paris');
  assert.equal(mod.game.cur.typed, null);
});

test('lives and vote: a new board round does not change the order of turns', async (t) => {
  for (const elimStyle of ['lives', 'vote']) {
    const { mod, a, b, c } = await setup(t, { ...LIVES, elimStyle, rounds: 2, lives: 3 });
    const [A, B, C] = [`p_${a.id}`, `p_${b.id}`, `p_${c.id}`];
    await mod.req('game.start', { board: makeBoard(2, 3) });
    await sleep(30);
    await mod.do('setChooser', { ent: A });
    await sleep(20);
    // Anna gets a lot of points, Ben is last: the usual rule would let Ben open the next round
    await playClue(mod, a, [0, 4], true); // Anna +500
    await playClue(mod, b, [0, 0], false); // Ben -100
    assert.equal(mod.game.chooser, C);
    assert.equal((await mod.do('endRound')).ok, true);
    await sleep(30);
    assert.equal(mod.game.phase, 'round_end');
    assert.equal((await mod.do('next')).ok, true);
    await sleep(30);
    assert.equal(mod.game.phase, 'board');
    assert.equal(mod.game.round, 1, 'second board');
    assert.equal(mod.game.chooser, C, `${elimStyle}: Cem is next in line, not the one with the fewest points`);
    void B;
  }
});

test('typed answers: closing a clue without judging drops the typed answer', async (t) => {
  const { mod, a, c } = await setup(t, TYPED);
  await mod.req('game.start', { board: makeBoard() });
  await sleep(30);
  await mod.do('setChooser', { ent: `p_${a.id}` });
  await sleep(20);
  await a.do('pick', { c: 0, r: 0 });
  await sleep(40);
  assert.equal((await a.do('answer', { text: 'halbe Antwort' })).ok, true);
  await sleep(30);
  assert.equal(mod.game.cur.typed.text, 'halbe Antwort');
  assert.equal((await mod.do('reveal')).ok, true);
  await sleep(30);
  assert.equal(mod.game.phase, 'reveal');
  for (const cl of [mod, a, c]) {
    assert.equal(cl.game.cur.typed, null, 'nobody sees the unjudged answer any more');
    assert.equal(cl.game.cur.typedSent, false);
  }
  assert.deepEqual(a.game.cur.attempts, []);
  assert.equal((await a.do('answer', { text: 'zu spät' })).error, 'phase');
});
