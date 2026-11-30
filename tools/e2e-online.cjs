// Online ohne Sprachchat: Spieler tippen ihre Antworten, nach jeder Runde wird abgestimmt ("Der Dümmste fliegt").
//   node tools/e2e-online.cjs [outDir]
const path = require('node:path');
const fs = require('node:fs');
const { chromium, devices } = require('playwright');
const out = path.resolve(process.argv[2] || path.join(__dirname, '../shots/online'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
let errors = 0;
const check = (ok, text) => { if (!ok) { errors++; console.log('FEHLER:', text); } else console.log('ok:', text); };

// PHONE=1: Mira spielt auf einem iPhone (Emulation)
async function open(browser, base, name) {
  const phone = process.env.PHONE && name === 'Mira';
  const ctx = await browser.newContext(phone ? devices['iPhone 13'] : { viewport: { width: 1400, height: 850 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { errors++; console.log(`[${name}] FEHLER:`, e.message); });
  await page.goto(base);
  await page.fill('.home-name input', name);
  await page.click('text=Spielen');
  await page.click('.server-row >> text=Verbinden');
  await page.waitForSelector('.join-bar');
  return page;
}
const where = (page) => page.evaluate(() => (
  document.querySelector('.interlude.vote') ? 'vote' : document.querySelector('.interlude.elim') ? 'elim' : document.querySelector('.interlude.ended') ? 'ended'
    : document.querySelector('.board') ? 'board' : document.querySelector('.clue-stage') ? 'clue' : '?'));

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
    await mod.click('.panel-head.tabs >> text=Regeln');
    await mod.click('text=Antworten tippen statt sprechen');
    await mod.click('text=Der Dümmste fliegt');
    await mod.waitForSelector('text=So fliegt man raus');
    await mod.locator('.field:has-text("Leben pro Spieler") .seg button', { hasText: /^1$/ }).click();
    await sleep(300);
    await shot(mod, '01-lobby-regeln');
    const summary = await players[0].textContent('.summary');
    check(/Antworten\s*werden getippt/.test(summary), 'Spieler sehen "Antworten werden getippt"');
    check(/an, Abstimmung, 1 Leben/.test(summary), 'Spielart "Abstimmung" mit einem Leben');
    await mod.click('.panel-foot >> text=Spiel starten');
    await mod.waitForSelector('.board');

    let clues = 0; let votes = 0; let sawTyped = false; let sawAttempt = false; let guard = 0;
    while (guard++ < 120) {
      const ph = await where(mod);
      if (ph === 'ended') break;
      if (ph === 'elim') { await sleep(200); await mod.keyboard.press('KeyN'); await sleep(350); continue; }
      if (ph === 'vote') {
        votes++;
        if (votes === 1) await shot(players[0], '02-abstimmung-spieler');
        // alle stimmen für Tobi, Tobi stimmt für Mira
        for (let i = 0; i < players.length; i++) {
          const want = names[i] === 'Tobi' ? 'Mira' : 'Tobi';
          const open = players[i].locator('.vote-opt:not([disabled])');
          if (!(await open.count())) continue; // ausgeschieden: die Knöpfe sind gesperrt
          const btn = open.filter({ hasText: want });
          if (await btn.count()) await btn.first().click();
          else await open.first().click(); // wer nur noch gegen jemand anderen stimmen kann
          await sleep(120);
        }
        await sleep(300);
        if (votes === 1) await shot(mod, '02-abstimmung-moderator');
        await mod.locator('.mod-now >> text=Abstimmung auswerten').click();
        await sleep(400);
        if (votes === 1) { await shot(mod, '03-ergebnis'); check(/Abstimmung nach Runde 1/.test(await mod.textContent('.interlude.elim')), 'Ergebnis der Abstimmung wird gezeigt'); }
        continue;
      }
      if (ph === 'board') {
        await mod.locator('.board.pickable .tile:not(.used)').first().click();
        await sleep(250);
        continue;
      }
      if (ph === 'clue') {
        const release = mod.locator('.mod-now >> text=Antwort freigeben');
        if (await release.count()) { await release.click(); await sleep(300); continue; }
        const who = mod.locator('.mod-who strong').first();
        if (await who.count()) {
          const name = (await who.textContent()).trim();
          const idx = names.indexOf(name);
          if (idx < 0) { await mod.locator('.mod-now >> text=Auflösen').first().click().catch(() => {}); await sleep(300); continue; }
          const p = players[idx];
          const typedBox = p.locator('#typed-answer');
          check(await typedBox.count() === 1, `${name} sieht das Eingabefeld`);
          const others = players.filter((_, i) => i !== idx);
          check((await others[0].locator('#typed-answer').count()) === 0, 'die anderen sehen kein Eingabefeld');
          if (clues === 0) {
            // halb getippt, dann ändert ein anderer Spieler etwas (Mikrofon aus): der Text und der Fokus bleiben
            await typedBox.fill('halb getippt');
            await others[1].locator('.voicebar .btn.round').nth(1).click();
            await sleep(500);
            check((await typedBox.inputValue()) === 'halb getippt' && (await typedBox.evaluate((el) => document.activeElement === el)), 'halb getippter Text und Fokus bleiben erhalten');
          }
          const text = `Antwort von ${name} ${clues}`;
          await typedBox.fill(text);
          await typedBox.press('Enter');
          await mod.waitForSelector(`.mod-typed strong:has-text("${text}")`, { timeout: 5000 });
          sawTyped = true;
          if (clues === 0) {
            await shot(p, '04-tippen-spieler');
            await shot(mod, '04-tippen-moderator');
            const seenByOther = await others[0].textContent('.typed-status');
            check(/eingegangen/.test(seenByOther) && !seenByOther.includes(text), 'andere sehen nur, dass eine Antwort eingegangen ist');
          }
          // Lena liegt immer falsch, die anderen richtig
          await mod.keyboard.press(name === 'Lena' ? 'KeyF' : 'KeyR');
          await mod.waitForSelector('.interlude, .clue-answer, .mod-now >> text=Weiter', { timeout: 5000 }).catch(() => {});
          await sleep(300);
          if (name === 'Lena' && !sawAttempt) {
            const list = await others[0].textContent('.attempt-list').catch(() => '');
            if (list) { sawAttempt = true; check(list.includes(text), 'nach der Bewertung sehen alle die getippte Antwort'); await shot(others[0], '05-aufgedeckt'); }
          }
          clues++;
          await mod.keyboard.press('KeyN');
          await sleep(350);
          continue;
        }
        const next = mod.locator('.mod-now >> text=Weiter');
        if (await next.count()) { await mod.keyboard.press('KeyN'); await sleep(300); continue; }
        // Risiko-Feld oder Sonstiges: auflösen
        await mod.locator('.mod-now >> text=Auflösen').first().click().catch(() => {});
        await sleep(300);
        continue;
      }
      await sleep(300);
    }
    await sleep(400);
    check(await mod.locator('.interlude.ended').count() === 1, 'das Spiel endet');
    const title = await mod.textContent('.interlude.ended h2').catch(() => '');
    console.log('Titel:', title, '| Fragen:', clues, '| Abstimmungen:', votes);
    check(/gewinnt/.test(title), 'es gibt einen Sieger');
    check(sawTyped, 'es wurden Antworten getippt');
    await shot(mod, '06-endstand');
  } finally {
    await browser.close();
    await app.close();
  }
  console.log(errors ? `${errors} Fehler` : 'Keine Fehler');
  process.exit(errors ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
