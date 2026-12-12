// Facematch mit 200 Bildern: alle auf einmal hochladen, 100 Duelle abstimmen, Ergebnis mit 200 Zeilen.
//   node tools/e2e-facematch-200.cjs [outDir]
const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { chromium } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(__dirname, '../shots/facematch-200'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
let errors = 0;
const check = (ok, text) => { if (!ok) { errors++; console.log('FEHLER:', text); } else console.log('ok:', text); };

// eine kleine PNG-Datei: Verlauf in einer Farbe, jede Person sieht anders aus
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function makePng(w, h, [r, g, b]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const shade = 0.55 + 0.45 * (y / h);
      const circle = (x - w / 2) ** 2 + (y - h * 0.38) ** 2 < (w * 0.22) ** 2 ? 1.25 : 1;
      raw[o] = Math.min(255, r * shade * circle); raw[o + 1] = Math.min(255, g * shade * circle); raw[o + 2] = Math.min(255, b * shade * circle);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function open(browser, base, name) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 850 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { errors++; console.log(`[${name}] FEHLER:`, e.message); });
  await page.goto(base);
  await page.fill('.home-name input', name);
  await page.click('text=Spielen');
  await page.click('.server-row >> text=Verbinden');
  await page.waitForSelector('.join-bar');
  return page;
}

(async () => {
  const { createServer } = await import('../server/src/index.js');
  const app = createServer({ webDir: path.join(__dirname, '../client/dist') });
  const addr = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}/`;
  const browser = await chromium.launch();
  const shot = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    const mod = await open(browser, base, 'Johann');
    await mod.click('text=Lobby erstellen');
    await mod.click('.modal-foot >> text=Erstellen');
    await mod.waitForSelector('.room');
    const code = (await mod.textContent('.code-chip b')).trim();
    const voter = await open(browser, base, 'Mira');
    await voter.fill('#joincode', code); await voter.click('.join-code-row >> text=Beitreten'); await voter.waitForSelector('.room');
    await mod.locator('.game-switch .seg button', { hasText: 'Facematch' }).click();
    await mod.waitForSelector('.fm-drop');

    // 205 Bilder von nicht ganz kleiner Größe auf einmal: 200 passen, 5 nicht
    const files = Array.from({ length: 205 }, (_, i) => ({ name: `bild${i + 1}.png`, mimeType: 'image/png', buffer: makePng(360, 432, [30 + (i * 37) % 220, 60 + (i * 53) % 180, 90 + (i * 71) % 150]) }));
    const t0 = Date.now();
    await mod.setInputFiles('.fm-drop input', files);
    await mod.waitForFunction(() => document.querySelector('.fm-msg')?.textContent.includes('hinzugefügt'), null, { timeout: 180000 });
    const secs = Math.round((Date.now() - t0) / 1000);
    const msg = await mod.textContent('.fm-msg');
    console.log(`Hochladen: ${secs} s, Meldung: "${msg}"`);
    check(/^200 Bilder hinzugefügt, 5 passten nicht mehr dazu/.test(msg), 'genau 200 Bilder wurden angenommen, 5 passten nicht mehr');
    check(await mod.locator('.fm-person').count() === 200, '200 Bilder in der Galerie');
    check((await voter.textContent('.panel.config .panel-head')).includes('200 von 200'), 'die Spielerin sieht "200 von 200 Bildern"');
    await mod.evaluate(() => document.querySelector('.fm-setup').scrollTo(0, 99999));
    await sleep(1500);
    await shot(mod, '01-200-bilder');
    check(/100 Duelle pro Person/.test(await mod.textContent('.start-note')), 'automatisch: 100 Duelle pro Person bei 200 Bildern');

    // ein paar Namen, der Rest bleibt "Bild <Nummer>"
    const fields = mod.locator('.fm-person .fm-name-in');
    for (const [i, n] of ['Erste', 'Zweite', 'Dritte'].entries()) { await fields.nth(i).fill(n); await fields.nth(i).press('Enter'); }
    await sleep(600);

    await mod.click('.panel-foot .btn.primary');
    await voter.waitForSelector('.fm-card');
    check((await voter.textContent('.fm-hint')).includes('Duell 1 von 100'), '100 Duelle');
    // Mira stimmt alle 100 Duelle ab: immer links
    const seen = new Set();
    let done = false;
    const t1 = Date.now();
    for (let i = 0; i < 130 && !done; i++) {
      if (await voter.locator('.fm-center h2', { hasText: 'Fertig' }).count()) { done = true; break; }
      const cards = voter.locator('.fm-card');
      if (!(await cards.count())) { await sleep(200); continue; }
      for (const l of await voter.$$eval('.fm-card', (els) => els.map((e) => e.getAttribute('aria-label')))) seen.add(l);
      await cards.first().click();
      await sleep(650);
    }
    check(done, `alle 100 Duelle abgestimmt (${Math.round((Date.now() - t1) / 1000)} s)`);
    check(seen.size >= 195, `beim Abstimmen wurden ${seen.size} verschiedene der 200 Bilder gesehen (gesammelt beim Klicken, in der Auswahl selbst sind es immer alle 200)`);
    await sleep(500);
    check((await mod.textContent('.fm-host')).includes('1 Stimmzettel fertig'), 'der Moderator sieht den fertigen Stimmzettel');
    await mod.locator('.fm-host .btn.primary').click();
    await mod.locator('.fm-host .btn.primary').click();
    await mod.waitForSelector('.fm-podium');
    await voter.waitForSelector('.fm-podium');
    await sleep(1500);
    check(await voter.locator('.fm-row').count() === 200, 'die Wertung hat 200 Zeilen');
    check((await voter.textContent('.fm-results')).includes('100 Stimmen'), '100 Stimmen in der Wertung');
    const imgs = await voter.$$eval('.fm-podium img', (els) => els.every((i) => i.complete && i.naturalWidth > 0));
    check(imgs, 'die Bilder auf dem Podest laden');
    await shot(voter, '02-ergebnis-200');
  } finally {
    await browser.close();
    await app.close();
  }
  console.log(errors ? `${errors} Fehler` : 'Keine Fehler');
  process.exit(errors ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
