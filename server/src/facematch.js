// Facematch: Duell-Abstimmung im Stil der alten Facemash-Seite.
// Der Moderator trägt Teilnehmer mit Name und Bild ein, dann stimmt jeder (Spieler und Moderator) für sich in Duellen ab.
// Am Ende zeigt der Moderator die gemeinsame Elo-Wertung. Der Server hält alles: Teilnehmer, Bilder, Stimmzettel, Ergebnis.
import { cleanText, randomId, randomToken } from './util.js';

export const FM_MAX_PEOPLE = 30;
export const FM_MAX_IMAGE_BYTES = 450 * 1024;
export const FM_MAX_ROUNDS = 12;
const K = 32;

const ok = (data) => ({ ok: true, ...data });
const err = (error) => ({ ok: false, error });

/**
 * Elo over a list of votes {w, l, t} (winner, loser, time). Everybody starts at 1500, K is 32.
 * Votes about unknown people are ignored. Returns ratings, wins, losses and the number of votes that counted.
 */
export function elo(picks, ids) {
  const r = {};
  const w = {};
  const l = {};
  for (const id of ids) {
    r[id] = 1500;
    w[id] = 0;
    l[id] = 0;
  }
  let n = 0;
  for (const v of picks.slice().sort((a, b) => (a.t || 0) - (b.t || 0))) {
    if (!(v.w in r) || !(v.l in r) || v.w === v.l) continue;
    const d = K * (1 - 1 / (1 + 10 ** ((r[v.l] - r[v.w]) / 400)));
    r[v.w] += d;
    r[v.l] -= d;
    w[v.w]++;
    l[v.l]++;
    n++;
  }
  return { r, w, l, n };
}

/** Image types we accept and the first bytes that prove it. The server sends the bytes back with that type only. */
const IMAGE_TYPES = [
  { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/gif', magic: [0x47, 0x49, 0x46, 0x38] },
];

function parseImage(value) {
  if (typeof value !== 'string') return null;
  const m = value.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return null;
  let mime = IMAGE_TYPES.find((t) => t.magic.every((b, i) => buf[i] === b))?.mime;
  // WebP: "RIFF" .... "WEBP"
  if (!mime && buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') mime = 'image/webp';
  if (!mime) return null;
  return { mime, buf };
}

export class Facematch {
  constructor() {
    this.key = randomToken().slice(0, 16); // part of every image address, only members of the lobby get it
    this.reset();
    this.people = [];
  }

  reset() {
    this.phase = 'setup'; // setup | voting | results
    this.rounds = 0;
    this.startedAt = 0;
    this.ballots = new Map(); // member id -> [{ w, l, t }]
    this.voterNames = new Map(); // member id -> name when they voted, for people who have left by the time of the result
    this.results = null;
  }

  person(id) {
    return this.people.find((p) => p.id === id) ?? null;
  }

  // ---------- setup (moderator) ----------

  addPerson(name, image) {
    if (this.phase !== 'setup') return err('phase');
    if (this.people.length >= FM_MAX_PEOPLE) return err('full');
    const clean = cleanText(name, 40);
    if (!clean) return err('name');
    const img = parseImage(image);
    if (!img) return err('image');
    if (img.buf.length > FM_MAX_IMAGE_BYTES) return err('image_big');
    const person = { id: randomId('f'), name: clean, mime: img.mime, buf: img.buf };
    this.people.push(person);
    return ok({ id: person.id });
  }

  removePerson(id) {
    if (this.phase !== 'setup') return err('phase');
    const i = this.people.findIndex((p) => p.id === id);
    if (i < 0) return err('person');
    this.people.splice(i, 1);
    return ok();
  }

  start() {
    if (this.phase !== 'setup') return err('phase');
    if (this.people.length < 2) return err('too_few');
    const pairs = (this.people.length * (this.people.length - 1)) / 2;
    this.rounds = Math.max(1, Math.min(FM_MAX_ROUNDS, pairs));
    this.startedAt = Date.now();
    this.ballots = new Map();
    this.voterNames = new Map();
    this.results = null;
    this.phase = 'voting';
    return ok();
  }

  /** Back to the setup, all votes are dropped, the people stay. */
  cancel() {
    if (this.phase === 'setup') return err('phase');
    this.reset();
    return ok();
  }

  // ---------- voting ----------

  vote(memberId, w, l, name = '') {
    if (this.phase !== 'voting') return err('phase');
    if (w === l || !this.person(w) || !this.person(l)) return err('person');
    const ballot = this.ballots.get(memberId) ?? [];
    if (ballot.length >= this.rounds) return err('done');
    const key = [w, l].sort().join('|');
    // every voter sees each pair at most once, so a full ballot always fits (rounds <= number of pairs)
    if (ballot.some((v) => [v.w, v.l].sort().join('|') === key)) return err('dup');
    ballot.push({ w, l, t: Date.now() });
    this.ballots.set(memberId, ballot);
    if (name) this.voterNames.set(memberId, name);
    return ok({ n: ballot.length });
  }

  /** How many ballots are complete, and how many voters started one. */
  progress() {
    const full = [...this.ballots.values()].filter((b) => b.length >= this.rounds).length;
    return { done: full, started: this.ballots.size };
  }

  // ---------- result ----------

  /** names: member id -> name, used for "who put whom first". */
  reveal(names = {}) {
    if (this.phase !== 'voting') return err('phase');
    const ids = this.people.map((p) => p.id);
    const all = [...this.ballots.values()].flat();
    const total = elo(all, ids);
    const ranking = this.people
      .map((p) => ({ id: p.id, name: p.name, r: Math.round(total.r[p.id]), w: total.w[p.id], l: total.l[p.id] }))
      .sort((a, b) => b.r - a.r);
    const voters = [];
    for (const [by, picks] of this.ballots) {
      if (!picks.length) continue;
      const own = elo(picks, ids);
      const top = ids.slice().sort((x, y) => own.r[y] - own.r[x])[0];
      voters.push({ by, name: names[by] ?? this.voterNames.get(by) ?? 'Jemand', top, n: picks.length });
    }
    this.results = { ranking, voters, total: total.n };
    this.phase = 'results';
    return ok();
  }

  // ---------- what a member sees ----------

  view(memberId, isMod) {
    return {
      phase: this.phase,
      key: this.key,
      people: this.people.map((p) => ({ id: p.id, name: p.name })),
      rounds: this.rounds,
      startedAt: this.startedAt, // changes with every voting, so the client starts fresh
      // your own votes only: everybody else's stay secret until the moderator shows the result
      mine: (this.ballots.get(memberId) ?? []).map((v) => ({ w: v.w, l: v.l })),
      progress: isMod ? this.progress() : undefined,
      results: this.phase === 'results' ? this.results : null,
    };
  }
}
