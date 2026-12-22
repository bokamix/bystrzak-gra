#!/usr/bin/env node
// Bystrzak — test end-to-end całej gry w prawdziwych przeglądarkach (zadanie 005).
// Uruchom: npm run e2e      (nie wchodzi do `npm test`; wymaga Google Chrome)
// Zmienne: PORT (domyślnie losowy wolny), E2E_ZRZUTY (katalog na zrzuty, domyślnie <tmp>/bystrzak-e2e),
//          CHROME (ścieżka do Chrome), E2E_ZIARNO (losowanie silnika; domyślnie stałe → powtarzalna gra).
//
// Serwer w tym samym procesie z SZYBKO (czasy /10). 1 TV 1920×1080 + 3 telefony 390×844 (osobne profile, więc osobne
// tokeny). Telefony dołączają, VIP startuje, gracze odpowiadają różnie (dobrze / źle / brak, jokery, liczba, zakład),
// jeden telefon przeładowuje się w środku gry. (011) Równolegle w drugim pokoju, stworzonym ze strony startowej, gra
// czwarty telefon z drugim TV (zegar bez pauz, gra za grą) — oba pokoje mają się nie mieszać. Na czas obsługi fazy (kliknięcia + zrzuty) zegar gry jest wstrzymany —
// logika gry działa bez zmian, a wynik nie zależy od szybkości maszyny.
// Sprawdza: dojście do `koniec`, brak błędów w konsoli, że TV pobrał ≥ 1 nagranie /lektor/*.mp3, wspólne `ukryte`
// jokera „pół na pół”, neutralne teksty, konfetti pod napisem wyniku, powrót przeładowanego telefonu do tego samego gracza.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const puppeteer = require('puppeteer-core');
const { uruchom } = require('../server');
const { ziarno } = require('./pomoc');

const KORZEN = path.join(__dirname, '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const KATALOG = path.resolve(process.env.E2E_ZRZUTY || path.join(os.tmpdir(), 'bystrzak-e2e'));
const ZIARNO = Number(process.env.E2E_ZIARNO || 8); // (007) 7 → 8: losowanie kart przesunęło ciąg; 8 trafia `liczba`
const LIMIT_MS = 6 * 60 * 1000;

const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
async function az(warunek, opis, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await warunek()) return;
    await czekaj(25);
  }
  throw new Error('Nie doczekałem się: ' + opis);
}
const log = (...a) => console.log('·', ...a);

async function main() {
  fs.mkdirSync(KATALOG, { recursive: true });
  for (const f of fs.readdirSync(KATALOG)) if (f.endsWith('.png')) fs.unlinkSync(path.join(KATALOG, f));

  // ── serwer ──
  // (013) log gry do katalogu tymczasowego (albo LOGI_DIR); na końcu `npm run logi` musi pokazać wszystkie pytania
  const LOGI = path.resolve(process.env.LOGI_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'bystrzak-e2e-logi-')));
  const srv = await uruchom({
    port: process.env.PORT ? Number(process.env.PORT) : 0,
    plik: path.join(KORZEN, 'pytania', 'przyklad.json'),
    szybko: true, cicho: true, host: '127.0.0.1', pokoj: true,
    logi: { katalog: LOGI },
  });
  const gra = srv.gra;
  // (008) okno przemowy w SZYBKO trwa 1 s — za mało na wpisanie tekstu przez puppeteera; w e2e 10 s czasu gry
  require('../shared/konfig').CZASY.przemowa = 100000;
  const BAZA = `http://127.0.0.1:${srv.port}/`;
  gra.joinUrl = BAZA + 'p/' + srv.kod;
  gra.losuj = ziarno(ZIARNO);
  // (012) losowanie pułapek ustalone, żeby scenariusz nie zależał od ziarna: C rzuca Lustro, pozostali Mgłę
  gra._losujPulapke = (od) => (od === gra.gracze[2].id ? 'lustro' : 'mgla');
  // Zegar z pauzą: na czas obsługi fazy czas gry stoi.
  const zegar = { przes: 0, stop: null };
  gra.teraz = () => (zegar.stop != null ? zegar.stop : Date.now() - zegar.przes);
  const pauza = () => { if (zegar.stop == null) zegar.stop = Date.now() - zegar.przes; };
  // (006) licznik `lektor_koniec` z TV i odwiedzone fazy (plansza „Zaczynamy!”)
  let lektorKonce = 0;
  const lektorKoniecOrg = gra._lektorKoniecTv.bind(gra);
  gra._lektorKoniecTv = (seq) => { lektorKonce++; return lektorKoniecOrg(seq); };
  const fazyWidziane = new Set();
  const tickOrg = gra.tick.bind(gra);
  gra.tick = () => { fazyWidziane.add(gra.faza); const r = tickOrg(); fazyWidziane.add(gra.faza); return r; };
  const wznow = () => { if (zegar.stop != null) { zegar.przes = Date.now() - zegar.stop; zegar.stop = null; } };

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check'],
  });

  const bledy = [];      // błędy konsoli i strony
  const mp3 = new Set(); // nagrania lektora pobrane przez TV
  const mowy = [];       // speechSynthesis.speak (wyciszone szpiegiem)

  async function strona(nazwa, viewport, kontekst) {
    const page = await kontekst.newPage();
    await page.setViewport(viewport);
    await page.evaluateOnNewDocument(() => {
      // lektor nie może grać przez głośniki: szpieg zamiast speechSynthesis.speak
      window.__mowy = [];
      try { speechSynthesis.speak = (u) => { window.__mowy.push(u && u.text); }; } catch (e) { /* brak API */ }
    });
    page.on('console', (m) => { if (m.type() === 'error') bledy.push(`[${nazwa}] console: ${m.text()}`); });
    page.on('pageerror', (e) => bledy.push(`[${nazwa}] pageerror: ${e.message}`));
    page.on('requestfailed', (r) => {
      const u = r.url();
      if (!/\/ws(\?|$)/.test(u) && !/net::ERR_ABORTED/.test(r.failure() && r.failure().errorText)) bledy.push(`[${nazwa}] request failed: ${u}`);
    });
    page.on('response', (r) => { if (r.status() >= 400) bledy.push(`[${nazwa}] HTTP ${r.status()}: ${r.url()}`); });
    return page;
  }

  const diagStrony = {}; // strony do zrzutów diagnostycznych przy błędzie
  let nrZrzutu = 0;
  const zrzuty = [];
  async function zrzut(nazwa, strony) {
    nrZrzutu++;
    for (const [kto, page] of Object.entries(strony)) {
      const plik = path.join(KATALOG, `${String(nrZrzutu).padStart(2, '0')}-${nazwa}-${kto}.png`);
      await page.screenshot({ path: plik });
      zrzuty.push(plik);
    }
  }

  try {
    // ── TV ──
    const tv = await strona('tv', { width: 1920, height: 1080, deviceScaleFactor: 1 }, browser.defaultBrowserContext());
    diagStrony.tv = tv;
    tv.on('request', (r) => { const m = r.url().match(/\/lektor\/([0-9a-f]+\.mp3)$/); if (m) mp3.add(m[1]); });
    await tv.evaluateOnNewDocument((kod, klucz) => {
      try { localStorage.setItem('bystrzak.pokoje', JSON.stringify({ [kod]: { t: Date.now(), klucz } })); } catch (e) { /* about:blank */ }
    }, srv.kod, srv.klucz);
    await tv.goto(BAZA + 'tv/' + srv.kod, { waitUntil: 'load' });
    await tv.waitForSelector('#wlacz', { visible: true });
    await tv.click('#wlacz');
    await az(() => tv.evaluate(() => document.querySelector('#scena') && document.querySelector('#scena').dataset.sc === 'lobby'), 'TV w lobby');

    // ── (011) drugi pokój: cały przepływ przez stronę startową, dalej strony klikają same ──
    const duzy = { width: 1280, height: 720, deviceScaleFactor: 1 };
    const tv2 = await strona('tv2', duzy, await browser.createBrowserContext());
    diagStrony.tv2 = tv2;
    await tv2.goto(BAZA, { waitUntil: 'load' });
    await tv2.click('a.stworz');
    await tv2.waitForFunction(() => /^\/tv\/[A-Z2-9]{4}$/.test(location.pathname));
    await tv2.click('#wlacz');
    await tv2.waitForSelector('.kod-duzy');
    const kod2 = await tv2.$eval('.kod-duzy', (e) => e.textContent);
    assert.notEqual(kod2, srv.kod);
    const gra2 = srv.pokoje.get(kod2).gra;
    const telD = await strona('telD', { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, await browser.createBrowserContext());
    diagStrony.telD = telD;
    await telD.goto(BAZA, { waitUntil: 'load' });
    await telD.type('.pk-pole', kod2.toLowerCase());
    await telD.click('.pk-idz');
    await telD.waitForSelector('form.dolacz input.pole', { visible: true });
    await telD.type('form.dolacz input.pole', 'Dorota');
    await telD.click('form.dolacz button[type=submit]');
    await telD.waitForSelector('#ekran.ekran-lobby');
    await telD.evaluate(() => setInterval(() => {
      const kl = document.getElementById('ekran').className;
      const klik = (s, t) => { const b = [...document.querySelectorAll(s)].find((x) => !x.disabled && (!t || x.textContent.trim() === t)); if (b) b.click(); };
      if (kl.includes('ekran-lobby')) klik('button.akcja');
      if (kl.includes('ekran-kategoria')) klik('.kategoria-btn');
      if (kl.includes('ekran-odpowiedz')) klik('.kafel:not(.ukryty)');
      if (kl.includes('ekran-liczba')) { klik('.klawisz', '7'); klik('.klawisz', 'Wyślij'); }
      if (kl.includes('ekran-zaklad')) klik('.wielki.akcja');
    }, 120));
    await tv2.evaluate(() => setInterval(() => {
      const b = document.querySelector('[data-akcja="nowa_gra"]');
      if (b && window.BystrzakTV.stan.faza === 'koniec') b.click();
    }, 400));
    const fazy2 = [];
    const tick2 = gra2.tick.bind(gra2);
    gra2.tick = () => { const r = tick2(); if (fazy2[fazy2.length - 1] !== gra2.faza) fazy2.push(gra2.faza); return r; };

    // ── telefony ──
    const GRACZE = [
      { kto: 'A', imie: 'Ola', awatar: 1 },   // VIP; zawsze dobrze; „pół na pół”
      { kto: 'B', imie: 'Kuba', awatar: 4 },  // zawsze źle; „podwójna”
      { kto: 'C', imie: 'Zosia', awatar: 7 }, // raz dobrze, raz źle, czasem brak; „pół na pół”; przeładowanie
    ];
    const tel = {};
    for (const g of GRACZE) {
      const ctx = await browser.createBrowserContext();
      const page = await strona('tel' + g.kto, { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, ctx);
      await page.goto(BAZA + 'p/' + srv.kod, { waitUntil: 'load' });
      await page.waitForSelector('form.dolacz input.pole', { visible: true });
      if (g.kto === 'A') await zrzut('dolacz', { telA: page });
      await page.type('form.dolacz input.pole', g.imie);
      const aw = await page.$$('.awatary .awatar');
      await aw[g.awatar].click();
      await page.click('form.dolacz button[type=submit]');
      await page.waitForSelector('#ekran.ekran-lobby');
      tel[g.kto] = { ...g, page };
      diagStrony['tel' + g.kto] = page;
    }
    await az(() => gra.gracze.length === 3 && gra.gracze.every((x) => x.online), '3 graczy online');
    for (const g of GRACZE) tel[g.kto].id = gra.gracze.find((x) => x.imie === g.imie).id;
    const strony = () => ({ tv, telA: tel.A.page, telB: tel.B.page, telC: tel.C.page });
    assert.equal(gra.vip, tel.A.id, 'VIP = pierwszy gracz');
    await az(() => tv.evaluate(() => document.querySelectorAll('#scena .gracz, #scena [class*="gracz"]').length > 0), 'gracze na TV', 3000).catch(() => {});
    await czekaj(700);
    await zrzut('lobby', strony());

    // VIP startuje z telefonu
    await tel.A.page.click('#ekran.ekran-lobby button.akcja');
    await az(() => gra.faza !== 'lobby', 'start gry');

    // ── pętla gry ──
    const widziane = new Set();   // nazwy zrzutów już zrobionych
    const fakty = { liczba: false, polowa: false, podwojna: false, przeladowanie: false, brak: false, kategoriaWybrana: 0, kategoriaAuto: 0, zaklad: false };
    let nrPytania = 0;
    let ostatni = '';
    const start = Date.now();

    const ekranTel = (page) => page.evaluate(() => document.getElementById('ekran').className);
    const czekajEkran = (t, klasa) => az(async () => (await ekranTel(t.page)).includes(klasa), `tel${t.kto}: ${klasa}`);
    const czekajTv = (sc) => az(() => tv.evaluate((x) => document.querySelector('#scena').dataset.sc === x, sc), 'TV: ' + sc);
    async function razZrzut(nazwa, opoznienie = 650) {
      if (widziane.has(nazwa)) return;
      widziane.add(nazwa);
      await czekaj(opoznienie); // animacje wejścia (czas gry stoi)
      await zrzut(nazwa, strony());
    }
    async function klikTekst(page, selektor, tekst) {
      const ok = await page.evaluate((s, t) => {
        const b = [...document.querySelectorAll(s)].find((x) => x.textContent.trim() === t && !x.disabled);
        if (!b) return false;
        b.click();
        return true;
      }, selektor, tekst);
      if (!ok) throw new Error(`Nie ma przycisku ${selektor} „${tekst}”`);
    }
    async function wpiszLiczbe(t, n) {
      await czekajEkran(t, 'ekran-liczba');
      const s = String(n).replace('.', ',').replace('-', '−');
      for (const z of s) { await klikTekst(t.page, '.klawisz', z); }
      await klikTekst(t.page, '.klawisz', 'Wyślij');
    }
    async function klikKafel(t, nr) {
      await czekajEkran(t, 'ekran-odpowiedz');
      await t.page.evaluate((i) => document.querySelector('.kafel.odp-' + i).click(), nr);
    }

    while (gra.faza !== 'koniec') {
      if (Date.now() - start > LIMIT_MS) throw new Error('Gra trwa za długo; faza ' + gra.faza);
      const q = gra.pytanieAkt;
      const klucz = [gra.faza, gra.rundaNr, gra.pytanieNr, q && q.final].join('|');
      if (klucz === ostatni) { await czekaj(15); continue; }
      ostatni = klucz;
      pauza();
      try {
        const faza = gra.faza;
        const runda = gra.rundaNr;
        if (faza === 'kategoria') {
          await czekajTv('kategoria');
          const k = gra.kategoriaStan;
          const wyb = Object.values(tel).find((t) => t.id === k.wybierajacy);
          await czekajEkran(wyb, 'ekran-kategoria');
          await razZrzut('kategoria');
          if (runda !== 2) {
            // wybierający bierze kategorię z największą liczbą pytań liczbowych (żeby trafić typ `liczba`)
            const pula = gra.plan.pula;
            const ile = (nazwa) => pula.filter((x) => x.kategoria === nazwa && x.typ === 'liczba').length;
            let nr = 0;
            k.opcje.forEach((n, i) => { if (ile(n) > ile(k.opcje[nr])) nr = i; });
            await wyb.page.waitForSelector('.kategoria-btn');
            await wyb.page.evaluate((i) => document.querySelectorAll('.kategoria-btn')[i].click(), nr);
            await az(() => gra.kategoriaStan && gra.kategoriaStan.wybrana === nr, 'wybór kategorii');
            fakty.kategoriaWybrana++;
            await razZrzut('kategoria-wybrana', 500);
          } else {
            fakty.kategoriaAuto++; // runda 2: nikt nie wybiera → losowa po czasie
          }
        } else if (faza === 'przeszkadzajki') {
          await czekajTv('przeszkadzajki');
          for (const t of Object.values(tel)) await czekajEkran(t, 'ekran-przeszkadzajki');
          assert.equal(await tv.evaluate(() => window.BystrzakTV.stan.pytanie), null, 'TV nie zna jeszcze pytania');
          const dotknij = async (t, sel, tekst) => {
            await t.page.waitForSelector(sel);
            await t.page.evaluate((q, im) => [...document.querySelectorAll(q)].find((b) => !b.disabled && b.textContent.includes(im)).click(), sel, tekst);
          };
          if (!fakty.rzut) {
            // Kiedy A zobaczy planszę ataków, a kiedy Tarczę B: telefon nie może zdradzić jej przed uderzeniem na TV.
            await tel.A.page.evaluate(() => {
              const czasy = window.__tarcza = {};
              new MutationObserver(() => {
                const e = document.querySelector('.pz-ataki');
                if (e && czasy.plansza == null) czasy.plansza = performance.now();
                if (e && czasy.tarcza == null && /ma Tarczę/.test(e.textContent)) czasy.tarcza = performance.now();
              }).observe(document.body, { childList: true, subtree: true });
            });
            await razZrzut('wybor-ofiary');
            // Tapnięcie w chwili pojawienia się ekranu (wymierzone w poprzedni) nie może wybrać ofiary. Powrót telefonu
            // rysuje ekran od nowa; obserwator klika w kafelek od razu, gdy ten trafi do DOM.
            const c = tel.C.page;
            await c.evaluateOnNewDocument(() => {
              window.wczesne = 0;
              new MutationObserver(() => {
                const b = document.querySelector('.cel');
                if (b && !window.wczesne) { window.wczesne++; b.click(); document.querySelector('.pz-tarcza').click(); }
              }).observe(document, { childList: true, subtree: true });
            });
            await c.reload({ waitUntil: 'load' });
            await c.waitForSelector('.cel');
            await czekaj(500);
            assert.equal(await c.evaluate(() => window.wczesne), 1, 'obserwator kliknął zaraz po narysowaniu');
            assert.ok(await c.$('.cel'), 'C dalej wybiera');
            assert.equal(gra.rzuty.length, 0, 'tapnięcie z poprzedniego ekranu nic nie wysłało');
            await dotknij(tel.C, '.cel', 'Ola');                  // C → A
            await az(() => gra.rzuty.length === 1, 'rzut C');
            await dotknij(tel.B, '.pz-tarcza', '');               // B: Tarcza
            await az(() => gra.rzuty.length === 2, 'tarcza B');
            await az(() => tv.evaluate(() => document.querySelectorAll('.pzw-gracz.gotowe').length === 2), 'TV: dwoje gotowych');
            assert.equal(await tv.evaluate(() => document.querySelectorAll('.pzw-gracz .ma-tarcze').length), 3, 'TV nie zdradza podniesionej Tarczy');
            // telefon przeładowany po rzucie wraca do „Poleciało!” i nie zna jeszcze pułapki
            await c.reload({ waitUntil: 'load' });
            await c.waitForFunction(() => document.getElementById('ekran').textContent.includes('Poleciało'));
            assert.equal(await c.evaluate(() => document.getElementById('ekran').textContent.match(/Lustro|Mgła|Karuzela|Ślimak/)), null, 'C nie wie, co rzuca');
            await zrzut('po-wyborze', strony());
            await dotknij(tel.A, '.cel', 'Kuba');                 // A → B (zablokowane)
            await az(() => gra.rzuty.length === 3, 'rzut A');
            assert.ok(gra.rzuty.every((r) => r.rodzaj === null || r.rodzaj === 'tarcza'), 'pułapki losują się dopiero przy odsłonięciu');
            fakty.rzut = nrPytania + 1;
          } else if (!fakty.rzut2) { // następne pytanie: A znowu rzuca, B nie ma już Tarczy
            assert.equal(await tel.B.page.$('.pz-tarcza'), null, 'Tarcza jest raz na grę');
            await az(() => tv.evaluate(() => document.querySelectorAll('.pzw-gracz .ma-tarcze').length === 2), 'TV: B bez Tarczy');
            await czekaj(450); // blokada tapnięć po wejściu na ekran
            await dotknij(tel.A, '.cel', 'Kuba');
            await az(() => gra.rzuty.length === 1, 'drugi rzut A');
            fakty.rzut2 = nrPytania + 1;
          } // później nikt nie rzuca: faza trwa do końca czasu i plansza ataków jest pomijana
        } else if (faza === 'ataki') {
          await czekajTv('ataki');
          for (const t of Object.values(tel)) await czekajEkran(t, 'ekran-ataki');
          if (fakty.rzut2) {
            assert.match(await tel.B.page.$eval('#ekran', (e) => e.textContent), /Ola rzuca w\sciebie.*Mgła/s);
            continue;
          }
          await tel.A.page.waitForFunction(() => /Zosia rzuca w\sciebie.*Lustro.*Kuba ma Tarczę/s.test(document.getElementById('ekran').textContent), { timeout: 5000 });
          const t = await tel.A.page.evaluate(() => window.__tarcza);
          assert.ok(t.tarcza - t.plansza > 60, `telefon pokazał cudzą Tarczę po ${Math.round(t.tarcza - t.plansza)} ms, przed uderzeniem na TV`);
          assert.match(await tel.B.page.$eval('#ekran', (e) => e.textContent), /Tarcza zablokowała/);
          // TV odświeżony na planszy ataków rysuje ją od nowa
          await tv.reload({ waitUntil: 'load' });
          await tv.click('#wlacz');
          await az(() => tv.evaluate(() => document.querySelectorAll('.atk').length === 2 && document.querySelectorAll('.atk.zablok').length === 1), 'plansza ataków po odświeżeniu TV');
          fakty.ataki = true;
          await razZrzut('ataki', 2600);
        } else if (faza === 'pytanie') {
          nrPytania++;
          await czekajTv('pytanie');
          // przeładowanie telefonu C w środku gry (runda 2, pierwsze pytanie)
          if (runda === 2 && gra.pytanieNr === 1 && !fakty.przeladowanie) {
            const ileGraczy = gra.gracze.length;
            await tel.C.page.reload({ waitUntil: 'load' });
            await czekajEkran(tel.C, 'ekran-pytanie');
            await az(() => gra.gracze.find((x) => x.id === tel.C.id).online, 'C wraca online');
            assert.equal(gra.gracze.length, ileGraczy, 'przeładowanie nie tworzy nowego gracza');
            fakty.przeladowanie = true;
            await razZrzut('po-przeladowaniu', 500);
          }
          // B włącza „podwójną” w fazie pytanie (pierwsze pytanie)
          if (!q.final && !fakty.podwojna) {
            await czekajEkran(tel.B, 'ekran-pytanie');
            await tel.B.page.click('.joker.j-podwojna');
            await az(() => gra.podwojnaTeraz.has(tel.B.id), 'podwójna B');
            fakty.podwojna = true;
          }
          if (fakty.rzut === nrPytania) { // (010) ikony przeszkadzajek z awatarem atakującego przy ofiarach
            await az(() => tv.evaluate(() => document.querySelectorAll('.chip .pz-ikona .awatar').length === 2), 'ikony przeszkadzajek na TV');
            await czekajEkran(tel.A, 'ekran-pytanie');
            assert.equal(await tel.A.page.$('.cel'), null, 'w pytaniu nie da się już rzucić');
            await zrzut('pytanie-z-ikonami', strony());
          }
          if (q.final) { await czekajEkran(tel.A, 'ekran-pytanie'); await razZrzut('final-pytanie'); }
          else if (q.typ === 'liczba') { await czekajEkran(tel.A, 'ekran-pytanie'); await razZrzut('pytanie-liczba'); }
          else { await czekajEkran(tel.A, 'ekran-pytanie'); await razZrzut('pytanie'); }
        } else if (faza === 'odpowiedz') {
          await czekajTv('pytanie');
          const pop = q.poprawna;
          const brakC = !q.final && nrPytania % 3 === 0; // co trzecie pytanie C nie odpowiada
          // (006) każdy telefon zgłasza `pokazano` po narysowaniu przycisków — czas liczy się od tej chwili
          await az(() => Object.values(tel).every((t) => gra.pokazano.has(t.id)), 'pokazano od wszystkich telefonów');
          if (fakty.rzut === nrPytania) { // (007) A ma Lustro (baner + odbite teksty), B z tarczą — bez efektów
            await tel.A.page.waitForSelector('.pz.lustro');
            await tel.A.page.waitForSelector('.baner-pz .k-lustro');
            assert.equal(await tel.B.page.$('.baner-pz'), null, 'tarcza: B bez przeszkadzajek');
            fakty.efekt = true;
          }
          if (q.typ === 'liczba') {
            fakty.liczba = true;
            await czekajEkran(tel.A, 'ekran-liczba');
            await razZrzut('odpowiedz-liczba');
            await wpiszLiczbe(tel.A, pop);
            await wpiszLiczbe(tel.B, Math.round(pop * 1.2 * 1000) / 1000);
            if (!brakC) await wpiszLiczbe(tel.C, 1);
          } else {
            const zla = (pop + 1) % q.odpowiedzi.length;
            const polowaTeraz = !q.final && !fakty.polowa && q.odpowiedzi.length >= 4;
            if (polowaTeraz) {
              for (const t of [tel.A, tel.C]) {
                await czekajEkran(t, 'ekran-odpowiedz');
                await t.page.click('.joker.j-polowa');
                await az(() => (gra.ukryte.get(t.id) || []).length === 2, 'pół na pół ' + t.kto);
                await az(async () => (await t.page.$$('.kafel.ukryty')).length === 2, 'ukryte kafle ' + t.kto);
              }
              const ukA = await tel.A.page.evaluate(() => [...document.querySelectorAll('.kafel')].map((k, i) => (k.classList.contains('ukryty') ? i : -1)).filter((i) => i >= 0));
              const ukC = await tel.C.page.evaluate(() => [...document.querySelectorAll('.kafel')].map((k, i) => (k.classList.contains('ukryty') ? i : -1)).filter((i) => i >= 0));
              assert.deepEqual(ukA, ukC, 'pół na pół: ten sam zestaw ukrytych u obu graczy');
              assert.ok(!ukA.includes(pop), 'poprawna nie jest ukryta');
              fakty.polowa = true;
              await razZrzut('odpowiedz-polowa', 300);
            } else if (q.final) {
              await czekajEkran(tel.A, 'ekran-odpowiedz');
              await razZrzut('final-odpowiedz');
            } else {
              await czekajEkran(tel.A, 'ekran-odpowiedz');
              await razZrzut('odpowiedz');
            }
            await klikKafel(tel.A, pop);
            const ukB = gra.ukryte.get(tel.B.id) || [];
            await klikKafel(tel.B, ukB.includes(zla) ? pop : zla);
            if (!q.final && !brakC) {
              const ukC = gra.ukryte.get(tel.C.id) || [];
              const cOdp = nrPytania % 2 ? pop : [...q.odpowiedzi.keys()].find((i) => i !== pop && !ukC.includes(i));
              await klikKafel(tel.C, cOdp);
            }
          }
          if (brakC || q.final) fakty.brak = true;
          if (gra.faza === 'odpowiedz') { await czekajEkran(tel.A, 'ekran-zapisane'); await razZrzut('zapisane', 300); }
        } else if (faza === 'odkrycie') {
          await czekajTv('pytanie');
          for (const t of Object.values(tel)) await czekajEkran(t, 'ekran-odkrycie');
          const wA = gra.odkrycieStan.wyniki.find((w) => w.id === tel.A.id);
          const wC = gra.odkrycieStan.wyniki.find((w) => w.id === tel.C.id);
          assert.ok(wA.poprawnie, 'A odpowiada dobrze');
          if (wC.odp == null) {
            const tyt = await tel.C.page.$eval('.wynik-tytul', (e) => e.textContent);
            assert.equal(tyt, 'Czas minął', 'neutralny tekst przy braku odpowiedzi');
          }
          // konfetti pod napisem wyniku (A trafił → konfetti)
          await tel.A.page.waitForSelector('.konfetti');
          // Napis wyniku zawsze nad konfetti: przez ~1,2 s spadania siatka punktów na tekście (płatki chwilowo
          // „klikalne”) nigdy nie trafia w płatek — trafiłaby, gdyby leżał nad tekstem.
          const kolizje = await tel.A.page.evaluate(async () => {
            const teksty = [...document.querySelectorAll('.wynik-tytul, .wynik-punkty')];
            const zakres = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); };
            const platki = () => document.querySelectorAll('.konfetti, .konfetti i');
            const opis = [];
            for (let krok = 0; krok < 6; krok++) {
              platki().forEach((e) => { e.style.pointerEvents = 'auto'; });
              for (const t of teksty) {
                const r = zakres(t);
                for (let x = r.left + 2; x < r.right; x += 6) {
                  for (let y = r.top + 2; y < r.bottom; y += 6) {
                    const e = document.elementFromPoint(x, y);
                    if (e && e.closest('.konfetti')) opis.push(`płatek nad „${t.textContent}” w ${Math.round(x)},${Math.round(y)}`);
                  }
                }
              }
              platki().forEach((e) => { e.style.pointerEvents = ''; });
              await new Promise((ok) => setTimeout(ok, 200));
            }
            return opis;
          });
          assert.deepEqual(kolizje, [], 'konfetti przykrywa napis wyniku');
          const nazwa = q.final ? 'final-odkrycie' : q.typ === 'liczba' ? 'odkrycie-liczba' : 'odkrycie';
          await razZrzut(nazwa, 450);
        } else if (faza === 'ranking') {
          await czekajTv('ranking');
          await czekajEkran(tel.A, 'ekran-ranking');
          await razZrzut('ranking', 1200);
        } else if (faza === 'zaklad') {
          await czekajTv('zaklad');
          await czekajEkran(tel.A, 'ekran-zaklad');
          await razZrzut('zaklad');
          // A stawia połowę (szybki przycisk), B stawia wszystko suwakiem, C nic (brak = 0)
          await tel.A.page.evaluate(() => { const s = document.querySelectorAll('.szybki'); if (s.length) s[Math.min(1, s.length - 1)].click(); });
          await tel.A.page.evaluate(() => document.querySelector('#ekran .wielki.akcja').click());
          await az(() => gra.zaklady.has(tel.A.id), 'zakład A');
          await czekajEkran(tel.B, 'ekran-zaklad');
          await tel.B.page.evaluate(() => {
            const s = document.querySelector('.suwak');
            if (s) { s.value = s.max; s.dispatchEvent(new Event('input', { bubbles: true })); }
            document.querySelector('#ekran .wielki.akcja').click();
          });
          await az(() => gra.zaklady.has(tel.B.id), 'zakład B');
          fakty.zaklad = true;
          await razZrzut('zaklad-postawiony', 300);
        }
      } finally {
        wznow();
      }
    }

    // ── koniec ──
    pauza();
    await czekajTv('koniec');
    for (const t of Object.values(tel)) await czekajEkran(t, 'ekran-koniec');
    // (008) przemowa zwycięzcy: Ola ma pole, inni widzą „pisze przemowę…”
    const zwyc = gra.gracze.slice().sort((a, b) => b.punkty - a.punkty)[0];
    const tz = Object.values(tel).find((t) => t.id === zwyc.id);
    const inny = Object.values(tel).find((t) => t.id !== zwyc.id);
    await tz.page.waitForSelector('#ekran .przemowa-pole', { visible: true });
    await inny.page.waitForSelector('#ekran .przemowa.czeka', { visible: true });
    await czekaj(3000); // podium odsłania zwycięzcę po ~2,3 s
    await zrzut('koniec-pisze', strony());
    const PRZEMOWA = 'Dzięki wszystkim! Rewanż w sobotę, przynoszę chipsy 🍿';
    await tz.page.type('#ekran .przemowa-pole', PRZEMOWA);
    await czekaj(200);
    await zrzut('koniec-wpisane', { ['tel' + tz.kto]: tz.page });
    await tz.page.click('#ekran .przemowa-wyslij');
    await az(() => gra.przemowaStan && gra.przemowaStan.tekst === PRZEMOWA, 'przemowa w silniku');
    await tv.waitForSelector('.dymek-przemowy .dp-tekst', { visible: true });
    await inny.page.waitForSelector('#ekran .przemowa.dymek', { visible: true });
    await az(() => tv.evaluate(() => { const s = window.BystrzakTV.stan; return s.lektor.gotowe === true && /mówi:/.test(s.lektor.kwestie[0]); }), 'TV dostał przemowę do czytania', 15000);
    fakty.przemowaPlik = await tv.evaluate(() => window.BystrzakTV.stan.lektor.pliki[0]);
    await czekaj(800);
    await zrzut('koniec-przemowa', strony());
    wznow();

    // ── sprawdzenia ──
    mowy.push(...(await tv.evaluate(() => window.__mowy)));
    const pk = Object.fromEntries(gra.gracze.map((g) => [g.imie, g.punkty]));
    log('punkty:', JSON.stringify(pk));
    log('fakty:', JSON.stringify(fakty));
    log(`TV pobrał ${mp3.size} nagrań lektora; speechSynthesis (wyciszone): ${mowy.length}`);
    assert.equal(gra.faza, 'koniec');
    assert.equal(gra.gracze.length, 3, 'bez graczy-duchów');
    // (011) drugi pokój grał cały czas i nic się nie pomieszało
    log(`drugi pokój ${kod2}: faz ${fazy2.length}, skończonych gier ${fazy2.filter((f) => f === 'koniec').length}`);
    assert.ok(fazy2.includes('koniec'), 'drugi pokój nie skończył żadnej gry: ' + fazy2.join(','));
    assert.deepEqual(gra2.gracze.map((g) => g.imie), ['Dorota']);
    assert.ok(!gra.gracze.some((g) => g.imie === 'Dorota'));
    const widok2 = await tv2.evaluate(() => ({ kod: window.BystrzakTV.stan.kod, gracze: window.BystrzakTV.stan.gracze.map((g) => g.imie) }));
    assert.deepEqual(widok2, { kod: kod2, gracze: ['Dorota'] });
    // Przy SZYBKO fazy zmieniają się szybciej niż trwa animacja wejścia ekranu, więc zatrzymujemy zegar drugiej gry.
    const stop2 = Date.now();
    gra2.teraz = () => stop2;
    await czekaj(700);
    const ekranD = await telD.evaluate(() => {
      const w = document.querySelector('#ekran > *');
      return { tekst: w ? w.innerText.trim() : '', opacity: w ? getComputedStyle(w).opacity : null };
    });
    log('telefon w drugim pokoju (' + gra2.faza + '):', JSON.stringify(ekranD));
    assert.ok(ekranD.tekst && ekranD.opacity === '1', 'ekran telefonu pusty po animacji');
    await zrzut('drugi-pokoj', { tv2, telD });
    log(`lektor_koniec z TV: ${lektorKonce}; fazy: ${[...fazyWidziane].join(',')}`);
    assert.ok(lektorKonce >= 10, 'TV nie zgłasza lektor_koniec');
    assert.ok(fazyWidziane.has('zaczynamy'), 'brak planszy „Zaczynamy!”');
    assert.ok(mp3.size >= 1, 'TV nie zażądał żadnego /lektor/*.mp3');
    log(`przemowa: plik lektora na żywo = ${fakty.przemowaPlik}`);
    assert.ok(gra.lektor.kwestie[0].startsWith(gra.gracze[0].imie + ' mówi: Dzięki wszystkim!'), 'lektor czyta przemowę: ' + gra.lektor.kwestie[0]);
    assert.ok(fakty.liczba, 'w grze nie było pytania liczbowego (zmień E2E_ZIARNO)');
    assert.ok(fakty.rzut && fakty.rzut2 && fakty.ataki && fakty.efekt, 'pułapki: rzut przed dwoma pytaniami, plansza ataków i efekt na telefonie');
    assert.ok(fakty.polowa && fakty.podwojna && fakty.przeladowanie && fakty.brak && fakty.zaklad, 'nie wszystkie scenariusze: ' + JSON.stringify(fakty));
    assert.ok(fakty.kategoriaWybrana >= 1 && fakty.kategoriaAuto >= 1, 'wybór kategorii: ręczny i automatyczny');
    assert.ok(pk.Ola > pk.Kuba, 'Ola (zawsze dobrze) ma więcej niż Kuba (zawsze źle)');
    const zrodlo = fs.readFileSync(path.join(KORZEN, 'public', 'telefon.js'), 'utf8');
    assert.ok(!/Wybrałeś|zdążyłeś|wybrał\(a\)/.test(zrodlo), 'teksty telefonu mają być neutralne płciowo');
    if (bledy.length) throw new Error('Błędy w przeglądarkach:\n  ' + bledy.join('\n  '));
    log(`zrzuty (${zrzuty.length}): ${KATALOG}`);
    console.log('E2E OK');
  } catch (e) {
    // diagnostyka: stan gry, ekrany telefonów i zrzuty wszystkich stron w chwili błędu
    const q = gra.pytanieAkt;
    console.error('Stan przy błędzie:', JSON.stringify({ faza: gra.faza, runda: gra.rundaNr, pytanieNr: gra.pytanieNr, typ: q && q.typ, final: q && q.final, zegarStoi: zegar.stop != null }));
    for (const [kto, page] of Object.entries(diagStrony)) {
      try {
        const kl = await page.evaluate(() => { const x = document.getElementById('ekran') || document.getElementById('scena'); return x ? x.className + ' ' + (x.dataset.sc || '') : '?'; });
        console.error(`  ${kto}: ${kl}`);
        await page.screenshot({ path: path.join(KATALOG, `blad-${kto}.png`) });
      } catch (e2) { /* nic */ }
    }
    if (bledy.length) console.error('Błędy w przeglądarkach:\n  ' + bledy.join('\n  '));
    throw e;
  } finally {
    await browser.close().catch(() => {});
    await srv.close();
  }

  // (013) Log gry: po zamknięciu serwera wszystko jest na dysku; narzędzie pokazuje każde pytanie, sekretów brak.
  const { wczytaj, plikiZKatalogu, raport } = require('../scripts/logi');
  const pliki = plikiZKatalogu(LOGI);
  const tekst = pliki.map((f) => fs.readFileSync(f, 'utf8')).join('');
  assert.ok(!tekst.includes(srv.klucz), 'klucz TV nie trafia do logu');
  for (const g of gra.gracze) assert.ok(!tekst.includes(g.token), 'token gracza nie trafia do logu');
  const zd = wczytaj(pliki);
  const wyniki = zd.filter((z) => z.pokoj === srv.kod && z.typ === 'wyniki');
  const r = raport(zd, srv.kod);
  const naglowki = r.split('\n').filter((l) => /^#\d+ · /.test(l));
  assert.ok(wyniki.length >= 13, 'w logu jest cała gra: ' + wyniki.length);
  assert.equal(naglowki.length, wyniki.length, 'raport pokazuje każde pytanie');
  for (const w of wyniki) assert.ok(naglowki.some((l) => l.startsWith(`#${w.nr} · `)), 'raport ma pytanie #' + w.nr);
  log(`log gry: ${LOGI} (pytań ${wyniki.length}); podgląd: LOGI_DIR=${LOGI} npm run logi -- ${srv.kod}`);
  console.log(r.split('\n').slice(0, 30).join('\n'));
  console.log('E2E LOGI OK');
}

main().catch((e) => {
  console.error('E2E BŁĄD:', e && e.stack || e);
  process.exit(1);
});
