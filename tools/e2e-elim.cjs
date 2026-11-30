// Spielt "Der Dümmste fliegt" mit Moderator und drei Spielern bis zum Sieger und macht Screenshots.
//   node tools/e2e-elim.cjs [outDir] [lives|points]
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const style = process.argv[3] === 'points' ? 'points' : 'lives';
const out = path.resolve(process.argv[2] || path.join(__dirname, `../shots/elim-${style}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
let errors = 0;
const check = (ok, text) => { if (!ok) { errors++; console.log('FEHLER:', text); } else console.log('ok:', text); };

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
const phase = (page) => page.evaluate(() => document.querySelector('.interlude.elim') ? 'elim' : document.querySelector('.interlude.ended') ? 'ended' : document.querySelector('.board') ? 'board' : document.querySelector('.clue-stage') ? 'clue' : document.querySelector('.interlude') ? 'interlude' : '?');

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
    const names = ['Mira', 'Tobi', 'Lena'];
    const players = [];
    for (const n of names) {
      const p = await open(browser, base, n);
      await p.fill('#joincode', code); await p.click('.join-code-row >> text=Beitreten'); await p.waitForSelector('.room');
      players.push(p);
    }
    await mod.click('.pack-card:has-text("Geografie") .pack-main');
    // Regel einschalten
    await mod.click('.panel-head.tabs >> text=Regeln');
    await mod.click('text=Der Dümmste fliegt');
    await mod.waitForSelector('text=So fliegt man raus');
    if (style === 'lives') {
      await mod.locator('.field:has-text("So fliegt man raus") .seg button', { hasText: 'Falsche Antwort' }).click();
      await mod.waitForSelector('text=Leben pro Spieler');
    } else if (style === 'points') {
      await mod.locator('.field:has-text("So fliegt man raus") .seg button', { hasText: 'Wenigste Punkte' }).click();
      await mod.waitForSelector('text=Es fliegt jemand alle');
    }
    if (style === 'points') await mod.locator('.field:has-text("Es fliegt jemand alle") .seg button', { hasText: /^2$/ }).click();
    await sleep(300);
    await shot(mod, '01-lobby-regel');
    await mod.click('.panel-head.tabs >> text=Pakete');
    const summary = await players[0].textContent('.summary');
    check(style === 'points' ? /Der Dümmste fliegt\s*an, alle 2 Fragen/.test(summary) : /Der Dümmste fliegt\s*an, falsche Antwort, 2 Leben/.test(summary), 'Spieler sehen die Regel in der Zusammenfassung');
    check(/Finale\s*entfällt/.test(summary), 'Finale steht auf "entfällt"');
    await mod.click('.panel-foot >> text=Spiel starten');
    await mod.waitForSelector('.board');
    await sleep(300);
    const banner = await players[0].textContent('.turn-banner');
    check(style === 'points' ? /Rauswurf|fliegt/.test(banner) : /Runde 1: Frage 1 von 2 für jeden/.test(banner), 'Hinweis zur Spielart im Board');

    let eliminations = 0;
    let shotElim = false;
    for (let i = 0; i < 40; i++) {
      const ph = await phase(mod);
      if (ph === 'ended') break;
      if (ph === 'elim') {
        eliminations++;
        const text = await mod.textContent('.interlude.elim');
        console.log(`Rauswurf ${eliminations}:`, text.replace(/\s+/g, ' ').slice(0, 120));
        if (!shotElim) {
          shotElim = true;
          await shot(mod, '02-rauswurf-moderator');
          for (const p of players) await shot(p, `02-rauswurf-${(await p.textContent('.cam-name')).trim()}`);
        }
        await mod.keyboard.press('KeyN');
        await sleep(400);
        continue;
      }
      if (ph === 'interlude') { await mod.keyboard.press('KeyN'); await sleep(300); continue; }
      if (ph === 'board') {
        await mod.locator('.board.pickable .tile:not(.used)').first().click();
        await sleep(250);
        await mod.keyboard.press('KeyB');
        await sleep(250);
        // abwechselnd falsch und richtig
        await mod.keyboard.press(style === 'lives' || i % 2 === 0 ? 'KeyF' : 'KeyR');
        await sleep(250);
        if (await mod.locator('.mod-hint.live').count()) { await mod.keyboard.press('KeyA'); await sleep(250); }
        await mod.keyboard.press('KeyN');
        await sleep(350);
        continue;
      }
      // Antwort ist aufgedeckt: weiter
      if (await mod.locator('.mod-now >> text=Weiter').count()) { await mod.keyboard.press('KeyN'); await sleep(350); continue; }
      // ein Risiko-Feld oder eine offene Frage: der Moderator löst sie auf
      const resolve = mod.locator('.mod-now >> text=Auflösen');
      if (await resolve.count()) { await resolve.first().click(); await sleep(300); continue; }
      await sleep(300);
    }
    await sleep(400);
    if (await mod.locator('.interlude.ended').count() !== 1) {
      console.log('--- Spiel ist nicht zu Ende. Bühne:', (await mod.textContent('.stage')).replace(/\s+/g, ' ').slice(0, 300));
      console.log('--- Moderator-Panel:', (await mod.textContent('.modpanel')).replace(/\s+/g, ' ').slice(0, 300));
      await shot(mod, '99-haengt');
    }
    check(await mod.locator('.interlude.ended').count() === 1, 'das Spiel endet mit dem Endstand');
    check(style === 'points' ? eliminations === 2 : eliminations >= 2, `zwei Rauswürfe bei drei Teilnehmern (Bildschirme: ${eliminations})`);
    const title = await mod.textContent('.interlude.ended h2');
    console.log('Titel:', title);
    check(/bleibt übrig und gewinnt/.test(title), 'Titel nennt den Übriggebliebenen');
    const ranks = await mod.$$eval('.ranking li', (els) => els.map((e) => ({ out: e.classList.contains('out'), name: e.querySelector('strong').textContent })));
    console.log('Rangliste:', JSON.stringify(ranks));
    check(ranks.length === 3 && !ranks[0].out && ranks[1].out && ranks[2].out, 'erst der Sieger, dann die zwei Ausgeschiedenen');
    await shot(mod, '03-endstand');
    await shot(players[0], '03-endstand-spieler');
  } finally {
    await browser.close();
    await app.close();
  }
  console.log(errors ? `${errors} Fehler` : 'Keine Fehler');
  process.exit(errors ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
