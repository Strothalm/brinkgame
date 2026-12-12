// Facematch: Duell-Abstimmung im Stil der alten Facemash-Seite.
// Der Moderator trägt Bilder ein (bis zu 200, Namen sind freiwillig und lassen sich jederzeit nachtragen), dann stimmt jeder
// (Spieler und Moderator) für sich in Duellen ab. Am Ende zeigt der Moderator die gemeinsame Elo-Wertung.
// Der Server hält alles: Teilnehmer, Bilder, Stimmzettel, Ergebnis.
import { cleanText, randomId, randomToken } from './util.js';

export const FM_MAX_PEOPLE = 200;
export const FM_MAX_IMAGE_BYTES = 450 * 1024;
export const FM_MAX_THUMB_BYTES = 60 * 1024;
export const FM_MAX_TOTAL_BYTES = 64 * 1024 * 1024; // all pictures of one lobby together, they live in memory
export const FM_PER_PERSON_CHOICES = [0, 12, 25, 50, 100, 200]; // 0 = automatic
const K = 32;

const ok = (data) => ({ ok: true, ...data });
const err = (error) => ({ ok: false, error });

/** Duels per voter when the moderator leaves it on automatic: a dozen for small groups, about one picture each for big ones. */
export function autoRounds(n) {
  return n <= 12 ? 12 : Math.min(100, n);
}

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
    this.people = [];
    this.nextNo = 1; // pictures without a name are called "Bild <no>"; a number is never used twice
    this.perPerson = 0; // duels per voter, 0 = automatic
    this.reset();
  }

  reset() {
    this.phase = 'setup'; // setup | voting | results
    this.rounds = 0;
    this.startedAt = 0;
    this.ballots = new Map(); // member id -> [{ w, l, t }]
    this.voterNames = new Map(); // member id -> name when they voted, for people who have left by the time of the result
    this.results = null; // { ranking: [{ id, r, w, l }], voters: [{ by, name, top, n }], total }
  }

  person(id) {
    return this.people.find((p) => p.id === id) ?? null;
  }

  bytes() {
    return this.people.reduce((n, p) => n + p.buf.length + (p.thumb?.length ?? 0), 0);
  }

  // ---------- setup (moderator) ----------

  /** The name is optional. thumb is an optional small version for lists, the full picture is used when there is none. */
  addPerson(name, image, thumbImage) {
    if (this.phase !== 'setup') return err('phase');
    if (this.people.length >= FM_MAX_PEOPLE) return err('full');
    const img = parseImage(image);
    if (!img) return err('image');
    if (img.buf.length > FM_MAX_IMAGE_BYTES) return err('image_big');
    let thumb = null;
    if (thumbImage !== undefined && thumbImage !== null && thumbImage !== '') {
      const t = parseImage(thumbImage);
      if (!t || t.buf.length > FM_MAX_THUMB_BYTES) return err('image');
      thumb = { mime: t.mime, buf: t.buf };
    }
    if (this.bytes() + img.buf.length + (thumb?.buf.length ?? 0) > FM_MAX_TOTAL_BYTES) return err('storage');
    const person = { id: randomId('f'), no: this.nextNo++, name: cleanText(name, 40), mime: img.mime, buf: img.buf, thumb: thumb?.buf ?? null, thumbMime: thumb?.mime ?? null };
    this.people.push(person);
    return ok({ id: person.id, no: person.no });
  }

  /** Names can be set and changed in every phase, also after the result (the winners are often the ones without a name). */
  rename(id, name) {
    const p = this.person(id);
    if (!p) return err('person');
    p.name = cleanText(name, 40);
    return ok();
  }

  removePerson(id) {
    if (this.phase !== 'setup') return err('phase');
    const i = this.people.findIndex((p) => p.id === id);
    if (i < 0) return err('person');
    this.people.splice(i, 1);
    return ok();
  }

  clearPeople() {
    if (this.phase !== 'setup') return err('phase');
    this.people = [];
    this.nextNo = 1;
    return ok();
  }

  setPerPerson(n) {
    if (this.phase !== 'setup') return err('phase');
    if (!FM_PER_PERSON_CHOICES.includes(n)) return err('value');
    this.perPerson = n;
    return ok();
  }

  /** Duels per voter for the current group: what the moderator chose, but never more than there are pairs. */
  roundsFor(n) {
    const pairs = (n * (n - 1)) / 2;
    return Math.max(1, Math.min(pairs, this.perPerson > 0 ? this.perPerson : autoRounds(n)));
  }

  start() {
    if (this.phase !== 'setup') return err('phase');
    if (this.people.length < 2) return err('too_few');
    this.rounds = this.roundsFor(this.people.length);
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
      .map((p) => ({ id: p.id, r: Math.round(total.r[p.id]), w: total.w[p.id], l: total.l[p.id] }))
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
    const info = (id) => {
      const p = this.person(id);
      return { name: p?.name ?? '', no: p?.no ?? 0 };
    };
    return {
      phase: this.phase,
      key: this.key,
      people: this.people.map((p) => ({ id: p.id, no: p.no, name: p.name, thumb: !!p.thumb })),
      max: FM_MAX_PEOPLE,
      perPerson: this.perPerson,
      rounds: this.rounds,
      roundsIfStarted: this.roundsFor(this.people.length),
      startedAt: this.startedAt, // changes with every voting, so the client starts fresh
      // your own votes only: everybody else's stay secret until the moderator shows the result
      mine: (this.ballots.get(memberId) ?? []).map((v) => ({ w: v.w, l: v.l })),
      progress: isMod ? this.progress() : undefined,
      // names are looked up now, so a name given after the result shows up there too
      results: this.results && this.phase === 'results'
        ? { ...this.results, ranking: this.results.ranking.map((x) => ({ ...x, ...info(x.id) })) }
        : null,
    };
  }
}
