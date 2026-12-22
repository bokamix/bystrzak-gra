'use strict';
// (010, 012) Zrzuty TV i telefonu: wybór ofiary, losowanie i plansza ataków (1, 3, 10 i 19 rzutów), Tarcza, pytanie
// z ikonami; oraz odkrycie pytania liczbowego. Zegar gry stoi, a pułapki są ustalone, więc zrzuty są powtarzalne.
// Sprawdza: nic poza ekranem, ikony nie zasłaniają imion, powrót telefonu i TV w obu fazach, brak błędów konsoli.
// Użycie: PORT=3312 node scripts/zrzuty-przeszkadzajki.js [katalog]   (wymaga Google Chrome; poza `npm test`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');
const K = require('../shared/konfig');
const { uruchom } = require('../server');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bystrzak-przeszkadzajki'));
const PORT = Number(process.env.PORT || 3312);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const IMIONA = ['Ola', 'Maksymilian Wiel', 'Zuzia', 'Kuba', 'Bartłomiej', 'Ania', 'Tomek', 'Katarzyna W.', 'Staś', 'Magda',
  'Wojtek', 'Hania', 'Aleksandra Now', 'Piotrek', 'Iga', 'Franek', 'Grażyna', 'Leon', 'Weronika', 'Jan'];
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const problemy = [];

function zestaw() {
  const p = [];
  for (const k of ['Historia', 'Geografia', 'Kino']) {
    for (let i = 0; i < 4; i++) {
      p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, jednostka: 'rok', poprawna: 1995, pytanie: `W którym roku miał premierę pierwszy pełnometrażowy film animowany komputerowo „Toy Story” (${k} ${i + 1})?`,
        ciekawostka: 'Wyrenderowanie całego filmu zajęło około 800 tysięcy godzin pracy komputerów.' });
    }
  }
  p.push({ kategoria: 'Finał', typ: 'wybor', trudnosc: 3, pytanie: 'Który ocean jest najgłębszy?', odpowiedzi: ['Spokojny', 'Atlantycki', 'Indyjski', 'Arktyczny'], poprawna: 0 });
  return { tytul: 'Zrzuty pułapek', pytania: p };
}

// Sprawdzenia układu w przeglądarce: elementy poza ekranem, ikony na imionach, nachodzące napisy na planszy ataków.
function uklad() {
  const out = [];
  const pole = document.querySelector('#scena .sc:not(.wychodzi)') || document.querySelector('#ekran');
  const r = (e) => e.getBoundingClientRect();
  const nachodzi = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const przewijany = pole.querySelector('.cel-siatka');
  for (const e of pole.querySelectorAll('*')) {
    const q = r(e);
    if (e.closest('.beben')) continue; // ikony losowania są przycięte celowo
    if (!q.width || !q.height || (przewijany && przewijany.contains(e)) || e.closest('.konfetti, svg')) continue;
    if (q.left < -1 || q.top < -1 || q.right > innerWidth + 1 || q.bottom > innerHeight + 1) out.push('poza ekranem: ' + (e.className || e.tagName));
  }
  if (przewijany && przewijany.scrollHeight > przewijany.clientHeight + 1) out.push('cele się przewijają ' + przewijany.scrollHeight + '>' + przewijany.clientHeight);
  for (const i of pole.querySelectorAll('.pz-ikona')) {
    if (getComputedStyle(i.parentElement).display === 'none') continue;
    for (const n of pole.querySelectorAll('.chip .imie, .na-telefonie, .tresc-box, .liczba-panel')) if (nachodzi(r(i), r(n))) out.push('ikona zasłania: ' + n.textContent.trim().slice(0, 30));
  }
  for (const a of pole.querySelectorAll('.atk')) {
    const k = a.querySelector('.atk-karta');
    if (k) for (const n of a.querySelectorAll('.atk-kto')) if (nachodzi(r(k), r(n))) out.push('pułapka zasłania: ' + n.textContent);
  }
  return [...new Set(out)].slice(0, 6);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const plik = path.join(OUT, 'zestaw.json');
  fs.writeFileSync(plik, JSON.stringify(zestaw()));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio', '--no-first-run'] });

  async function zrzut(page, nazwa, ms = 900, wLocie = ms < 200) { // w locie = animacja trwa, układu nie sprawdzamy
    await czekaj(ms);
    const f = path.join(OUT, nazwa + '.png');
    await page.screenshot({ path: f });
    const u = wLocie ? [] : await page.evaluate(uklad);
    for (const x of u) problemy.push(nazwa + ': ' + x);
    console.log('  ' + f);
  }

  // Scenariusz: n graczy, Ola = prawdziwy telefon; fn dostaje narzędzia do sterowania grą.
  async function scenariusz(nazwa, n, fn) {
    console.log('· ' + nazwa);
    const srv = await uruchom({ port: PORT, plik, cicho: true, pokoj: true, host: '127.0.0.1', publicUrl: `http://127.0.0.1:${PORT}/` });
    const gra = srv.gra;
    const zegar = { t: Date.now() };
    gra.teraz = () => zegar.t;
    let rozeslij = false;
    const tick = gra.tick.bind(gra);
    gra.tick = () => { const z = tick() || rozeslij; rozeslij = false; return z; };
    const konteksty = []; // osobne konteksty: karta w tle nie rysuje klatek i tap() by wisiał
    const strona = async (url, vp) => {
      const ctx = await browser.createBrowserContext();
      konteksty.push(ctx);
      const p = await ctx.newPage();
      await p.setViewport(vp);
      await p.evaluateOnNewDocument(() => { speechSynthesis.speak = () => {}; });
      p.on('console', (m) => { if (m.type() === 'error' && !/navigator\.vibrate/.test(m.text())) problemy.push(nazwa + ' konsola: ' + m.text()); });
      p.on('pageerror', (e) => problemy.push(nazwa + ' błąd strony: ' + e.message));
      if (url === '/tv') await p.evaluateOnNewDocument((kod, klucz) => { try { localStorage.setItem('bystrzak.pokoje', JSON.stringify({ [kod]: { t: Date.now(), klucz } })); } catch (e) { /* about:blank */ } }, srv.kod, srv.klucz);
      await p.goto(`http://127.0.0.1:${PORT}${url}/${srv.kod}`, { waitUntil: 'load' });
      return p;
    };
    try {
      const tel = await strona('/p', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await tel.waitForSelector('#imie');
      await tel.type('#imie', IMIONA[0]);
      await tel.tap('.awatar[data-a="🦊"]');
      await tel.tap('button[type=submit]');
      await tel.waitForSelector('#ekran.ekran-lobby');
      for (let i = 1; i < n; i++) gra.dolacz({ imie: IMIONA[i], awatar: K.AWATARY[i % K.AWATARY.length] });
      const tv = await strona('/tv', { width: 1920, height: 1080, deviceScaleFactor: 1 });
      await tv.click('#wlacz');
      const id = (i) => gra.gracze[i].id;
      let losy = {}; // { nr rzucającego: rodzaj } zamiast losowania
      gra._losujPulapke = (od) => losy[gra.gracze.findIndex((g) => g.id === od)] || 'mgla';
      const dalej = () => { gra.akcja('tv', { t: 'dalej' }); rozeslij = true; };
      const doFazy = async (f) => { for (let i = 0; i < 20 && gra.faza !== f; i++) dalej(); if (gra.faza !== f) throw new Error('nie ma fazy ' + f); await czekaj(400); };
      const rzuc = (od, cel) => { // bez celu = Tarcza
        const w = gra.akcja(id(od), cel == null ? { t: 'tarcza' } : { t: 'rzut', cel: id(cel) });
        if (!w.zmiana) throw new Error(`rzut ${od} → ${cel}: ${w.blad}`);
        rozeslij = true;
      };
      await fn({ gra, zegar, tel, tv, id, doFazy, rzuc, odswiez: () => { rozeslij = true; }, losy: (r) => { losy = r; }, celuj: (imie) => tel.evaluate((im) => [...document.querySelectorAll('.cel')].find((b) => b.textContent.includes(im)).click(), imie), ekran: (k) => tel.waitForSelector('#ekran.' + k, { timeout: 5000 }) });
    } finally {
      for (const c of konteksty) await c.close();
      await srv.close();
    }
  }

  try {
    const DUZY = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
    const MALY = { width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

    await scenariusz('wybór i 1 rzut (Ola atakuje)', 4, async (g) => {
      g.losy({ 0: 'karuzela' });
      await g.doFazy('przeszkadzajki');
      await g.ekran('ekran-przeszkadzajki');
      await zrzut(g.tel, 'tel-01-wybor-4-graczy');
      await g.tel.setViewport(MALY);
      await zrzut(g.tel, 'tel-02-wybor-4-graczy-360x640');
      await g.tel.setViewport(DUZY);
      g.gra.rozlacz(g.id(2)); // Zuzia offline
      g.gra.gracze[1].tarcza = false;
      g.odswiez();
      await zrzut(g.tel, 'tel-03-wybor-offline');
      await zrzut(g.tv, 'tv-01-wybor-4-graczy');
      await g.celuj('Kuba');
      await zrzut(g.tel, 'tel-04-po-rzucie', 1000);
      await g.tel.reload({ waitUntil: 'load' });
      await g.tel.waitForFunction(() => /Poleciało/.test(document.getElementById('ekran').textContent), { timeout: 5000 });
      await g.tv.reload({ waitUntil: 'load' });
      await g.tv.click('#wlacz');
      await g.tv.waitForFunction(() => document.querySelectorAll('.pzw-gracz.gotowe').length === 1, { timeout: 5000 });
      await g.doFazy('ataki'); // czeka 400 ms, więc losowanie jeszcze trwa
      await zrzut(g.tv, 'tv-02-losowanie-1', 0);
      await zrzut(g.tel, 'tel-05-atakujacy', 1500);
      await zrzut(g.tv, 'tv-03-ataki-1', 900);
      await g.doFazy('pytanie');
      await zrzut(g.tv, 'tv-04-pytanie-1-ikona', 1200);
      await g.ekran('ekran-pytanie');
      await zrzut(g.tel, 'tel-06-pytanie');
    });

    await scenariusz('3 rzuty, jeden zablokowany (Ola ofiarą)', 6, async (g) => {
      g.losy({ 1: 'karuzela', 2: 'slimak', 4: 'lustro' });
      await g.doFazy('przeszkadzajki');
      g.rzuc(1, 0); g.rzuc(2, 3); g.rzuc(3); g.rzuc(4, 0);
      await g.doFazy('ataki');
      await g.ekran('ekran-ataki');
      await zrzut(g.tel, 'tel-07-ofiara-losowanie', 0);
      await zrzut(g.tv, 'tv-05-losowanie-3', 0);
      await zrzut(g.tel, 'tel-08-ofiara', 2000);
      await zrzut(g.tv, 'tv-06-ataki-3', 1500);
      // odświeżenie TV w trakcie: po 1,2 s czasu gry pierwszy wpis jest już wylosowany, reszta się kończy
      g.zegar.t += 1200;
      await g.tv.reload({ waitUntil: 'load' });
      await g.tv.click('#wlacz');
      await g.tv.waitForSelector('.atk', { timeout: 5000 });
      await zrzut(g.tv, 'tv-07-ataki-3-po-odswiezeniu', 2000);
      await g.tel.reload({ waitUntil: 'load' });
      await g.ekran('ekran-ataki');
      await g.doFazy('pytanie');
      await zrzut(g.tv, 'tv-08-pytanie-3-ikony', 1200);
      await g.doFazy('odpowiedz');
      await zrzut(g.tel, 'tel-09-odpowiedz-liczba');
      const pop = g.gra.pytanieAkt.poprawna;
      [4, 9, 0, 4, 2].forEach((o, i) => g.gra.akcja(g.id(i), { t: 'odpowiedz', liczba: pop + o }));
      g.odswiez();
      await g.doFazy('odkrycie');
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tel, 'tel-10-odkrycie-liczba', 1300);
      await zrzut(g.tv, 'tv-09-odkrycie-liczba', 1500);
    });

    await scenariusz('Tarcza Oli, potem bez Tarczy', 5, async (g) => {
      g.losy({ 1: 'karuzela', 2: 'slimak' });
      await g.doFazy('przeszkadzajki');
      await g.ekran('ekran-przeszkadzajki');
      await czekaj(600);
      await g.tel.tap('.pz-tarcza');
      await zrzut(g.tel, 'tel-11-tarcza', 1000);
      g.rzuc(1, 0); g.rzuc(2, 4); g.rzuc(3);
      await g.doFazy('ataki');
      await zrzut(g.tel, 'tel-12-tarcza-zablokowala', 1800);
      await zrzut(g.tv, 'tv-10-ataki-i-samotna-tarcza', 1500);
      await g.doFazy('przeszkadzajki');
      await g.ekran('ekran-przeszkadzajki');
      await zrzut(g.tel, 'tel-13-wybor-bez-tarczy');
      await zrzut(g.tv, 'tv-11-wybor-dwoje-bez-tarczy');
      await g.celuj('Kuba');
      g.gra.gracze[3].tarcza = true;
      g.rzuc(3);
      await g.doFazy('ataki');
      await zrzut(g.tel, 'tel-14-moj-rzut-odbity', 1800);
    });

    const R = ['mgla', 'karuzela', 'lustro', 'slimak'];
    const losyPoKolei = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i, R[i % 4]]));

    await scenariusz('10 rzutów', 12, async (g) => {
      g.losy(losyPoKolei);
      await g.doFazy('przeszkadzajki');
      await g.ekran('ekran-przeszkadzajki');
      await zrzut(g.tel, 'tel-15-wybor-12-graczy');
      await zrzut(g.tv, 'tv-12-wybor-12-graczy');
      g.rzuc(3);
      const cele = { 0: 1, 1: 3, 2: 3, 4: 0, 5: 1, 6: 7, 7: 8, 8: 9, 9: 10, 10: 11 };
      for (const [od, cel] of Object.entries(cele)) g.rzuc(Number(od), cel);
      await g.doFazy('ataki');
      await zrzut(g.tv, 'tv-13-losowanie-10', 900, true);
      await zrzut(g.tel, 'tel-16-ofiara-i-atakujacy', 3000);
      await zrzut(g.tv, 'tv-14-ataki-10', 3000);
      await g.doFazy('pytanie');
      await zrzut(g.tv, 'tv-15-pytanie-10-ikon', 1200);
    });

    await scenariusz('20 graczy, 19 rzutów (Ola tylko patrzy)', 20, async (g) => {
      g.losy(losyPoKolei);
      await g.doFazy('przeszkadzajki');
      await g.ekran('ekran-przeszkadzajki');
      await zrzut(g.tv, 'tv-16-wybor-20-graczy');
      for (let i = 1; i < 3; i++) g.rzuc(i, 5); // Ania ma komplet
      await zrzut(g.tel, 'tel-17-wybor-20-graczy');
      await g.tel.setViewport(MALY);
      await zrzut(g.tel, 'tel-18-wybor-20-graczy-360x640');
      await g.tel.setViewport(DUZY);
      for (let i = 3; i < 20; i++) g.rzuc(i, i === 19 ? 1 : i === 4 ? 2 : i + 1);
      await g.doFazy('ataki');
      await zrzut(g.tel, 'tel-19-patrzy', 3000);
      await zrzut(g.tv, 'tv-17-ataki-19', 3000);
      await g.doFazy('pytanie');
      await zrzut(g.tv, 'tv-18-pytanie-20-graczy', 1200);
      // dodatek: odkrycie liczby przy 20 graczach; Ola 2004 przy 1995 = za daleko
      await g.doFazy('odpowiedz');
      for (let i = 0; i < 20; i++) g.gra.akcja(g.id(i), { t: 'odpowiedz', liczba: 2004 - i });
      g.odswiez();
      await g.doFazy('odkrycie');
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tel, 'tel-20-odkrycie-za-daleko', 1300);
      await zrzut(g.tv, 'tv-19-odkrycie-liczba-20-graczy', 1500);
    });

    await scenariusz('liczba: najbliżej i dokładnie; klawiatura na małym ekranie', 3, async (g) => {
      g.losy({ 1: 'karuzela', 2: 'lustro' });
      await g.doFazy('przeszkadzajki');
      g.rzuc(1, 0); g.rzuc(2, 0);
      await g.tel.setViewport(MALY);
      for (const [nr, liczba] of [[21, 1991], [22, 1995]]) {
        await g.doFazy('odpowiedz');
        await g.ekran('ekran-liczba');
        await zrzut(g.tel, nr === 21 ? 'tel-21a-liczba-360x640' : 'tel-22a-liczba-360x640-bez-efektow');
        g.gra.akcja(g.id(0), { t: 'odpowiedz', liczba }); g.gra.akcja(g.id(1), { t: 'odpowiedz', liczba: 2000 });
        g.odswiez();
        await g.doFazy('odkrycie');
        await g.ekran('ekran-odkrycie');
        await zrzut(g.tel, `tel-${nr}-odkrycie-${nr === 21 ? 'najblizej' : 'dokladnie'}`, 1300);
        await g.doFazy('pytanie');
      }
    });
  } finally {
    await browser.close();
  }
  if (problemy.length) { console.log('PROBLEMY:\n- ' + problemy.join('\n- ')); process.exit(1); }
  console.log('Wszystko OK.');
  process.exit(0);
}

main().catch((e) => { console.error(e, problemy); process.exit(1); });
