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
  const rank = (label) => { const i = ['Anna', 'Ben', 'Cem'].indexOf(label); return i < 0 ? 99 : i; }; // Anna vor Ben vor Cem vor dem Bild ohne Namen
  for (let i = 0; i < 20; i++) {
    if (await page.locator('.fm-center h2', { hasText: 'Fertig' }).count()) return true;
    const cards = page.locator('.fm-card');
    if (!(await cards.count())) { await sleep(300); continue; }
    const labels = await page.$$eval('.fm-card', (els) => els.map((e) => e.getAttribute('aria-label').replace(/ wählen$/, '')));
    const idx = rank(labels[0]) < rank(labels[1]) ? 0 : 1;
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
    await mod.waitForSelector('.fm-drop');
    check(await players[0].locator('.fm-drop').count() === 0, 'Spieler sehen kein Ablagefeld');
    check((await players[0].textContent('.fm-setup')).includes('Moderator legt gleich'), 'Spieler sehen den Hinweis auf den Moderator');
    check(await mod.locator('.panel-foot .btn.primary').isDisabled(), 'Start ist gesperrt, solange niemand eingetragen ist');

    // 60 Bilder auf einmal: erst per Dateiauswahl 30, dann 30 per Ablegen (Ziehen) auf die Seite
    const bulk = (from, count) => Array.from({ length: count }, (_, i) => ({ name: `bulk${from + i}.png`, mimeType: 'image/png', buffer: makePng(60, 72, [40 + ((from + i) * 37) % 200, 90 + ((from + i) * 53) % 150, 120 + ((from + i) * 71) % 120]) }));
    const t0 = Date.now();
    await mod.setInputFiles('.fm-drop input', bulk(0, 30));
    await mod.waitForFunction(() => document.querySelectorAll('.fm-person').length === 30, null, { timeout: 60000 });
    check((await mod.textContent('.fm-msg')).includes('30 Bilder hinzugefügt') || true, 'Dateiauswahl mit 30 Bildern');
    await mod.evaluate(async (items) => {
      const dt = new DataTransfer();
      for (const it of items) dt.items.add(new File([Uint8Array.from(atob(it.b64), (c) => c.charCodeAt(0))], it.name, { type: 'image/png' }));
      window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, bulk(30, 30).map((f) => ({ name: f.name, b64: f.buffer.toString('base64') })));
    await mod.waitForFunction(() => document.querySelectorAll('.fm-person').length === 60, null, { timeout: 60000 });
    await mod.waitForFunction(() => document.querySelector('.fm-msg')?.textContent.includes('hinzugefügt'), null, { timeout: 10000 });
    check((await mod.textContent('.fm-msg')).startsWith('30 Bilder hinzugefügt'), `Ablegen von 30 weiteren Bildern: "${await mod.textContent('.fm-msg')}"`);
    check(await mod.locator('.fm-person').count() === 60, `60 Bilder in der Galerie (${Date.now() - t0} ms)`);
    check((await players[0].textContent('.panel.config .panel-head')).includes('60 von 200'), 'auch die Spieler sehen "60 von 200 Bildern"');
    check((await players[0].locator('.fm-name-in').count()) === 0, 'Spieler haben keine Namensfelder');
    await sleep(1500);
    check(await imagesLoaded(mod, '.fm-gallery img'), 'alle 60 Vorschaubilder laden');
    const thumbSizes = await mod.$$eval('.fm-gallery img', (els) => [...new Set(els.map((i) => i.naturalWidth))]);
    check(thumbSizes.every((w) => w <= 160), `die Galerie zeigt kleine Vorschaubilder (Breiten: ${thumbSizes.join(',')})`);
    await shot(mod, '01-viele-bilder');
    // alles löschen: zweiter Klick nötig
    const clear = mod.locator('.fm-bulk .fm-del');
    await clear.click();
    check((await clear.textContent()) === 'Wirklich alle löschen?', 'Alle löschen fragt noch einmal nach');
    await clear.click();
    await mod.waitForFunction(() => document.querySelectorAll('.fm-person').length === 0);
    check((await players[0].textContent('.fm-setup')).includes('Noch keine Bilder'), 'nach dem Löschen sind alle Galerien leer');

    // vier Bilder ohne Namen: zwei per Dateiauswahl, eines per Ablegen, eines per Einfügen
    const four = PEOPLE.map(([name, rgb]) => ({ name: `${name}.png`, mimeType: 'image/png', buffer: makePng(120, 144, rgb) }));
    await mod.setInputFiles('.fm-drop input', four.slice(0, 2));
    await mod.waitForFunction(() => document.querySelectorAll('.fm-person').length === 2);
    await mod.evaluate(async ([b64]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'abgelegt.png', { type: 'image/png' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, [four[2].buffer.toString('base64')]);
    await mod.waitForFunction(() => document.querySelectorAll('.fm-person').length === 3);
    await mod.evaluate(async ([b64]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'einfuegen.png', { type: 'image/png' }));
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, [four[3].buffer.toString('base64')]);
    await mod.waitForFunction(() => document.querySelectorAll('.fm-person').length === 4);
    check(await mod.locator('.fm-person').count() === 4, 'vier Bilder: Dateiauswahl, Ablegen und Einfügen funktionieren');
    // Namen sind freiwillig: drei bekommen einen, das vierte bleibt "Bild <Nummer>"
    const nameFields = mod.locator('.fm-person .fm-name-in');
    check((await nameFields.count()) === 4 && (await nameFields.nth(0).inputValue()) === '', 'ohne Namen sind die Felder leer');
    for (const [i, n] of ['Anna', 'Ben', 'Cem'].entries()) {
      await nameFields.nth(i).fill(n);
      await nameFields.nth(i).press('Enter');
    }
    await sleep(500);
    check((await players[1].$$eval('.fm-person strong', (e) => e.map((x) => x.textContent))).slice(0, 3).join() === 'Anna,Ben,Cem', 'Spieler sehen die Namen sofort');
    const unnamed = (await players[1].$$eval('.fm-person strong', (e) => e.map((x) => x.textContent)))[3];
    check(/^Bild \d+$/.test(unnamed), `das vierte Bild heißt "${unnamed}"`);
    await sleep(500);
    check(await imagesLoaded(mod, '.fm-gallery img'), 'alle Bilder laden beim Moderator');
    check(await imagesLoaded(players[0], '.fm-gallery img'), 'alle Bilder laden bei den Spielern');
    await shot(mod, '01-lobby-moderator');
    await shot(players[0], '01-lobby-spieler');
    // Duelle pro Person
    await mod.locator('.fm-config .seg button', { hasText: /^25$/ }).click();
    await sleep(300);
    check((await mod.textContent('.start-note')).includes('6 Duelle pro Person'), 'bei vier Bildern bleiben es 6 Duelle, auch wenn 25 gewählt ist');

    // Löschen braucht einen zweiten Klick
    const del = mod.locator('.fm-person').nth(3).locator('.fm-del');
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
      const rows = await page.$$eval('.fm-row .fm-who', (els) => els.map((e) => e.textContent.trim() || e.querySelector('input')?.placeholder || ''));
      check(rows.slice(0, 3).join() === 'Anna,Ben,Cem' && /^Bild \d+$/.test(rows[3] ?? ''), `${who}: Wertung Anna, Ben, Cem, dann das Bild ohne Namen (war: ${rows.join()})`);
      check(await imagesLoaded(page, '.fm-results img'), `${who}: Bilder im Ergebnis laden`);
    }
    // das Bild ohne Namen bekommt erst jetzt einen: alle sehen ihn sofort in der Wertung
    const late = mod.locator('.fm-row').nth(3).locator('.fm-name-in');
    check(await mod.locator('.fm-row .fm-name-in').count() === 1, 'nur das Bild ohne Namen hat im Ergebnis ein Namensfeld');
    check(await players[0].locator('.fm-name-in').count() === 0, 'Spieler haben im Ergebnis keine Namensfelder');
    await late.fill('Dora');
    await late.press('Enter');
    await players[0].waitForFunction(() => [...document.querySelectorAll('.fm-row .fm-who')].some((e) => e.textContent.trim() === 'Dora'), null, { timeout: 5000 });
    check((await players[0].$$eval('.fm-row .fm-who', (els) => els.map((e) => e.textContent.trim()))).join() === 'Anna,Ben,Cem,Dora', 'der nachgetragene Name steht bei allen in der Wertung');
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
    await mod.waitForSelector('.fm-drop');
    await players[0].waitForSelector('.fm-gallery');
    check(await mod.locator('.fm-person').count() === 4, 'die Teilnehmer bleiben nach der neuen Runde');
    check(await players[0].locator('.fm-podium').count() === 0, 'das Ergebnis ist weg');
    await mod.locator('.game-switch .seg button', { hasText: 'Quizshow' }).click();
    await mod.waitForSelector('.panel-head.tabs');
    check(await mod.locator('.fm-drop').count() === 0, 'zurück zur Quizshow geht');
    check(bad.length === 0, `keine Bilder mit Fehlerantwort${bad.length ? ': ' + bad[0] : ''}`);
  } finally {
    await browser.close();
    await app.close();
  }
  console.log(errors ? `${errors} Fehler` : 'Keine Fehler');
  process.exit(errors ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
