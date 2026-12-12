import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer } from '../src/index.js';
import { elo } from '../src/facematch.js';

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


const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const png = `data:image/png;base64,${PNG}`;
// valid first bytes, the rest is not a real picture (the server only checks the type and the size)
const fake = (magic, size = 200) => Buffer.concat([Buffer.from(magic), Buffer.alloc(size)]).toString('base64');
const jpeg = `data:image/jpeg;base64,${fake([0xff, 0xd8, 0xff, 0xe0])}`;

async function setup(t, settings = { gameType: 'facematch' }) {
  const app = createServer({ webDir: '/nonexistent' });
  const addr = await app.listen(0, '127.0.0.1');
  const mod = new Client(addr.port, 'Mod');
  const a = new Client(addr.port, 'Anna');
  const b = new Client(addr.port, 'Ben');
  const c = new Client(addr.port, 'Cem');
  const all = [mod, a, b, c];
  for (const cl of all) await cl.connect();
  const created = await mod.req('lobby.create', { name: 'Facematch', public: true, settings });
  assert.equal(created.ok, true);
  for (const cl of [a, b, c]) assert.equal((await cl.req('lobby.join', { code: created.code })).ok, true);
  await sleep(30);
  const extra = [];
  const env = { app, mod, a, b, c, port: addr.port, code: created.code, extra, add: (cl) => extra.push(cl) };
  t.after(async () => {
    for (const cl of [...all, ...extra]) cl.close();
    await app.close();
  });
  return env;
}

const fm = (cl, action, data = {}) => cl.req('fm', { action, ...data });

async function addPeople(mod, names) {
  const ids = [];
  for (const name of names) {
    const r = await fm(mod, 'add', { name, img: png });
    assert.equal(r.ok, true, `${name} added`);
    ids.push(r.id);
  }
  await sleep(30);
  return ids;
}

test('facematch: only the moderator sets up, pictures are checked, people are listed without picture data', async (t) => {
  const { mod, a } = await setup(t);
  assert.equal(mod.state.lobby.settings.gameType, 'facematch');
  assert.equal(mod.state.fm.phase, 'setup');
  assert.equal((await fm(a, 'add', { name: 'X', img: png })).error, 'forbidden');
  assert.equal((await fm(mod, 'add', { name: '   ', img: png })).error, 'name');
  assert.equal((await fm(mod, 'add', { name: 'X', img: 'data:text/html;base64,PGI+' })).error, 'image', 'no html');
  assert.equal((await fm(mod, 'add', { name: 'X', img: `data:image/png;base64,${Buffer.from('keine Datei').toString('base64')}` })).error, 'image', 'the bytes must be a picture');
  assert.equal((await fm(mod, 'add', { name: 'X', img: 'kein bild' })).error, 'image');
  assert.equal((await fm(mod, 'add', { name: 'X', img: `data:image/png;base64,${fake([0x89, 0x50, 0x4e, 0x47], 460 * 1024)}` })).error, 'image_big');
  assert.equal((await fm(mod, 'add', { name: 'Gif', img: `data:image/gif;base64,${fake([0x47, 0x49, 0x46, 0x38])}` })).ok, true);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(40)]).toString('base64');
  assert.equal((await fm(mod, 'add', { name: 'Webp', img: `data:image/webp;base64,${webp}` })).ok, true);
  const longName = 'N'.repeat(100);
  const r = await fm(mod, 'add', { name: longName, img: jpeg });
  assert.equal(r.ok, true);
  await sleep(30);
  assert.deepEqual(mod.state.fm.people.map((p) => p.name), ['Gif', 'Webp', 'N'.repeat(40)], 'names are cut at 40 characters');
  const json = JSON.stringify(mod.state);
  assert.equal(json.includes('base64'), false, 'the state never carries picture data');
  assert.equal(a.state.fm.people.length, 3, 'players see the list');
  assert.equal((await fm(a, 'remove', { id: r.id })).error, 'forbidden');
  assert.equal((await fm(mod, 'remove', { id: 'gibt-es-nicht' })).error, 'person');
  assert.equal((await fm(mod, 'remove', { id: r.id })).ok, true);
  await sleep(30);
  assert.equal(mod.state.fm.people.length, 2);
  // at most 30
  for (let i = 0; i < 28; i++) assert.equal((await fm(mod, 'add', { name: `P${i}`, img: png })).ok, true);
  assert.equal((await fm(mod, 'add', { name: 'zu viel', img: png })).error, 'full');
});

test('facematch: a picture is only served with the key of the lobby', async (t) => {
  const { mod, a, port, code } = await setup(t);
  const [id] = await addPeople(mod, ['Anna']);
  const key = a.state.fm.key;
  assert.ok(key && key.length >= 10);
  const base = `http://127.0.0.1:${port}/fm/${code}/${id}`;
  const ok = await fetch(`${base}?k=${key}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/png');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), Buffer.from(PNG, 'base64'));
  assert.equal((await fetch(base)).status, 404, 'no key');
  assert.equal((await fetch(`${base}?k=falsch`)).status, 404, 'wrong key');
  assert.equal((await fetch(`http://127.0.0.1:${port}/fm/ZZZZZ/${id}?k=${key}`)).status, 404, 'other lobby');
  assert.equal((await fetch(`http://127.0.0.1:${port}/fm/${code}/gibtsnicht?k=${key}`)).status, 404);
  await fm(mod, 'remove', { id });
  assert.equal((await fetch(`${base}?k=${key}`)).status, 404, 'gone after removing');
});

test('facematch: voting rules, secret ballots, the moderator shows the result', async (t) => {
  const { mod, a, b, c, port, code, add } = await setup(t);
  assert.equal((await fm(mod, 'start')).error, 'too_few');
  const ids = await addPeople(mod, ['Anna', 'Ben', 'Cem', 'Dora']);
  assert.equal((await fm(a, 'start')).error, 'forbidden');
  assert.equal((await fm(a, 'vote', { w: ids[0], l: ids[1] })).error, 'phase', 'not before the start');
  assert.equal((await fm(mod, 'start')).ok, true);
  await sleep(30);
  assert.equal(mod.state.fm.phase, 'voting');
  assert.equal(mod.state.fm.rounds, 6, '4 people have 6 pairs');
  assert.equal((await fm(mod, 'add', { name: 'zu spät', img: png })).error, 'phase');
  assert.equal((await mod.req('lobby.settings', { settings: { gameType: 'quiz' } })).error, 'in_game', 'no switching in the middle');
  assert.equal((await mod.req('game.start', { board: { rounds: [] } })).error, 'wrong_game');

  // rules for a vote
  assert.equal((await fm(a, 'vote', { w: ids[0], l: ids[0] })).error, 'person');
  assert.equal((await fm(a, 'vote', { w: ids[0], l: 'x' })).error, 'person');
  const spectator = new Client(mod.port, 'Gast');
  add(spectator);
  await spectator.connect();
  assert.equal((await spectator.req('lobby.join', { code, role: 'spectator' })).ok, true);
  assert.equal((await fm(spectator, 'vote', { w: ids[0], l: ids[1] })).error, 'role', 'spectators only watch');

  // everybody (players and the moderator) votes all 6 pairs; Anna beats everybody, then Ben, then Cem
  const pairs = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  for (const voter of [a, b, c, mod]) {
    for (const [x, y] of pairs) assert.equal((await fm(voter, 'vote', { w: ids[x], l: ids[y] })).ok, true);
  }
  assert.equal((await fm(a, 'vote', { w: ids[1], l: ids[0] })).error, 'done', 'a full ballot is closed');
  const d = new Client(port, 'Dora');
  add(d);
  await d.connect();
  assert.equal((await d.req('lobby.join', { code })).ok, true);
  assert.equal((await fm(d, 'vote', { w: ids[0], l: ids[1] })).ok, true);
  assert.equal((await fm(d, 'vote', { w: ids[1], l: ids[0] })).error, 'dup', 'the same pair is not asked twice');
  assert.equal((await fm(d, 'vote', { w: ids[2], l: ids[3] })).ok, true);
  await sleep(40);

  // secrecy
  assert.equal(a.state.fm.mine.length, 6);
  assert.equal(d.state.fm.mine.length, 2);
  assert.equal(a.state.fm.results, null);
  assert.equal(a.state.fm.progress, undefined, 'only the moderator sees how many are done');
  assert.deepEqual(mod.state.fm.progress, { done: 4, started: 5 });
  assert.equal(JSON.stringify(a.state.fm).includes(`"by"`), false);

  assert.equal((await fm(a, 'reveal')).error, 'forbidden');
  assert.equal((await fm(mod, 'reveal')).ok, true);
  await sleep(40);
  for (const cl of [a, d, mod]) {
    assert.equal(cl.state.fm.phase, 'results');
    const res = cl.state.fm.results;
    assert.deepEqual(res.ranking.map((p) => p.name), ['Anna', 'Ben', 'Cem', 'Dora']);
    assert.ok(res.ranking[0].r > res.ranking[1].r && res.ranking[1].r > res.ranking[2].r && res.ranking[2].r > res.ranking[3].r);
    assert.equal(res.total, 4 * 6 + 2, '26 votes counted');
    assert.equal(res.ranking[0].w, 4 * 3 + 1, 'Anna won everything');
    assert.equal(res.ranking[0].l, 0);
  }
  const voters = a.state.fm.results.voters;
  assert.equal(voters.length, 5);
  assert.deepEqual([...new Set(voters.filter((v) => v.n === 6).map((v) => v.top))], [ids[0]], 'those with a full ballot put Anna first');
  assert.deepEqual(voters.map((v) => v.name).sort(), ['Anna', 'Ben', 'Cem', 'Dora', 'Mod']);
  assert.equal((await fm(a, 'vote', { w: ids[0], l: ids[1] })).error, 'phase', 'no votes after the result');
  assert.equal((await fm(a, 'cancel')).error, 'forbidden');
  assert.equal((await fm(mod, 'reveal')).error, 'phase');

  // new round: the people stay, the votes are gone, the pictures are still served
  assert.equal((await fm(mod, 'cancel')).ok, true);
  await sleep(40);
  assert.equal(mod.state.fm.phase, 'setup');
  assert.equal(mod.state.fm.people.length, 4);
  assert.equal(a.state.fm.mine.length, 0);
  assert.equal(a.state.fm.results, null);
  assert.equal((await fm(mod, 'start')).ok, true);
  await sleep(30);
  assert.equal(a.state.fm.mine.length, 0, 'the old ballots do not come back');
  assert.deepEqual(mod.state.fm.progress, { done: 0, started: 0 });
  assert.equal((await fm(mod, 'cancel')).ok, true, 'the moderator can also stop the voting');
  await sleep(30);
  assert.equal(mod.state.fm.phase, 'setup');
});

test('facematch: a voter who reconnects keeps the ballot, and the quiz is not available in this game type', async (t) => {
  const { mod, a, port, code } = await setup(t);
  const ids = await addPeople(mod, ['Anna', 'Ben', 'Cem']);
  await fm(mod, 'start');
  await sleep(30);
  assert.equal((await fm(a, 'vote', { w: ids[0], l: ids[1] })).ok, true);
  assert.equal((await fm(a, 'vote', { w: ids[1], l: ids[2] })).ok, true);
  const token = a.token;
  a.close();
  await sleep(60);
  const again = new Client(port, 'Anna');
  await again.connect(token);
  await sleep(80);
  assert.equal(again.state.fm.phase, 'voting');
  assert.deepEqual(again.state.fm.mine.map((v) => [v.w, v.l]), [[ids[0], ids[1]], [ids[1], ids[2]]], 'the two votes are still there');
  assert.equal((await fm(again, 'vote', { w: ids[0], l: ids[2] })).ok, true, 'and the third one fits');
  assert.equal((await fm(again, 'vote', { w: ids[2], l: ids[1] })).error, 'done', '3 people have only 3 pairs');
  again.close();
  void code;
});

test('facematch: nothing happens in a quiz lobby, and facematch data stays out of the quiz', async (t) => {
  const { mod, a } = await setup(t, { gameType: 'quiz' });
  assert.equal(mod.state.fm, null);
  assert.equal((await fm(mod, 'add', { name: 'X', img: png })).error, 'wrong_game');
  assert.equal((await fm(a, 'vote', { w: 'a', l: 'b' })).error, 'wrong_game');
  assert.equal((await fm(mod, 'quatsch')).error, 'unknown_action');
  // switching the type is allowed in the lobby
  assert.equal((await mod.req('lobby.settings', { settings: { gameType: 'facematch' } })).ok, true);
  await sleep(30);
  assert.equal(mod.state.fm.phase, 'setup');
  assert.equal((await mod.req('lobby.settings', { settings: { gameType: 'quatsch' } })).ok, true);
  await sleep(20);
  assert.equal(mod.state.lobby.settings.gameType, 'facematch', 'an unknown type is ignored');
});

test('facematch: Elo is calculated like in the original page', () => {
  const ids = ['a', 'b', 'c'];
  // one vote between equals: the winner gains half of K
  let e = elo([{ w: 'a', l: 'b', t: 1 }], ids);
  assert.equal(e.r.a, 1516);
  assert.equal(e.r.b, 1484);
  assert.equal(e.r.c, 1500);
  assert.deepEqual([e.w.a, e.l.b, e.n], [1, 1, 1]);
  // the second vote counts against the new ratings: b (1484) beats a (1516)
  e = elo([{ w: 'a', l: 'b', t: 1 }, { w: 'b', l: 'a', t: 2 }], ids);
  const d2 = 32 * (1 - 1 / (1 + 10 ** ((1516 - 1484) / 400)));
  assert.ok(Math.abs(e.r.b - (1484 + d2)) < 1e-9);
  assert.ok(Math.abs(e.r.a - (1516 - d2)) < 1e-9);
  // the order of the list does not matter, the time does
  const x = elo([{ w: 'b', l: 'a', t: 2 }, { w: 'a', l: 'b', t: 1 }], ids);
  assert.deepEqual(x.r, e.r);
  // unknown people and votes against oneself are ignored
  const y = elo([{ w: 'a', l: 'zzz', t: 1 }, { w: 'a', l: 'a', t: 2 }, { w: 'c', l: 'b', t: 3 }], ids);
  assert.equal(y.n, 1);
  assert.equal(y.r.a, 1500);
  // the points always add up to the start value
  const many = [];
  for (let i = 0; i < 200; i++) many.push({ w: ids[i % 3], l: ids[(i + 1 + (i % 2)) % 3], t: i });
  const z = elo(many, ids);
  assert.ok(Math.abs(z.r.a + z.r.b + z.r.c - 4500) < 1e-6);
});

// ---------- Zufallsprüfung der Facematch-Regeln ohne Netzwerk ----------

test('facematch: random votes never break the rules (400 rounds with random people and voters)', async () => {
  const { Facematch } = await import('../src/facematch.js');
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const int = (n) => Math.floor(rnd() * n);
  for (let game = 0; game < 400; game++) {
    const f = new Facematch();
    const n = 2 + int(7);
    for (let i = 0; i < n; i++) assert.equal(f.addPerson(`P${i}`, png).ok, true);
    assert.equal(f.start().ok, true);
    const pairs = (n * (n - 1)) / 2;
    assert.equal(f.rounds, Math.min(12, pairs));
    const voters = Array.from({ length: 1 + int(6) }, (_, i) => `m${i}`);
    const ids = f.people.map((p) => p.id);
    let accepted = 0;
    for (let k = 0; k < 120; k++) {
      const voter = voters[int(voters.length)];
      // sometimes nonsense: the same id twice, an unknown id
      const w = rnd() < 0.05 ? 'x' : ids[int(n)];
      const l = rnd() < 0.05 ? w : ids[int(n)];
      const before = (f.ballots.get(voter) ?? []).length;
      const r = f.vote(voter, w, l, voter);
      if (r.ok) {
        accepted++;
        assert.equal(f.ballots.get(voter).length, before + 1);
      } else {
        assert.equal((f.ballots.get(voter) ?? []).length, before, 'a refused vote changes nothing');
      }
    }
    for (const [voter, ballot] of f.ballots) {
      assert.ok(ballot.length <= f.rounds, 'never more votes than duels');
      const keys = ballot.map((v) => [v.w, v.l].sort().join('|'));
      assert.equal(new Set(keys).size, keys.length, `${voter}: no pair twice`);
    }
    // what a member sees: the own ballot only
    const view = f.view('m0', false);
    assert.deepEqual(view.mine, (f.ballots.get('m0') ?? []).map((v) => ({ w: v.w, l: v.l })));
    assert.equal(view.results, null);
    assert.equal(f.reveal({}).ok, true);
    const res = f.results;
    assert.equal(res.total, accepted, 'every accepted vote is counted once');
    assert.equal(res.ranking.reduce((a, p) => a + p.w, 0), accepted);
    assert.equal(res.ranking.reduce((a, p) => a + p.l, 0), accepted);
    assert.ok(Math.abs(res.ranking.reduce((a, p) => a + p.r, 0) - 1500 * n) <= n, 'points only move around');
    for (let i = 1; i < res.ranking.length; i++) assert.ok(res.ranking[i - 1].r >= res.ranking[i].r, 'sorted by rating');
    for (const v of res.voters) assert.ok(ids.includes(v.top));
    assert.equal(f.cancel().ok, true);
    assert.equal(f.people.length, n, 'the people stay');
  }
});
