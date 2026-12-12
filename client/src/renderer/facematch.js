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

/**
 * The next duel for one voter: a pair they have not seen, among the closest ones by rating so the duels get
 * more and more even. Which of the four closest it is, and which side it is on, is random.
 */
export function nextPair(people, ballot) {
  if (people.length < 2) return null;
  const r = localElo(ballot, people.map((p) => p.id));
  const used = new Set(ballot.map((v) => pairKey(v.w, v.l)));
  const all = [];
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) all.push([people[i], people[j]]);
  const fresh = all.filter(([a, b]) => !used.has(pairKey(a.id, b.id)));
  if (!fresh.length) return null; // everything has been seen
  fresh.sort((x, y) => Math.abs(r[x[0].id] - r[x[1].id]) - Math.abs(r[y[0].id] - r[y[1].id]));
  const top = fresh.slice(0, Math.min(4, fresh.length));
  const pick = top[Math.floor(Math.random() * top.length)];
  return Math.random() < 0.5 ? pick : [pick[1], pick[0]];
}

/**
 * A picture becomes a JPEG of at most 640 px on the long side, as a data address. The server takes up to 450 KB,
 * so the quality goes down until it fits. Resolves to null when the file is no picture.
 */
export function shrinkImage(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; // transparent parts of a PNG would turn black in a JPEG
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      let q = 0.86;
      let data = canvas.toDataURL('image/jpeg', q);
      while (data.length > 560_000 && q > 0.4) {
        q -= 0.1;
        data = canvas.toDataURL('image/jpeg', q);
      }
      resolve(data.length > 560_000 ? null : data);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/** The first picture in a paste or drop, if there is one. */
export function imageFrom(dt) {
  if (!dt) return null;
  for (const f of dt.files ?? []) if (f.type?.startsWith('image/')) return f;
  for (const it of dt.items ?? []) if (it.kind === 'file' && it.type.startsWith('image/')) return it.getAsFile();
  return null;
}
