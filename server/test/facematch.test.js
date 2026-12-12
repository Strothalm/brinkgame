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

// the server answers "rate" when messages come faster than 80 per second: wait a moment and ask again, like the app does
const fm = async (cl, action, data = {}) => {
  let r;
  for (let i = 0; i < 30; i++) {
    r = await cl.req('fm', { action, ...data });
    if (r.error !== 'rate') return r;
    await sleep(15 * (i + 1));
  }
  return r;
};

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
  assert.deepEqual(mod.state.fm.people.map((p) => p.no), [1, 2, 3], 'every picture gets a number');
  const json = JSON.stringify(mod.state);
  assert.equal(json.includes('base64'), false, 'the state never carries picture data');
  assert.equal(a.state.fm.people.length, 3, 'players see the list');
  assert.equal((await fm(a, 'remove', { id: r.id })).error, 'forbidden');
  assert.equal((await fm(mod, 'remove', { id: 'gibt-es-nicht' })).error, 'person');
  assert.equal((await fm(mod, 'remove', { id: r.id })).ok, true);
  await sleep(30);
  assert.equal(mod.state.fm.people.length, 2);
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


// ---------- bis zu 200 Bilder, Namen freiwillig, Vorschaubilder, Duelle pro Person ----------

test('facematch: names are optional and can be given later, in every phase', async (t) => {
  const { mod, a, b } = await setup(t);
  const one = await fm(mod, 'add', { img: png });
  const two = await fm(mod, 'add', { name: '   ', img: png });
  const three = await fm(mod, 'add', { name: 'Cem', img: png });
  assert.deepEqual([one.no, two.no, three.no], [1, 2, 3]);
  await sleep(30);
  assert.deepEqual(a.state.fm.people.map((p) => [p.no, p.name]), [[1, ''], [2, ''], [3, 'Cem']], 'no name means an empty name, a blank one counts as none');
  assert.equal((await fm(mod, 'remove', { id: one.id })).ok, true);
  const four = await fm(mod, 'add', { img: png });
  assert.equal(four.no, 4, 'a number is never used twice');

  assert.equal((await fm(a, 'rename', { id: two.id, name: 'Anna' })).error, 'forbidden');
  assert.equal((await fm(mod, 'rename', { id: 'gibts-nicht', name: 'X' })).error, 'person');
  assert.equal((await fm(mod, 'rename', { id: two.id, name: 'Anna' })).ok, true);
  assert.equal((await fm(mod, 'rename', { id: four.id, name: 'N'.repeat(80) })).ok, true);
  await sleep(30);
  assert.deepEqual(b.state.fm.people.map((p) => p.name), ['Anna', 'Cem', 'N'.repeat(40)]);
  assert.equal((await fm(mod, 'rename', { id: four.id, name: '' })).ok, true, 'a name can be taken away again');

  // during the voting
  assert.equal((await fm(mod, 'start')).ok, true);
  assert.equal((await fm(mod, 'rename', { id: four.id, name: 'Dora' })).ok, true, 'also while people vote');
  for (const [w, l] of [[two.id, three.id], [two.id, four.id], [three.id, four.id]]) assert.equal((await fm(a, 'vote', { w, l })).ok, true);
  assert.equal((await fm(mod, 'reveal')).ok, true);
  await sleep(30);
  assert.deepEqual(a.state.fm.results.ranking.map((p) => p.name), ['Anna', 'Cem', 'Dora']);
  assert.deepEqual(a.state.fm.results.ranking.map((p) => p.no), [2, 3, 4]);
  // after the result: the winner had no name, now it gets one and everybody sees it in the ranking
  assert.equal((await fm(mod, 'rename', { id: two.id, name: 'Die Siegerin' })).ok, true);
  await sleep(30);
  assert.equal(a.state.fm.results.ranking[0].name, 'Die Siegerin');
  assert.equal(b.state.fm.results.ranking[0].name, 'Die Siegerin');
});

test('facematch: small versions for lists are served when there is one', async (t) => {
  const { mod, a, port, code } = await setup(t);
  const small = Buffer.from(PNG, 'base64');
  const thumbData = `data:image/jpeg;base64,${fake([0xff, 0xd8, 0xff, 0xe0], 300)}`;
  const withThumb = await fm(mod, 'add', { img: png, thumb: thumbData });
  const without = await fm(mod, 'add', { img: png });
  assert.equal((await fm(mod, 'add', { img: png, thumb: 'kein bild' })).error, 'image');
  assert.equal((await fm(mod, 'add', { img: png, thumb: `data:image/png;base64,${fake([0x89, 0x50, 0x4e, 0x47], 70 * 1024)}` })).error, 'image', 'a preview is at most 60 KB');
  await sleep(30);
  assert.deepEqual(a.state.fm.people.map((p) => p.thumb), [true, false]);
  const key = a.state.fm.key;
  const get = async (id, extra = '') => fetch(`http://127.0.0.1:${port}/fm/${code}/${id}?k=${key}${extra}`);
  const t1 = await get(withThumb.id, '&s=t');
  assert.equal(t1.headers.get('content-type'), 'image/jpeg');
  assert.equal((await t1.arrayBuffer()).byteLength, 304);
  const full = await get(withThumb.id);
  assert.equal(full.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), small, 'without ?s=t the full picture');
  const fallback = await get(without.id, '&s=t');
  assert.equal(fallback.headers.get('content-type'), 'image/png', 'no preview: the full picture comes instead');
  assert.equal((await get('gibtsnicht', '&s=t')).status, 404);
});

test('facematch: 200 pictures fit, the 201st does not, and everything can be cleared at once', async (t) => {
  const { mod, a } = await setup(t);
  for (let i = 0; i < 200; i++) assert.equal((await fm(mod, 'add', { img: png })).ok, true, `picture ${i + 1}`);
  assert.equal((await fm(mod, 'add', { img: png })).error, 'full');
  await sleep(50);
  assert.equal(a.state.fm.people.length, 200);
  assert.equal(a.state.fm.max, 200);
  assert.equal((await fm(a, 'clear')).error, 'forbidden');
  assert.equal((await fm(mod, 'start')).ok, true);
  assert.equal((await fm(mod, 'clear')).error, 'phase', 'not while people vote');
  assert.equal((await fm(mod, 'cancel')).ok, true);
  assert.equal((await fm(mod, 'clear')).ok, true);
  await sleep(30);
  assert.equal(mod.state.fm.people.length, 0);
  const again = await fm(mod, 'add', { img: png });
  assert.equal(again.no, 1, 'the numbering starts again after clearing');
});

test('facematch: duels per person can be chosen, and the automatic value grows with the group', async (t) => {
  const { Facematch, autoRounds } = await import('../src/facematch.js');
  assert.deepEqual([2, 4, 5, 12, 13, 40, 100, 150, 200].map(autoRounds), [12, 12, 12, 12, 13, 40, 100, 100, 100]);
  const f = new Facematch();
  const add = (n) => { for (let i = 0; i < n; i++) assert.equal(f.addPerson('', png).ok, true); };
  add(5);
  assert.equal(f.roundsFor(5), 10, '5 people have only 10 pairs');
  assert.equal(f.setPerPerson(7).error, 'value');
  assert.equal(f.setPerPerson(100).ok, true);
  assert.equal(f.roundsFor(5), 10, 'never more duels than pairs');
  add(35);
  assert.equal(f.roundsFor(40), 100);
  assert.equal(f.setPerPerson(25).ok, true);
  assert.equal(f.roundsFor(40), 25);
  assert.equal(f.setPerPerson(0).ok, true);
  assert.equal(f.roundsFor(40), 40, 'automatic');
  assert.equal(f.view('x', true).roundsIfStarted, 40);
  f.setPerPerson(50);
  assert.equal(f.start().ok, true);
  assert.equal(f.rounds, 50);
  assert.equal(f.setPerPerson(12).error, 'phase', 'not during the voting');

  // through the lobby: only the moderator, only before the start
  const { mod, a } = await setup(t);
  assert.equal((await fm(a, 'config', { perPerson: 25 })).error, 'forbidden');
  assert.equal((await fm(mod, 'config', { perPerson: 7 })).error, 'value');
  assert.equal((await fm(mod, 'config', { perPerson: 25 })).ok, true);
  await addPeople(mod, ['A', 'B', 'C']);
  assert.equal(mod.state.fm.perPerson, 25);
  assert.equal(mod.state.fm.roundsIfStarted, 3);
  await fm(mod, 'start');
  await sleep(30);
  assert.equal(mod.state.fm.rounds, 3);
});

test('facematch: the pictures of a lobby are limited in total', async () => {
  const { Facematch } = await import('../src/facematch.js');
  const f = new Facematch();
  const big = `data:image/jpeg;base64,${fake([0xff, 0xd8, 0xff, 0xe0], 440 * 1024)}`;
  let added = 0;
  while (f.addPerson('', big).ok) added++;
  assert.ok(added >= 140 && added <= 150, `about 64 MB fit (${added} pictures)`);
  assert.equal(f.addPerson('', big).error, 'storage');
  assert.equal(f.addPerson('', png).ok, true, 'a small picture still fits');
});

test('facematch: a big round with 200 pictures and several voters works', async (t) => {
  const { mod, a, b } = await setup(t);
  const t0 = Date.now();
  const ids = [];
  for (let i = 0; i < 200; i++) ids.push((await fm(mod, 'add', { img: png })).id);
  assert.equal((await fm(mod, 'start')).ok, true);
  await sleep(40);
  assert.equal(mod.state.fm.rounds, 100, 'automatic: 100 duels each');
  // Anna and Ben put the pictures in order of their number: the lower one always wins
  let n = 0;
  for (const voter of [a, b]) {
    const seen = new Set();
    for (let i = 0; i < 100; i++) {
      const x = ids[i * 2];
      const y = ids[i * 2 + 1];
      assert.equal((await fm(voter, 'vote', { w: x, l: y })).ok, true);
      seen.add(x); seen.add(y);
      n++;
    }
    assert.equal(seen.size, 200);
  }
  assert.equal((await fm(a, 'vote', { w: ids[1], l: ids[3] })).error, 'done');
  assert.equal((await fm(mod, 'reveal')).ok, true);
  await sleep(60);
  const res = a.state.fm.results;
  assert.equal(res.ranking.length, 200);
  assert.equal(res.total, n);
  assert.equal(res.ranking.slice(0, 100).every((p) => p.no % 2 === 1), true, 'the 100 winners are the odd numbers');
  assert.ok(Date.now() - t0 < 20000, 'fast enough');
});

test('server: messages above the rate limit get an answer instead of being dropped, and so do too big ones', async (t) => {
  const { mod, port } = await setup(t);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const answers = new Map();
  ws.on('message', (raw) => { const m = JSON.parse(raw.toString()); if (m.t === 'res') answers.set(m.rid, m); });
  ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'Flut', client: 'web', protocol: 1 }));
  await sleep(100);
  assert.equal(answers.get(1)?.ok, true);
  for (let i = 2; i < 402; i++) ws.send(JSON.stringify({ t: 'ping', rid: i }));
  await sleep(400);
  assert.equal(answers.size, 401, 'every one of the 400 pings was answered');
  const rated = [...answers.values()].filter((m) => m.error === 'rate').length;
  assert.ok(rated > 100 && rated < 400, `some were turned away with "rate" (${rated}), some went through`);
  // too big for its kind: an answer, not silence
  await sleep(1200); // the bucket fills up again
  ws.send(JSON.stringify({ t: 'profile', rid: 900, name: 'x'.repeat(70_000) }));
  await sleep(150);
  assert.equal(answers.get(900)?.error, 'too_big');
  ws.close(); // the server only stops once every connection is closed
  await sleep(50);
  void mod;
});

test('facematch (client): the next duel never repeats a pair and shows every picture about equally often', async () => {
  const { nextPair, label } = await import('../../client/src/renderer/facematch.js');
  assert.equal(label({ name: 'Anna', no: 3 }), 'Anna');
  assert.equal(label({ name: '', no: 17 }), 'Bild 17');
  const t0 = Date.now();
  for (const n of [2, 3, 4, 9, 40, 200]) {
    const people = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, no: i + 1, name: '' }));
    const pairs = (n * (n - 1)) / 2;
    const rounds = Math.min(pairs, n <= 12 ? 12 : Math.min(100, n));
    const ballot = [];
    const used = new Set();
    const seen = {};
    for (let k = 0; k < rounds; k++) {
      const pair = nextPair(people, ballot);
      assert.ok(pair, `n=${n}: duel ${k + 1} of ${rounds} exists`);
      const [a, b] = pair;
      assert.notEqual(a.id, b.id);
      const key = [a.id, b.id].sort().join('|');
      assert.equal(used.has(key), false, `n=${n}: no pair twice`);
      used.add(key);
      seen[a.id] = (seen[a.id] ?? 0) + 1;
      seen[b.id] = (seen[b.id] ?? 0) + 1;
      // the voter prefers the one with the lower number, so the ratings drift apart like in a real round
      const win = Number(a.id.slice(1)) < Number(b.id.slice(1)) ? a : b;
      ballot.push({ w: win.id, l: (win === a ? b : a).id });
    }
    if (n <= 4) assert.equal(nextPair(people, ballot), null, `n=${n}: all ${pairs} pairs seen, nothing left`);
    if (n >= 40) {
      const counts = Object.values(seen);
      const fair = Math.ceil((2 * rounds) / n);
      assert.ok(Math.max(...counts) <= fair + 1, `n=${n}: nobody is shown more than ${fair + 1} times (most: ${Math.max(...counts)})`);
      if (n === 200) assert.equal(counts.length, 200, 'with 100 duels every one of the 200 pictures was shown');
    }
  }
  assert.ok(Date.now() - t0 < 5000, 'choosing duels is fast');
});
