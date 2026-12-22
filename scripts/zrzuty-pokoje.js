'use strict';
// (011) Zrzuty i sprawdzenia ekranów pokoi: strona startowa (telefon, komputer, TV), tworzenie gry, lobby z kodem, kod
// w trakcie gry, zły kod, wygasła gra, podgląd bez klucza, odświeżenie TV i telefonu, powrót po zerwaniu połączenia.
// Użycie: PORT=3311 node scripts/zrzuty-pokoje.js [katalog]   (wymaga Google Chrome; poza `npm test`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const puppeteer = require('puppeteer-core');
const { uruchom } = require('../server');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bystrzak-pokoje'));
const PORT = Number(process.env.PORT || 3311);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL_ = `http://127.0.0.1:${PORT}`;
const TEL = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const MALY = { width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const KOMP = { width: 1440, height: 900, deviceScaleFactor: 1 };
const TV = { width: 1920, height: 1080, deviceScaleFactor: 1 };
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const problemy = [];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await uruchom({ port: PORT, cicho: true, host: '127.0.0.1', publicUrl: 'https://bystrzak.example/' });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio', '--no-first-run', '--lang=pl-PL'] });
  async function strona(adres, vp, ctx) {
    const p = await (ctx || await browser.createBrowserContext()).newPage();
    await p.setViewport(vp);
    await p.evaluateOnNewDocument(() => { speechSynthesis.speak = () => { window.__mowil = true; }; });
    p.on('console', (m) => { if (m.type() === 'error' && !/navigator\.vibrate/.test(m.text())) problemy.push(`${adres} konsola: ${m.text()}`); });
    p.on('pageerror', (e) => problemy.push(`${adres} błąd strony: ${e.message}`));
    await p.goto(URL_ + adres, { waitUntil: 'load' });
    return p;
  }
  async function zrzut(p, nazwa, ms = 900) {
    await czekaj(ms);
    const f = path.join(OUT, nazwa + '.png');
    await p.screenshot({ path: f });
    const poza = await p.evaluate(() => {
      const w = document.documentElement;
      const zle = w.scrollWidth > innerWidth ? ['strona szersza niż ekran'] : [];
      for (const e of document.querySelectorAll('.karta *, .brak-srodek *, .lobby-lewa *, .podpowiedz *, .kod-gry')) {
        const r = e.getBoundingClientRect();
        if (r.width && !e.closest('svg') && (r.left < -1 || r.right > innerWidth + 1 || (e.closest('#scena, #brak-gry') && r.bottom > innerHeight + 1))) zle.push('poza ekranem: ' + (e.className || e.tagName));
      }
      return zle;
    });
    for (const x of poza) problemy.push(`${nazwa}: ${x}`);
    console.log('  ' + f);
  }
  const ekran = (p, k) => p.waitForSelector('#ekran.' + k, { timeout: 8000 });

  try {
    // ── strona startowa ──
    await zrzut(await strona('/', TEL), '01-start-telefon');
    await zrzut(await strona('/', MALY), '02-start-maly-telefon');
    const komp = await strona('/', KOMP);
    await komp.type('.pk-pole', 'k0q'); // zero odrzucone z podpowiedzią
    assert.deepEqual(await komp.$eval('.pk', (f) => [f.querySelector('input').value, f.querySelector('.pk-uwaga').textContent, f.querySelector('button').disabled]), ['KQ', 'W kodach nie ma 0, O, 1, I ani L', true]);
    await zrzut(komp, '03-start-komputer');
    await zrzut(await strona('/', TV), '04-start-tv');

    // ── tworzenie gry i lobby ──
    const ctxTv = await browser.createBrowserContext();
    const tv = await strona('/', TV, ctxTv);
    await tv.click('a.stworz');
    await tv.waitForFunction(() => /^\/tv\/[A-Z2-9]{4}$/.test(location.pathname));
    const kod = (await tv.evaluate(() => location.pathname)).slice(4);
    const { gra } = srv.pokoje.get(kod);
    await zrzut(tv, '05-tv-wlacz-ekran', 1300);
    await tv.click('#wlacz');
    await zrzut(tv, '06-tv-lobby-puste', 1500);

    const tel = await strona('/', TEL);
    await tel.type('.pk-pole', kod.toLowerCase());
    await zrzut(tel, '07-start-kod-wpisany', 400);
    await tel.tap('.pk-idz');
    await ekran(tel, 'ekran-dolacz');
    assert.equal(await tel.evaluate(() => location.pathname), '/p/' + kod);
    await zrzut(tel, '08-telefon-dolacz');
    await tel.type('#imie', 'Ola');
    await tel.tap('button[type=submit]');
    await ekran(tel, 'ekran-lobby');
    for (const [i, a] of [['Kuba', '🐸'], ['Zosia', '🦄']]) gra.dolacz({ imie: i, awatar: a });
    srv.pokoje.get(kod).rozeslij();
    await zrzut(tv, '09-tv-lobby');

    // ── podgląd bez klucza (inna przeglądarka) ──
    const podglad = await strona('/tv/' + kod, TV);
    await podglad.waitForSelector('.lobby');
    await zrzut(podglad, '10-podglad-lobby', 1300);
    await podglad.keyboard.press('Space');
    await podglad.keyboard.press('Enter');
    await czekaj(300);
    assert.equal(gra.faza, 'lobby', 'podgląd nie steruje');
    assert.equal(await podglad.$eval('[data-akcja="start"]', (b) => getComputedStyle(b).display), 'none');

    // ── gra z małym kodem; odświeżenie TV i telefonu ──
    await tv.keyboard.press('Space');
    for (let i = 0; i < 200 && gra.faza !== 'kategoria'; i++) await czekaj(50);
    await zrzut(tv, '11-tv-kategoria', 1200);
    for (let i = 0; i < 20 && gra.faza !== 'pytanie'; i++) { await tv.keyboard.press('Space'); await czekaj(120); }
    await zrzut(tv, '12-tv-pytanie', 1300);
    await zrzut(podglad, '13-podglad-pytanie', 100);
    const id = gra.gracze[0].id;
    await tv.reload({ waitUntil: 'load' });
    await tv.waitForSelector('.pytanie-sc');
    assert.equal(await tv.evaluate(() => window.BystrzakTV.podglad), false, 'po odświeżeniu TV dalej steruje');
    await tel.reload({ waitUntil: 'load' });
    await tel.waitForFunction(() => /^(ekran ekran-(pytanie|odpowiedz|liczba))/.test(document.getElementById('ekran').className), { timeout: 8000 });
    assert.equal(gra.gracze.length, 3, 'odświeżony telefon to ten sam gracz');
    assert.ok(gra.gracze.find((g) => g.id === id).online);
    assert.equal(await podglad.evaluate(() => !!window.__mowil), false, 'podgląd nie czyta na głos');

    // ── ten sam telefon w drugim pokoju: imię pamiętane, token osobny; potem powrót do pierwszego ──
    const B = srv.nowyPokoj();
    await tel.goto(URL_ + '/p/' + B.kod, { waitUntil: 'load' });
    await ekran(tel, 'ekran-dolacz');
    assert.equal(await tel.$eval('#imie', (e) => e.value), 'Ola');
    await tel.tap('button[type=submit]');
    await ekran(tel, 'ekran-lobby');
    await tel.goto(URL_ + '/p/' + kod, { waitUntil: 'load' });
    await tel.waitForFunction(() => !document.getElementById('pasek').hidden, { timeout: 8000 });
    assert.equal(gra.gracze.length, 3);

    // ── zły kod ──
    const zly = await strona('/p/zzzz', TEL);
    await zly.waitForSelector('#brak-gry');
    await zrzut(zly, '14-zly-kod-telefon');
    await zly.type('.brak-gry .pk-pole', B.kod);
    await zly.tap('.brak-gry .pk-idz');
    await ekran(zly, 'ekran-dolacz');
    const zlyTv = await strona('/tv/ZZZZ', TV);
    await zlyTv.waitForSelector('#brak-gry');
    await zrzut(zlyTv, '15-zly-kod-tv');
    await zrzut(await strona('/p/ZZZZ', MALY), '16-zly-kod-maly-telefon');

    // ── gra wygasła w trakcie ──
    srv.pokoje.get(kod).zamknij();
    srv.pokoje.delete(kod);
    await tel.waitForSelector('#brak-gry');
    await zrzut(tel, '17-wygasla-telefon');
    await tv.waitForSelector('#brak-gry');
    await zrzut(tv, '18-wygasla-tv');
    await tv.click('.brak-nowa');
    await tv.waitForFunction((k) => /^\/tv\/[A-Z2-9]{4}$/.test(location.pathname) && !location.pathname.endsWith(k), {}, kod);
  } finally {
    await browser.close();
    await srv.close();
  }
  if (problemy.length) { console.log('PROBLEMY:\n- ' + problemy.join('\n- ')); process.exitCode = 1; } else console.log('OK');
}

main().catch((e) => { console.error(e); if (problemy.length) console.error(problemy.join('\n')); process.exit(1); });
