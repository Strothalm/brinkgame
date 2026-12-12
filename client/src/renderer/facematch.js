// Facematch on the client: shrinking pictures before the upload and picking the next duel.

const K = 32;

/** Ratings from the votes of one ballot, only used to find an interesting next duel (the server does the real count). */
export function localElo(ballot, ids) {
  const r = Object.fromEntries(ids.map((id) => [id, 1500]));
  for (const v of ballot) {
    if (!(v.w in r) || !(v.l in r)) continue;
    const d = K * (1 - 1 / (1 + 10 ** ((r[v.l] - r[v.w]) / 400)));
    r[v.w] += d;
    r[v.l] -= d;
  }
  return r;
}

const pairKey = (a, b) => [a, b].sort().join('|');

/** A picture without a name is called "Bild <number>". */
export const label = (p) => p?.name || `Bild ${p?.no ?? '?'}`;

/**
 * The next duel for one voter: a pair they have not seen. Pictures this voter has seen least come first, so with 200
 * pictures nobody sees the same few again and again. Among those, the pair closest in rating is preferred (the duels get more
 * and more even), which one of the four closest it is and which side it is on is random.
 */
export function nextPair(people, ballot) {
  const n = people.length;
  if (n < 2) return null;
  const used = new Set(ballot.map((v) => pairKey(v.w, v.l)));
  if (used.size >= (n * (n - 1)) / 2) return null; // everything has been seen
  const seen = {};
  for (const v of ballot) {
    seen[v.w] = (seen[v.w] ?? 0) + 1;
    seen[v.l] = (seen[v.l] ?? 0) + 1;
  }
  const r = localElo(ballot, people.map((p) => p.id));
  // the least seen first, random among equals (the random part is below 1, so it never beats a whole step)
  const order = people.map((p) => ({ p, k: (seen[p.id] ?? 0) + Math.random() * 0.9 })).sort((a, b) => a.k - b.k).map((x) => x.p);
  let cands = [];
  for (const size of [12, 30, n]) {
    const pool = order.slice(0, Math.min(size, n));
    cands = [];
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) if (!used.has(pairKey(pool[i].id, pool[j].id))) cands.push([pool[i], pool[j]]);
    if (cands.length >= 4 || pool.length >= n) break;
  }
  if (!cands.length) return null;
  // first the pairs whose pictures were shown least, and only among those the ones closest in rating
  const weight = (c) => (seen[c[0].id] ?? 0) + (seen[c[1].id] ?? 0);
  cands.sort((x, y) => weight(x) - weight(y) || Math.abs(r[x[0].id] - r[x[1].id]) - Math.abs(r[y[0].id] - r[y[1].id]));
  const top = cands.filter((c) => weight(c) === weight(cands[0])).slice(0, 4);
  const pick = top[Math.floor(Math.random() * top.length)];
  return Math.random() < 0.5 ? pick : [pick[1], pick[0]];
}

function drawScaled(img, longSide) {
  const scale = Math.min(1, longSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // transparent parts of a PNG would turn black in a JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The full picture aims at 160 KB so 200 of them stay light for the server and for everybody who looks at them. */
const FULL_TARGET = 215_000; // characters of the data address, about 160 KB
const FULL_LIMIT = 590_000; // what the server takes (450 KB of picture)

/**
 * A picture becomes two JPEGs as data addresses: the full one (at most 640 px) and a small one (160 px) for lists.
 * Resolves to null when the file is no picture or cannot be made small enough.
 */
export function shrinkImage(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const big = drawScaled(img, 640);
        let q = 0.86;
        let data = big.toDataURL('image/jpeg', q);
        while (data.length > FULL_TARGET && q > 0.5) {
          q -= 0.08;
          data = big.toDataURL('image/jpeg', q);
        }
        while (data.length > FULL_LIMIT && q > 0.3) {
          q -= 0.1;
          data = big.toDataURL('image/jpeg', q);
        }
        const thumb = drawScaled(img, 160).toDataURL('image/jpeg', 0.72);
        resolve(data.length > FULL_LIMIT ? null : { img: data, thumb });
      } catch {
        resolve(null);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/** All pictures in a paste or drop (a drop may hold hundreds). */
export function imagesFrom(dt) {
  if (!dt) return [];
  const files = [...(dt.files ?? [])].filter((f) => f.type?.startsWith('image/'));
  if (files.length) return files;
  return [...(dt.items ?? [])].filter((it) => it.kind === 'file' && it.type.startsWith('image/')).map((it) => it.getAsFile()).filter(Boolean);
}
