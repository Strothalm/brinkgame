// Facematch im Browser: Moderator trägt Teilnehmer mit Bildern ein, vier Leute stimmen ab, Ergebnis, neue Runde.
//   node tools/e2e-facematch.cjs [outDir]       PHONE=1: Mira spielt auf einem iPhone (Emulation)
const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { chromium, devices } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(__dirname, '../shots/facematch'));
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
const PEOPLE = [['Anna', [255, 90, 77]], ['Ben', [88, 214, 255]], ['Cem', [125, 255, 154]], ['Dora', [255, 197, 49]]];

async function open(browser, base, name, bad) {
  const phone = process.env.PHONE && name === 'Mira';
  const ctx = await browser.newContext(phone ? devices['iPhone 13'] : { viewport: { width: 1400, height: 850 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { errors++; console.log(`[${name}] FEHLER:`, e.message); });
  page.on('response', (r) => { if (r.status() >= 400 && /\/fm\//.test(r.url())) bad.push(`${name}: ${r.status()} ${r.url()}`); });
  await page.goto(base);
  await page.fill('.home-name input', name);
  await page.click('text=Spielen');
  await page.click('.server-row >> text=Verbinden');
  await page.waitForSelector('.join-bar');
  return page;
}
const imagesLoaded = (page, sel) => page.$$eval(sel, (els) => els.length > 0 && els.every((i) => i.complete && i.naturalWidth > 0));

async function voteAll(page) {
  for (let i = 0; i < 20; i++) {
    if (await page.locator('.fm-center h2', { hasText: 'Fertig' }).count()) return true;
    const cards = page.locator('.fm-card');
    if (!(await cards.count())) { await sleep(300); continue; }
    const names = await page.$$eval('.fm-name', (els) => els.map((e) => e.textContent.trim()));
    // immer der alphabetisch frühere gewinnt: Anna vor Ben vor Cem vor Dora
    const idx = names[0] < names[1] ? 0 : 1;
    if (i === 2) await page.keyboard.press(idx === 0 ? 'ArrowLeft' : 'ArrowRight'); else await cards.nth(idx).click();
    await sleep(750);
  }
  return !!(await page.locator('.fm-center h2', { hasText: 'Fertig' }).count());
}

(async () => {
  const { createServer } = await import('../server/src/index.js');
  const app = createServer({ webDir: path.join(__dirname, '../client/dist') });
  const addr = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}/`;
  const browser = await chromium.launch();
  const bad = [];
  const shot = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`) });
  try {
    const mod = await open(browser, base, 'Johann', bad);
    await mod.click('text=Lobby erstellen');
    await mod.click('.modal-foot >> text=Erstellen');
    await mod.waitForSelector('.room');
    const code = (await mod.textContent('.code-chip b')).trim();
    const names = ['Mira', 'Tobi', 'Lena'];
    const players = [];
    for (const n of names) {
      const p = await open(browser, base, n, bad);
      await p.fill('#joincode', code); await p.click('.join-code-row >> text=Beitreten'); await p.waitForSelector('.room');
      players.push(p);
    }
    // Spielart wählen
    await mod.locator('.game-switch .seg button', { hasText: 'Facematch' }).click();
    await mod.waitForSelector('.fm-form');
    check(await players[0].locator('.fm-form').count() === 0, 'Spieler sehen kein Formular zum Eintragen');
    check((await players[0].textContent('.fm-setup')).includes('Moderator trägt gleich'), 'Spieler sehen den Hinweis auf den Moderator');
    check(await mod.locator('.panel-foot .btn.primary').isDisabled(), 'Start ist gesperrt, solange niemand eingetragen ist');

    // Teilnehmer eintragen: Anna bis Cem per Dateiauswahl, Dora per Einfügen
    for (const [name, rgb] of PEOPLE.slice(0, 3)) {
      await mod.setInputFiles('.fm-pick input', { name: `${name}.png`, mimeType: 'image/png', buffer: makePng(120, 144, rgb) });
      await mod.fill('#fm-name', name);
      await mod.click('.fm-form >> text=Hinzufügen');
      await mod.waitForFunction((n) => [...document.querySelectorAll('.fm-person strong')].some((e) => e.textContent === n), name);
    }
    // ohne Name oder Bild kommt ein Hinweis, nichts wird eingetragen
    await mod.fill('#fm-name', 'Nur Name');
    await mod.click('.fm-form >> text=Hinzufügen');
    check((await mod.textContent('.fm-msg')).includes('Wähle ein Bild'), 'ohne Bild kommt ein Hinweis');
    await mod.fill('#fm-name', '');
    const dora = PEOPLE[3];
    await mod.evaluate(async ([png]) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'einfuegen.png', { type: 'image/png' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, [makePng(120, 144, dora[1]).toString('base64')]);
    await mod.waitForSelector('.fm-pick img');
    check((await mod.textContent('.fm-msg')).includes('Zwischenablage'), 'Bild aus der Zwischenablage wird erkannt');
    await mod.fill('#fm-name', dora[0]);
    await mod.click('.fm-form >> text=Hinzufügen');
    await mod.waitForFunction(() => document.querySelectorAll('.fm-person').length === 4);
    await sleep(500);
    check(await imagesLoaded(mod, '.fm-gallery img'), 'alle Bilder laden beim Moderator');
    check(await imagesLoaded(players[0], '.fm-gallery img'), 'alle Bilder laden bei den Spielern');
    check((await players[1].$$eval('.fm-person strong', (e) => e.map((x) => x.textContent))).join() === 'Anna,Ben,Cem,Dora', 'Spieler sehen alle vier Namen');
    check(await players[0].locator('.fm-del').count() === 0, 'Spieler können niemanden löschen');
    await shot(mod, '01-lobby-moderator');
    await shot(players[0], '01-lobby-spieler');

    // Löschen braucht einen zweiten Klick
    const del = mod.locator('.fm-person', { hasText: 'Dora' }).locator('.fm-del');
    await del.click();
    check((await del.textContent()) === 'Sicher?', 'Löschen fragt noch einmal nach');
    await sleep(3300);
    check((await del.textContent()) === 'Löschen' && (await mod.locator('.fm-person').count()) === 4, 'ohne zweiten Klick passiert nichts');

    // Abstimmung
    await mod.click('.panel-foot .btn.primary');
    await mod.waitForSelector('.fm-card');
    await sleep(400);
    check((await mod.textContent('.fm-hint')).includes('Duell 1 von 6'), 'sechs Duelle bei vier Teilnehmern');
    check(await imagesLoaded(players[0], '.fm-card img'), 'Duell-Bilder laden');
    await shot(players[0], '02-duell-spieler');
    await shot(mod, '02-duell-moderator');
    check((await mod.textContent('.fm-host')).includes('Stimmzettel'), 'Moderatorleiste sichtbar');
    const finished = await Promise.all([mod, ...players].map(voteAll));
    check(finished.every(Boolean), 'alle vier haben alle Duelle abgestimmt');
    await sleep(500);
    check((await mod.textContent('.fm-host')).includes('4 Stimmzettel fertig'), 'Moderator sieht 4 fertige Stimmzettel');
    check(await players[0].locator('.fm-podium').count() === 0, 'vor der Auswertung sieht niemand ein Ergebnis');
    await shot(players[0], '03-fertig-spieler');

    // Ergebnis: zweiter Klick nötig
    await mod.locator('.fm-host .btn.primary').click();
    check((await mod.textContent('.fm-host .btn.primary')).includes('Wirklich auswerten'), 'Auswerten fragt noch einmal nach');
    await mod.locator('.fm-host .btn.primary').click();
    await mod.waitForSelector('.fm-podium');
    await players[0].waitForSelector('.fm-podium');
    await sleep(500);
    for (const [who, page] of [['Moderator', mod], ['Spieler', players[0]]]) {
      const podium = await page.$$eval('.fm-pod .fm-big, .fm-pod .fm-name', (els) => els.map((e) => e.textContent.trim()));
      check(podium.join() === 'Anna,Ben,Cem', `${who}: Podest Anna, Ben, Cem (war: ${podium.join()})`);
      const rows = await page.$$eval('.fm-row .fm-who', (els) => els.map((e) => e.textContent.trim()));
      check(rows.join() === 'Anna,Ben,Cem,Dora', `${who}: Wertung Anna, Ben, Cem, Dora (war: ${rows.join()})`);
      check(await imagesLoaded(page, '.fm-results img'), `${who}: Bilder im Ergebnis laden`);
    }
    const picks = await players[0].textContent('.fm-picks');
    check(picks.includes('Du') && picks.includes('Johann') && picks.includes('Lena'), 'wer hat wen vorn: alle Abstimmenden stehen drin');
    check((await players[0].textContent('.fm-results')).includes('24 Stimmen'), '24 Stimmen in der Wertung');
    check(await players[0].locator('.fm-host').count() === 0, 'Spieler haben keine Moderatorleiste');
    await shot(mod, '04-ergebnis-moderator');
    await shot(players[0], '04-ergebnis-spieler');

    // neue Runde
    await mod.locator('.fm-host .btn').click();
    check((await mod.textContent('.fm-host .btn')).includes('Wirklich alle Stimmen löschen'), 'Neue Runde fragt noch einmal nach');
    await mod.locator('.fm-host .btn').click();
    await mod.waitForSelector('.fm-form');
    await players[0].waitForSelector('.fm-gallery');
    check(await mod.locator('.fm-person').count() === 4, 'die Teilnehmer bleiben nach der neuen Runde');
    check(await players[0].locator('.fm-podium').count() === 0, 'das Ergebnis ist weg');
    await mod.locator('.game-switch .seg button', { hasText: 'Quizshow' }).click();
    await mod.waitForSelector('.panel-head.tabs');
    check(await mod.locator('.fm-form').count() === 0, 'zurück zur Quizshow geht');
    check(bad.length === 0, `keine Bilder mit Fehlerantwort${bad.length ? ': ' + bad[0] : ''}`);
  } finally {
    await browser.close();
    await app.close();
  }
  console.log(errors ? `${errors} Fehler` : 'Keine Fehler');
  process.exit(errors ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
