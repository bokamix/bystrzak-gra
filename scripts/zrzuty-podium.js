'use strict';
// (015) Zrzuty i test w przeglądarce: podium najszybszych na TV (1, 3, 8 poprawnych, liczba) i miejsce na telefonie;
// Zegar gry stoi, czasy odpowiedzi są ustalone. (Scenariusze Kleksa usunęło 020.)
// Użycie: PORT=3315 node scripts/zrzuty-podium.js [katalog]   (wymaga Google Chrome; poza `npm test`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');
const K = require('../shared/konfig');
const { uruchom } = require('../server');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bystrzak-podium'));
const PORT = Number(process.env.PORT || 3315);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const IMIONA = ['Ola', 'Maksymilian Wiel', 'Zuzia', 'Kuba', 'Bartłomiej', 'Ania', 'Tomek', 'Katarzyna W.', 'Staś', 'Magda',
  'Wojtek', 'Hania', 'Aleksandra Now', 'Piotrek', 'Iga', 'Franek', 'Grażyna', 'Leon', 'Weronika', 'Jan'];
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const problemy = [];
const DUZY = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const MALY = { width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

function zestaw(typ) {
  const p = [];
  for (const k of ['Historia', 'Geografia', 'Kino']) {
    for (let i = 0; i < 4; i++) {
      if (typ === 'liczba') {
        p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, jednostka: 'rok', poprawna: 1995, pytanie: `W którym roku miał premierę film „Toy Story” (${k} ${i + 1})?` });
      } else {
        p.push({ kategoria: k, typ: 'wybor', trudnosc: 1, pytanie: `Które zwierzę jest najszybszym ssakiem lądowym na świecie (${k} ${i + 1})?`,
          odpowiedzi: ['Gepard', 'Antylopa widłoroga', 'Lew afrykański', 'Koń arabski'], poprawna: 0,
          ciekawostka: 'Gepard rozpędza się do setki w około trzy sekundy, ale po kilkuset metrach musi odpocząć.' });
      }
    }
  }
  p.push({ kategoria: 'Finał', typ: 'wybor', trudnosc: 3, pytanie: 'Który ocean jest najgłębszy?', odpowiedzi: ['Spokojny', 'Atlantycki', 'Indyjski', 'Arktyczny'], poprawna: 0 });
  return { tytul: 'Zrzuty podium', pytania: p };
}

// Układ w przeglądarce: nic poza ekranem; panel podium nie nachodzi na środek sceny, a jego treść mieści się w nim.
function uklad() {
  const out = [];
  const pole = document.querySelector('#scena .sc:not(.wychodzi)') || document.querySelector('#ekran');
  const r = (e) => e.getBoundingClientRect();
  const nachodzi = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (const e of pole.querySelectorAll('*')) {
    const q = r(e);
    if (!q.width || !q.height || e.closest('.konfetti, svg, .beben')) continue;
    if (q.left < -1 || q.top < -1 || q.right > innerWidth + 1 || q.bottom > innerHeight + 1) out.push('poza ekranem: ' + (e.className || e.tagName));
  }
  const panel = pole.querySelector('.najszybsi');
  if (panel) {
    const P = r(panel);
    for (const n of pole.querySelectorAll('.tresc-box, .odpowiedzi, .ciekawostka, .liczba-wynik, .gracze-rzad')) if (nachodzi(P, r(n))) out.push('panel zasłania: ' + n.className);
    const h3 = panel.querySelector('h3');
    for (const e of panel.querySelectorAll('.np-kto')) if (nachodzi(r(e), r(h3))) out.push('podium wchodzi na tytuł panelu');
    for (const e of panel.querySelectorAll('.np-r, .np-st, h3')) {
      const q = r(e);
      if (q.top < P.top - 1 || q.bottom > P.bottom + 1 || q.left < P.left - 1 || q.right > P.right + 1) out.push('wystaje z panelu: ' + e.className);
    }
  }
  return [...new Set(out)].slice(0, 6);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const pliki = {};
  for (const t of ['wybor', 'liczba']) {
    pliki[t] = path.join(OUT, 'zestaw-' + t + '.json');
    fs.writeFileSync(pliki[t], JSON.stringify(zestaw(t)));
  }
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio', '--no-first-run'] });

  async function zrzut(page, nazwa, ms = 900, sprawdz = true) {
    await page.bringToFront(); // karta w tle nie przesuwa animacji CSS
    await czekaj(ms);
    const f = path.join(OUT, nazwa + '.png');
    await page.screenshot({ path: f });
    const u = sprawdz ? await page.evaluate(uklad) : [];
    for (const x of u) problemy.push(nazwa + ': ' + x);
    console.log('  ' + f);
  }

  async function scenariusz(nazwa, typ, n, fn, vpTel = DUZY) {
    if (process.env.TYLKO && !new RegExp(process.env.TYLKO).test(nazwa)) return;
    console.log('· ' + nazwa);
    const srv = await uruchom({ port: PORT, plik: pliki[typ], cicho: true, pokoj: true, host: '127.0.0.1', publicUrl: `http://127.0.0.1:${PORT}/` });
    const gra = srv.gra;
    const zegar = { t: Date.now() };
    gra.teraz = () => zegar.t;
    let rozeslij = false;
    const tick = gra.tick.bind(gra);
    gra.tick = () => { const z = tick() || rozeslij; rozeslij = false; return z; };
    const konteksty = [];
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
      const tel = await strona('/p', vpTel);
      await tel.waitForSelector('#imie');
      await tel.type('#imie', IMIONA[0]);
      await tel.tap('.awatar[data-a="🦊"]');
      await tel.tap('button[type=submit]');
      await tel.waitForSelector('#ekran.ekran-lobby');
      for (let i = 1; i < n; i++) gra.dolacz({ imie: IMIONA[i], awatar: K.AWATARY[i % K.AWATARY.length] });
      const tv = await strona('/tv', { width: 1920, height: 1080, deviceScaleFactor: 1 });
      await tv.click('#wlacz');
      const id = (i) => gra.gracze[i].id;
      const dalej = () => { gra.akcja('tv', { t: 'dalej' }); rozeslij = true; };
      const doFazy = async (f) => { for (let i = 0; i < 20 && gra.faza !== f; i++) dalej(); if (gra.faza !== f) throw new Error('nie ma fazy ' + f); await czekaj(400); };
      // odpowiedzi: [[nr gracza, ms od startu fazy, {nr}|{liczba}]] w kolejności czasu
      const odpowiedzi = (lista) => {
        const q = gra.pytanieAkt; // odpowiedzi są tasowane: 'D' = dobra, 'Z' = zła
        for (let [i, ms, msg] of lista.slice().sort((a, b) => a[1] - b[1])) {
          if (msg === 'D') msg = { nr: q.poprawna };
          if (msg === 'Z') msg = { nr: (q.poprawna + 1) % q.odpowiedzi.length };
          zegar.t = gra.startOdpowiedzi + ms;
          const w = gra.akcja(id(i), Object.assign({ t: 'odpowiedz' }, msg));
          if (!w.zmiana) throw new Error(`odpowiedź ${i}: ${w.blad}`);
        }
        rozeslij = true;
      };
      await fn({ gra, zegar, tel, tv, id, doFazy, odpowiedzi, odswiez: () => { rozeslij = true; }, ekran: (k) => tel.waitForSelector('#ekran.' + k, { timeout: 5000 }) });
    } finally {
      for (const c of konteksty) await c.close();
      await srv.close();
    }
  }

  const DOBRA = 'D';
  const ZLA = 'Z';
  // TV zrzut po zakończeniu animacji podium (ostatni wpis wchodzi ok. 2,6 s po odkryciu)
  // headless Chrome bez GPU rysuje tę scenę wolno (rozmycia), więc zrzut pokazuje klatkę sprzed ~1–2 s — czekamy dłużej
  const poAnimacji = 6500;
  const debugAnim = (tv) => tv.evaluate(() => {
    const a = document.getAnimations().filter((x) => x.effect && x.effect.target && x.effect.target.closest && x.effect.target.closest('.najszybsi'));
    return a.map((x) => x.animationName + ':' + Math.round(x.currentTime) + '/' + x.playState).slice(0, 4).join(' ');
  });

  try {
    await scenariusz('podium: 1 poprawna (Ola)', 'wybor', 4, async (g) => {
      await g.doFazy('odpowiedz');
      g.odpowiedzi([[0, 1430, DOBRA], [1, 800, ZLA], [2, 2600, ZLA], [3, 5100, ZLA]]);
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tv, 'tv-01-podium-1-poprawna', poAnimacji);
      await zrzut(g.tel, 'tel-01-wynik-zloto', 200);
    });

    await scenariusz('podium: 3 poprawne (Ola druga), 2 złe', 'wybor', 5, async (g) => {
      await g.doFazy('odpowiedz');
      g.odpowiedzi([[1, 1210, DOBRA], [0, 1840, DOBRA], [3, 4470, DOBRA], [2, 700, ZLA], [4, 3000, ZLA]]);
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tv, 'tv-02a-podium-3-w-trakcie', 1500, false); // 3. i 2. już są, 1. jeszcze nie
      await zrzut(g.tv, 'tv-02-podium-3-poprawne', poAnimacji - 1500);
      await zrzut(g.tel, 'tel-02-wynik-srebro', 200);
      await g.tel.setViewport(MALY);
      await zrzut(g.tel, 'tel-02b-wynik-srebro-360x640', 500);
    });

    await scenariusz('podium: 8 poprawnych z remisem, Ola szósta', 'wybor', 10, async (g) => {
      await g.doFazy('odpowiedz');
      g.odpowiedzi([[3, 1020, DOBRA], [1, 1240, DOBRA], [7, 1260, DOBRA], [4, 2900, DOBRA], [6, 3480, DOBRA], [0, 4210, DOBRA],
        [9, 6000, DOBRA], [2, 9930, DOBRA], [5, 500, ZLA], [8, 2000, ZLA]]);
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tv, 'tv-03-podium-8-poprawnych', poAnimacji);
      if (process.env.DEBUG_ANIM) console.log('  animacje: ' + await debugAnim(g.tv));
      await zrzut(g.tel, 'tel-03-wynik-twoj-czas', 200);
    });

    await scenariusz('podium: 14 poprawnych (lista w dwóch kolumnach)', 'wybor', 16, async (g) => {
      await g.doFazy('odpowiedz');
      g.odpowiedzi(Array.from({ length: 16 }, (_, i) => [i, 900 + i * 640, i === 5 || i === 11 ? ZLA : DOBRA]));
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tv, 'tv-04-podium-14-poprawnych', poAnimacji);
    });

    await scenariusz('podium liczbowe: najbliżej, remis odległości', 'liczba', 6, async (g) => {
      await g.doFazy('odpowiedz');
      g.odpowiedzi([[0, 3000, { liczba: 1993 }], [1, 1500, { liczba: 1995 }], [2, 2000, { liczba: 1997 }], [3, 4000, { liczba: 1999 }],
        [4, 5000, { liczba: 2010 }], [5, 2500, { liczba: 1990 }]]);
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tv, 'tv-05-podium-liczba', poAnimacji);
      await g.tel.setViewport(MALY);
      await zrzut(g.tel, 'tel-04-wynik-liczba-360x640', 600);
    });

    await scenariusz('podium liczbowe: 16 graczy (lista w dwóch kolumnach)', 'liczba', 16, async (g) => {
      await g.doFazy('odpowiedz');
      g.odpowiedzi(Array.from({ length: 16 }, (_, i) => [i, 1000 + i * 300, { liczba: 1995 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) }]));
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tv, 'tv-05b-podium-liczba-16', poAnimacji);
    });

    await scenariusz('podium liczbowe: 20 graczy (lista w dwóch kolumnach)', 'liczba', 20, async (g) => {
      await g.doFazy('odpowiedz');
      g.odpowiedzi(Array.from({ length: 20 }, (_, i) => [i, 1000 + i * 300, { liczba: 1995 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) }]));
      await g.ekran('ekran-odkrycie');
      await zrzut(g.tv, 'tv-05c-podium-liczba-20', poAnimacji);
    });

  } finally {
    await browser.close();
  }
  if (problemy.length) { console.log('PROBLEMY:\n- ' + problemy.join('\n- ')); process.exit(1); }
  console.log('Wszystko OK.');
  process.exit(0);
}

main().catch((e) => { console.error(e, problemy); process.exit(1); });
