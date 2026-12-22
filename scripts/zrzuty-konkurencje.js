'use strict';
// (022) Zrzuty wszystkich mini-konkurencji (Refleks, Ułóż, Jak większość, Kto to napisał?, Zapamiętaj): TV 1920×1080,
// telefon 390×844 (Ola) i mały 360×640 (Kuba) w każdej fazie; trzech graczy dokładanych w silniku.
// Użycie: PORT=3322 node scripts/zrzuty-konkurencje.js [katalog] [rodzaj …]   (wymaga Google Chrome; poza `npm test`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const puppeteer = require('puppeteer-core');
const { uruchom } = require('../server');
const K = require('../shared/konfig');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bystrzak-konkurencje'));
const TYLKO = process.argv.slice(3);
const PORT = Number(process.env.PORT || 3322);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL_ = `http://127.0.0.1:${PORT}`;
const TEL = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const MALY = { width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const TV = { width: 1920, height: 1080, deviceScaleFactor: 1 };
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const problemy = [];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await uruchom({ port: PORT, cicho: true, host: '127.0.0.1', nagrajTeraz: async () => null });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio', '--no-first-run', '--lang=pl-PL'] });
  async function strona(adres, vp) {
    const p = await (await browser.createBrowserContext()).newPage();
    await p.setViewport(vp);
    await p.evaluateOnNewDocument(() => { speechSynthesis.speak = () => {}; });
    p.on('console', (m) => { if (m.type() === 'error' && !/navigator\.vibrate|Failed to load resource/.test(m.text())) problemy.push(`${adres} konsola: ${m.text()}`); });
    p.on('pageerror', (e) => problemy.push(`${adres} błąd strony: ${e.message}`));
    await p.goto(URL_ + adres, { waitUntil: 'load' });
    return p;
  }
  async function zrzut(p, nazwa, ms = 700) {
    await czekaj(ms);
    const f = path.join(OUT, nazwa + '.png');
    await p.screenshot({ path: f });
    console.log('  ' + f);
  }

  try {
    const tv = await strona('/', TV);
    await tv.click('a.stworz');
    await tv.waitForFunction(() => /^\/tv\/[A-Z2-9]{4}$/.test(location.pathname));
    const kod = (await tv.evaluate(() => location.pathname)).slice(4);
    const pokoj = srv.pokoje.get(kod);
    const { gra } = pokoj;
    await czekaj(800);
    await tv.click('#wlacz');
    async function telefon(imie, vp) {
      const t = await strona('/p/' + kod, vp);
      await t.waitForSelector('#ekran.ekran-dolacz');
      await t.type('#imie', imie);
      await t.tap('button[type=submit]');
      await t.waitForSelector('#ekran.ekran-lobby');
      return t;
    }
    const ola = await telefon('Ola', TEL);
    const kuba = await telefon('Kuba', MALY);
    const idOla = gra.gracze.find((g) => g.imie === 'Ola').id;
    const idKuba = gra.gracze.find((g) => g.imie === 'Kuba').id;
    const inni = [['Ewa', '🦉'], ['Adam', '🐸'], ['Zosia', '🦊']].map(([imie, awatar]) => gra.dolacz({ imie, awatar }).id);
    pokoj.rozeslij();
    await czekaj(500);

    // zamrożenie fazy na czas zrzutów: przesuwa termin fazy i indywidualne okno odpowiedzi (006)
    const zamroz = () => {
      if (gra.koniecFazy != null) gra.koniecFazy += 600000;
      if (gra.czasOdpowiedzi) gra.czasOdpowiedzi += 600000;
      pokoj.rozeslij();
    };
    const dalej = async () => { await tv.keyboard.press('Space'); await czekaj(300); zamroz(); };
    const czekajNa = async (fn, opis) => { for (let i = 0; i < 300 && !fn(); i++) await czekaj(25); assert.ok(fn(), opis); };
    const etap = () => (gra.konk ? gra.konk.etap : null);
    const inn = (x) => { for (const id of inni) gra.akcja(id, Object.assign({ t: 'konkurencja', k: gra.konk.nr, krok: gra.konk.krok }, typeof x === 'function' ? x(id) : x)); pokoj.rozeslij(); };
    async function trzy(nazwa, ms) { await zrzut(tv, nazwa + '-tv', ms || 1300); await zrzut(ola, nazwa + '-telefon', 200); await zrzut(kuba, nazwa + '-maly', 200); }

    await tv.keyboard.press('Space'); // start
    for (let i = 0; i < 400 && !(gra.faza === 'ranking' && gra.rundaNr === 1); i++) { await tv.keyboard.press('Space'); await czekaj(40); }
    assert.equal(gra.faza, 'ranking');

    async function wymus(rodzaj, nr) {
      gra.konkRodzajeUzyte = new Set(Object.keys(K.KONKURENCJE).filter((r) => r !== rodzaj));
      gra.konkOstatni = null;
      gra._wejdzKonkurencja();
      zamroz();
      await tv.waitForSelector('.sc.konkurencja .kk-nazwa');
      await trzy(`${nr}-${rodzaj}-1-zapowiedz`, 1800);
      await dalej();
    }
    const chce = (r) => !TYLKO.length || TYLKO.includes(r);

    if (chce('refleks')) {
      await wymus('refleks', 'a');
      assert.equal(etap(), 'czekaj');
      await trzy('a-refleks-2-czerwone');
      await kuba.tap('.kk-ref'); // falstart
      await zrzut(kuba, 'a-refleks-3-falstart-maly', 400);
      await dalej();
      await czekajNa(() => etap() === 'teraz', 'zielone');
      await zrzut(tv, 'a-refleks-4-zielone-tv', 600);
      await zrzut(ola, 'a-refleks-4-zielone-telefon', 100);
      await ola.tap('.kk-ref');
      await zrzut(ola, 'a-refleks-5-czas-telefon', 400);
      inn({ tap: true, zielone: true });
      await czekajNa(() => gra.faza === 'konkurencja_wynik', 'wynik refleks');
      zamroz();
      await trzy('a-refleks-6-wynik', 2600);
      await dalej(); await dalej(); // ranking → kategoria
    }

    if (chce('uloz')) {
      await wymus('uloz', 'b');
      await trzy('b-uloz-2-gra');
      for (const nr of [0, 1, 2]) await ola.tap(`.kk-el:nth-child(${nr + 1})`);
      await zrzut(ola, 'b-uloz-3-w-trakcie-telefon', 300);
      await ola.tap('.kk-el:nth-child(4)');
      await ola.tap('.kk-dol .wielki');
      await zrzut(ola, 'b-uloz-4-zapisane-telefon', 500);
      for (const nr of [3, 2, 1, 0]) await kuba.tap(`.kk-el:nth-child(${nr + 1})`);
      await zrzut(kuba, 'b-uloz-4-ulozone-maly', 300);
      await kuba.tap('.kk-dol .wielki');
      inn({ kolejnosc: [1, 0, 2, 3] });
      await czekajNa(() => gra.faza === 'konkurencja_wynik', 'wynik ułóż');
      zamroz();
      await trzy('b-uloz-5-wynik', 2600);
      await dalej(); await dalej();
    }

    if (chce('wiekszosc')) {
      await wymus('wiekszosc', 'c');
      await trzy('c-wiekszosc-2-gra');
      await ola.tap('.kafel.odp-0');
      await zrzut(ola, 'c-wiekszosc-3-zapisane-telefon', 500);
      await kuba.tap('.kafel.odp-1');
      inn((id) => ({ nr: id === inni[0] ? 1 : 0 }));
      await czekajNa(() => gra.faza === 'konkurencja_wynik', 'wynik większość');
      zamroz();
      await trzy('c-wiekszosc-4-wynik', 2600);
      await dalej(); await dalej();
    }

    if (chce('kto')) {
      await wymus('kto', 'd');
      assert.equal(etap(), 'pisz');
      await trzy('d-kto-2-pisz');
      await ola.type('.kto-pole', 'pierogi z kapustą i grzybami');
      await zrzut(ola, 'd-kto-3-wpisane-telefon', 200);
      await ola.tap('.kk-dol .wielki');
      await zrzut(ola, 'd-kto-4-zapisane-telefon', 500);
      await kuba.type('.kto-pole', 'spać pod choinką, aż wszyscy pójdą na pasterkę');
      await zrzut(kuba, 'd-kto-3-wpisane-maly', 200);
      await kuba.tap('.kk-dol .wielki');
      gra.akcja(inni[0], { t: 'konkurencja', k: gra.konk.nr, krok: gra.konk.krok, tekst: 'karpia w wannie <b>na żywo</b>' });
      // najdłuższy dozwolony tekst (60 znaków) — sprawdza dopasowanie czcionki karty na TV
      gra.akcja(inni[1], { t: 'konkurencja', k: gra.konk.nr, krok: gra.konk.krok, tekst: 'opowiadać wujkowi przy stole, jak działa sztuczna inteligencja' });
      gra.akcja(inni[2], { t: 'konkurencja', k: gra.konk.nr, krok: gra.konk.krok, pomin: true });
      pokoj.rozeslij();
      await czekajNa(() => etap() === 'typuj', 'typowanie');
      for (let karta = 1; karta <= gra.konk.karty.length; karta++) {
        await czekajNa(() => etap() === 'typuj' && gra.konk.karta === karta - 1, 'karta ' + karta);
        zamroz();
        const autor = gra.konk.karty[karta - 1].autor;
        const kto = autor === idOla ? 'ola' : autor === idKuba ? 'kuba' : 'ewa';
        await trzy(`d-kto-5-karta${karta}-typuj-autor-${kto}`, 1500);
        await ola.tap('.kto-osoba:nth-child(' + karta + ')');
        await zrzut(ola, `d-kto-6-karta${karta}-typ-telefon`, 400);
        await kuba.tap('.kto-osoba');
        inn((id) => ({ na: id === inni[0] ? autor === idOla ? idKuba : idOla : autor === id ? idOla : autor }));
        await czekajNa(() => etap() === 'odslona', 'odsłona ' + karta);
        zamroz();
        await trzy(`d-kto-7-karta${karta}-odslona`, 2200);
        await dalej();
      }
      await czekajNa(() => gra.faza === 'konkurencja_wynik', 'wynik kto');
      zamroz();
      await trzy('d-kto-8-wynik', 2600);
      await dalej(); await dalej();
    }

    if (chce('zapamietaj')) {
      await wymus('zapamietaj', 'e');
      for (let tura = 1; tura <= 2; tura++) {
        await czekajNa(() => etap() === 'patrz', 'patrz ' + tura);
        zamroz();
        await trzy(`e-zap-${tura}a-patrz`, 1400);
        await dalej();
        await czekajNa(() => etap() === 'pytanie', 'pytanie ' + tura);
        zamroz();
        await trzy(`e-zap-${tura}b-pytanie`, 1400);
        const t = gra.konk.tury[tura - 1];
        await ola.tap(`.kafel.odp-${t.poprawna}`);
        await zrzut(ola, `e-zap-${tura}c-zapisane-telefon`, 400);
        await kuba.tap(`.kafel.odp-${(t.poprawna + 1) % 4}`);
        inn((id) => ({ nr: id === inni[2] ? (t.poprawna + 2) % 4 : t.poprawna }));
        await czekajNa(() => etap() === 'odslona', 'odsłona ' + tura);
        zamroz();
        await trzy(`e-zap-${tura}d-odslona`, 1800);
        await dalej();
      }
      await czekajNa(() => gra.faza === 'konkurencja_wynik', 'wynik zapamiętaj');
      zamroz();
      await trzy('e-zap-3-wynik', 2600);
    }
  } finally {
    await browser.close();
    await srv.close();
  }
  if (problemy.length) { console.log('PROBLEMY:\n- ' + problemy.join('\n- ')); process.exitCode = 1; } else console.log('OK');
}

main().catch((e) => { console.error(e); if (problemy.length) console.error(problemy.join('\n')); process.exit(1); });
