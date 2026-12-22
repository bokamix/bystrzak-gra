#!/usr/bin/env node
// Test e2e telefonu + zrzuty ekranów (zadanie 003).
// Uruchom: node scripts/telefon-zrzuty.js [katalog-na-zrzuty]   (PORT=3303 domyślnie, wymaga Google Chrome)
// Serwer w tym samym procesie z „zamrożonym” zegarem gry: fazy przesuwa TV przez `dalej`, więc zrzuty są powtarzalne.
// Telefon = headless Chrome 390×844 (isMobile, hasTouch), reszta graczy = boty WebSocket.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const WebSocket = require('ws');
const puppeteer = require('puppeteer-core');
const { uruchom } = require('../server');

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.PORT || 3303);
const KATALOG = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bystrzak-telefon'));
const VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true };

function zestaw() {
  const w6 = (pytanie, odpowiedzi, poprawna) => ({ kategoria: 'Sześć odpowiedzi', typ: 'wybor', trudnosc: 1, pytanie, odpowiedzi, poprawna, ciekawostka: 'Ciekawostka.' });
  const w4 = (pytanie, odpowiedzi, poprawna) => ({ kategoria: 'Cztery odpowiedzi', typ: 'wybor', trudnosc: 2, pytanie, odpowiedzi, poprawna });
  const li = (pytanie, poprawna, jednostka) => ({ kategoria: 'Liczby', typ: 'liczba', trudnosc: 2, pytanie, poprawna, jednostka });
  return {
    tytul: 'Test telefonu',
    pytania: [
      w6('Która planeta jest największa?', ['Merkury', 'Wenus', 'Ziemia', 'Mars', 'Jowisz', 'Saturn'], 4),
      w6('Który z tych filmów jest najstarszy?', ['Obcy – decydujące starcie', 'Szczęki', 'Gwiezdne wojny: Nowa nadzieja', 'Powrót do przyszłości', 'Terminator', 'Rocky'], 1),
      w6('Ile nóg ma pająk?', ['4', '6', '8', '10', '12', '16'], 2),
      w6('Który kolor powstaje z niebieskiego i żółtego?', ['Zielony', 'Fioletowy', 'Pomarańczowy', 'Brązowy', 'Różowy', 'Szary'], 0),
      w4('Jaka jest stolica Australii?', ['Canberra', 'Sydney', 'Melbourne', 'Perth'], 0),
      w4('Który pierwiastek ma symbol Fe?', ['Żelazo', 'Fluor', 'Fosfor', 'Ferm'], 0),
      { kategoria: 'Cztery odpowiedzi', typ: 'prawda_falsz', trudnosc: 1, pytanie: 'Błyskawica jest gorętsza niż powierzchnia Słońca.', poprawna: true },
      w4('Najdłuższa rzeka Europy to:', ['Wołga', 'Dunaj', 'Ren', 'Wisła'], 0),
      li('W którym roku odbyła się bitwa pod Grunwaldem?', 1410, 'rok'),
      li('Ile kości ma dorosły człowiek?', 206),
      li('Ile metrów ma maraton?', 42195, 'm'),
      li('W którym roku wydano pierwszy film „Gwiezdne wojny”?', 1977, 'rok'),
      { kategoria: 'Finał', typ: 'wybor', trudnosc: 3, pytanie: 'Który ocean jest najgłębszy?', odpowiedzi: ['Spokojny', 'Atlantycki', 'Indyjski', 'Arktyczny'], poprawna: 0 },
    ],
  };
}

const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
async function az(warunek, opis, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (warunek()) return;
    await czekaj(30);
  }
  throw new Error('Nie doczekałem się: ' + opis);
}

const KOD = 'TEST';
function bot(port, imie, awatar) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?pokoj=${KOD}`);
    const b = { ws, imie, id: null, stan: null, bledy: [] };
    b.wyslij = (o) => ws.send(JSON.stringify(o));
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t === 'witaj') { b.id = m.id; resolve(b); }
      if (m.t === 'stan') b.stan = m.stan;
      if (m.t === 'blad') b.bledy.push(m.tekst);
    });
    ws.once('open', () => { if (imie) b.wyslij({ t: 'dolacz', imie, awatar }); else resolve(b); });
    ws.once('error', reject);
  });
}

async function main() {
  fs.mkdirSync(KATALOG, { recursive: true });
  const plik = path.join(os.tmpdir(), 'bystrzak-telefon-zestaw.json');
  fs.writeFileSync(plik, JSON.stringify(zestaw(), null, 1));
  const srv = await uruchom({ port: PORT, plik, cicho: true, pokoj: { kod: KOD }, host: '127.0.0.1', publicUrl: `http://127.0.0.1:${PORT}/` });
  const gra = srv.gra;
  const zegar = { t: Date.now() };
  gra.teraz = () => zegar.t;   // zamrożony zegar gry: fazy kończy tylko `dalej`
  const url = `http://127.0.0.1:${PORT}/p/${KOD}`;

  const tv = await bot(PORT, null);
  tv.wyslij({ t: 'tv', klucz: srv.klucz });
  const dalej = () => tv.wyslij({ t: 'dalej' });
  // (010) przed pytaniem jest wybór ofiary (zrzuty: scripts/zrzuty-przeszkadzajki.js) — pomijamy
  const pominWybor = async () => {
    if (gra.faza === 'przeszkadzajki') { dalej(); await az(() => gra.faza === 'pytanie', 'pytanie po wyborze ofiary'); }
  };

  const przegladarka = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run', '--lang=pl-PL', '--mute-audio'] });
  const bledyKonsoli = [];
  const zrzuty = [];
  const przepelnienia = [];
  let ramkiOdpowiedz = 0;

  async function nowaStrona(kontekst, nazwa) {
    const p = await kontekst.newPage();
    await p.setViewport(VIEWPORT);
    await p.evaluateOnNewDocument(() => {
      try { speechSynthesis.speak = () => {}; } catch (e) { /* brak */ }
      // Rejestr gniazd — test zrywa połączenie „jak po uśpieniu telefonu”.
      const Orig = window.WebSocket;
      window.__gniazda = [];
      window.WebSocket = function (u, p) { const s = p ? new Orig(u, p) : new Orig(u); window.__gniazda.push(s); return s; };
      window.WebSocket.prototype = Orig.prototype;
      Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    });
    // /grafika/logo.svg robi zadanie 002 — w tym worktree go nie ma, telefon pokazuje wtedy napis.
    p.on('console', (m) => { if (m.type() === 'error' && !/\/grafika\//.test((m.location() || {}).url || '')) bledyKonsoli.push(`[${nazwa}] ${m.text()}`); });
    p.on('pageerror', (e) => bledyKonsoli.push(`[${nazwa}] pageerror: ${e.message}`));
    return p;
  }

  async function zrzut(p, nazwa) {
    await czekaj(1000); // animacje wejścia i licznik punktów
    const plikZ = path.join(KATALOG, nazwa + '.png');
    await p.screenshot({ path: plikZ });
    zrzuty.push(plikZ);
    const ofl = await p.evaluate(() => {
      const e = document.getElementById('ekran');
      const d = document.documentElement;
      const r = [];
      if (d.scrollHeight > innerHeight + 1 || d.scrollWidth > innerWidth + 1) r.push('dokument');
      if (!e.classList.contains('ekran-dolacz') && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1)) r.push('#ekran ' + e.scrollHeight + '>' + e.clientHeight);
      for (const x of e.querySelectorAll('.kafel-tekst')) if (x.scrollHeight > x.clientHeight + 2) r.push('ucięty tekst kafelka: ' + x.textContent);
      return r;
    });
    if (ofl.length) przepelnienia.push(nazwa + ': ' + ofl.join(', '));
  }

  const ekran = (p, klasa, ms = 10000) => p.waitForSelector('#ekran.' + klasa, { timeout: ms });

  // ── dołączanie ──
  const kontekst = przegladarka.defaultBrowserContext();
  const tel = await nowaStrona(kontekst, 'telefon');
  const cdp = await tel.createCDPSession();
  await cdp.send('Network.enable');
  cdp.on('Network.webSocketFrameSent', (e) => { if (/"t":"odpowiedz"/.test(e.response.payloadData)) ramkiOdpowiedz++; });

  await tel.goto(url, { waitUntil: 'load' });
  await ekran(tel, 'ekran-dolacz');
  await tel.type('#imie', 'Wojtek');
  await tel.tap('.awatar[data-a="🦉"]');
  await zrzut(tel, '01-dolacz');
  await tel.tap('button[type=submit]');
  await ekran(tel, 'ekran-lobby');
  const ja = gra.gracze.find((g) => g.imie === 'Wojtek');
  assert.ok(ja, 'telefon dołączył');
  const jaId = ja.id;

  const ala = await bot(PORT, 'Ala', '🦊');
  const olek = await bot(PORT, 'Olek', '🐼');
  const boty = [ala, olek];

  const kontekst2 = await przegladarka.createBrowserContext();
  const tel2 = await nowaStrona(kontekst2, 'telefon2');
  await tel2.goto(url, { waitUntil: 'load' });
  await ekran(tel2, 'ekran-dolacz');
  await tel2.type('#imie', 'Kasia');
  await tel2.tap('button[type=submit]');
  await ekran(tel2, 'ekran-lobby');
  await tel2.waitForFunction(() => document.querySelectorAll('.gracz').length === 4);
  await zrzut(tel2, '03-lobby-gracz');
  await tel.waitForFunction(() => document.querySelectorAll('.gracz').length === 4);
  await zrzut(tel, '02-lobby-vip');
  await kontekst2.close(); // Kasia zostaje offline

  // ── start przez VIP ──
  await tel.tap('.dol .wielki');
  await az(() => gra.faza === 'zaczynamy', 'plansza startowa'); // (006) zegar stoi, więc kończy ją `dalej`
  dalej();
  await az(() => gra.faza === 'kategoria', 'faza kategoria');

  const gotowe = new Set();
  const poprawna = () => gra.pytanieAkt.poprawna;
  const zla = (id) => {
    const n = gra.pytanieAkt.odpowiedzi.length;
    const ukryte = gra.ukryte.get(id) || [];
    for (let i = 1; i < n; i++) { const x = (poprawna() + i) % n; if (!ukryte.includes(x)) return x; }
    return 0;
  };

  async function kategoria(nazwa) {
    const k = gra.kategoriaStan;
    assert.ok(k.opcje.includes(nazwa), 'kategoria w opcjach: ' + nazwa + ' / ' + k.opcje);
    if (k.wybierajacy === jaId) {
      await tel.waitForSelector('.kategoria-btn');
      if (!gotowe.has('wyb')) { await zrzut(tel, '04-kategoria-wybieram'); gotowe.add('wyb'); }
      const przyciski = await tel.$$('.kategoria-btn');
      for (const b of przyciski) {
        if ((await b.evaluate((x) => x.textContent)) === nazwa) { await b.tap(); break; }
      }
    } else {
      await ekran(tel, 'ekran-kategoria');
      if (!gotowe.has('czeka')) { await zrzut(tel, '05-kategoria-czeka'); gotowe.add('czeka'); }
      boty.find((b) => b.id === k.wybierajacy).wyslij({ t: 'kategoria', nr: k.opcje.indexOf(nazwa) });
    }
    await az(() => gra.kategoriaStan.wybrana != null, 'wybrana kategoria');
    if (!gotowe.has('katw')) { await tel.waitForSelector('.kategoria-wybrana'); await zrzut(tel, '05b-kategoria-wybrana'); gotowe.add('katw'); }
    dalej();
    await az(() => gra.faza !== 'kategoria', 'koniec kategorii');
    await pominWybor();
    assert.equal(gra.faza, 'pytanie');
  }

  // Jedno pytanie: plan = { boty: {imie: 'dobrze'|'zle'|null}, telefon: async () => {...}, zrzutPytanie, zrzutOdkrycie, joker2 }
  async function pytanie(plan) {
    await ekran(tel, 'ekran-pytanie');
    if (plan.zrzutPytanie) await zrzut(tel, plan.zrzutPytanie);
    if (plan.joker2) {
      await tel.tap('.joker.j-podwojna');
      await tel.waitForSelector('.joker.j-podwojna.s-aktywny');
      if (plan.zrzutJoker2) await zrzut(tel, plan.zrzutJoker2);
    }
    dalej();
    await az(() => gra.faza === 'odpowiedz', 'faza odpowiedz');
    if (plan.zrzutOdp) {
      await tel.waitForSelector('#ekran.ekran-odpowiedz, #ekran.ekran-liczba');
      await zrzut(tel, plan.zrzutOdp);
      await tel.setViewport({ ...VIEWPORT, width: 360, height: 640 });
      await zrzut(tel, plan.zrzutOdp + '-360x640');
      await tel.setViewport(VIEWPORT);
    }
    if (plan.telefon) await plan.telefon(); // telefon pierwszy — inaczej po jego odpowiedzi od razu jest odkrycie
    for (const b of boty) {
      const co = (plan.boty || {})[b.imie];
      if (co === 'dobrze') b.wyslij({ t: 'odpowiedz', ...(gra.pytanieAkt.typ === 'liczba' ? { liczba: gra.pytanieAkt.poprawna } : { nr: poprawna() }) });
      if (co === 'zle') b.wyslij({ t: 'odpowiedz', ...(gra.pytanieAkt.typ === 'liczba' ? { liczba: gra.pytanieAkt.poprawna + 500 } : { nr: zla(b.id) }) });
    }
    const odpowiadajacy = boty.filter((b) => (plan.boty || {})[b.imie]);
    await az(() => gra.faza !== 'odpowiedz' || odpowiadajacy.every((b) => gra.odpowiedzi.has(b.id)), 'odpowiedzi botów');
    if (gra.faza === 'odpowiedz') dalej();
    await az(() => gra.faza === 'odkrycie', 'faza odkrycie');
    await ekran(tel, 'ekran-odkrycie');
    if (plan.zrzutOdkrycie) await zrzut(tel, plan.zrzutOdkrycie);
    dalej();
    await az(() => gra.faza !== 'odkrycie', 'koniec odkrycia');
    await pominWybor();
  }

  const dobrzeOba = { Ala: 'dobrze', Olek: 'dobrze' };

  // ── runda 1: 6 odpowiedzi ──
  await kategoria('Sześć odpowiedzi');
  await pytanie({
    zrzutPytanie: '06-pytanie-jokery',
    zrzutOdp: '07-odpowiedz-6-r1p1',
    boty: dobrzeOba,
    telefon: async () => {
      await tel.tap('.joker.j-polowa');
      await tel.waitForSelector('.kafel.ukryty');
      await zrzut(tel, '08-po-polowie');
      await tel.tap('.kafel.odp-' + poprawna());
      await ekran(tel, 'ekran-zapisane');
      await zrzut(tel, '09-zapisane');
    },
    zrzutOdkrycie: '10-odkrycie-dobrze',
  });
  // Pytanie 2: podwójne tapnięcie (nie da się wysłać dwa razy), zła odpowiedź.
  await pytanie({
    zrzutOdp: '07-odpowiedz-6-r1p2',
    boty: dobrzeOba,
    telefon: async () => {
      await ekran(tel, 'ekran-odpowiedz');
      const przed = ramkiOdpowiedz;
      const a = zla(jaId);
      const b = (a + 1) % 6 === poprawna() ? (a + 2) % 6 : (a + 1) % 6;
      await tel.evaluate((a, b) => {
        const k = document.querySelectorAll('.kafel');
        k[a].click(); k[a].click(); k[b].click();
      }, a, b);
      await ekran(tel, 'ekran-zapisane');
      await czekaj(300);
      assert.equal(ramkiOdpowiedz - przed, 1, 'jedna wiadomość odpowiedz mimo trzech tapnięć');
      await az(() => gra.odpowiedzi.has(jaId), 'odpowiedź zapisana');
      assert.equal(gra.odpowiedzi.get(jaId).odp, a, 'zapisana pierwsza tapnięta odpowiedź');
    },
    zrzutOdkrycie: '11-odkrycie-zle',
  });
  await pytanie({ boty: dobrzeOba, zrzutOdp: '07-odpowiedz-6-r1p3', zrzutOdkrycie: '12-odkrycie-nie-zdazyl' });
  await pytanie({ boty: dobrzeOba, zrzutOdp: '07-odpowiedz-6-r1p4' });
  await az(() => gra.faza === 'ranking', 'ranking 1');
  await ekran(tel, 'ekran-ranking');
  await zrzut(tel, '13-ranking');
  dalej();
  await az(() => gra.faza === 'kategoria', 'kategoria 2');

  // ── runda 2: 4 odpowiedzi (wybiera wylosowany gracz — telefon albo bot) ──
  await kategoria('Cztery odpowiedzi');
  const kliknijDobrze = async () => {
    await ekran(tel, 'ekran-odpowiedz');
    await tel.tap('.kafel.odp-' + poprawna());
    await ekran(tel, 'ekran-zapisane');
  };
  await pytanie({
    joker2: true,
    zrzutJoker2: '14-pytanie-podwojna-wlaczona',
    boty: { Olek: 'dobrze' },
    zrzutOdp: '15-odpowiedz-r2p1',
    telefon: async () => {
      await tel.tap('.kafel.odp-' + poprawna());
      await ekran(tel, 'ekran-zapisane');
    },
  });
  // Pytanie 2: przeładowanie strony w trakcie `odpowiedz`.
  await pytanie({
    boty: { Olek: 'dobrze' },
    telefon: async () => {
      await ekran(tel, 'ekran-odpowiedz');
      const g = gra.gracze.find((x) => x.id === jaId);
      const punkty = g.punkty;
      const ilu = gra.gracze.length;
      await tel.reload({ waitUntil: 'load' });
      await ekran(tel, 'ekran-odpowiedz');
      const pasek = await tel.evaluate(() => [document.getElementById('pasek-imie').textContent, document.getElementById('pasek-punkty').textContent]);
      assert.equal(pasek[0], 'Wojtek', 'to samo imię po przeładowaniu');
      assert.equal(pasek[1].replace(/\D/g, ''), String(punkty), 'te same punkty po przeładowaniu');
      assert.equal(gra.gracze.length, ilu, 'brak nowego gracza');
      assert.equal(gra.gracze.find((x) => x.id === jaId).online, true, 'gracz online');
      await zrzut(tel, '16-po-przeladowaniu');
      await tel.tap('.kafel.odp-' + poprawna());
      await az(() => gra.odpowiedzi.has(jaId), 'odpowiedź po przeładowaniu');
    },
  });
  // Pytanie 3: zerwane połączenie (jak po uśpieniu telefonu) → samo wraca, ten sam gracz, jedna odpowiedź.
  const ostatnieGniazdo = 'window.__gniazda[window.__gniazda.length - 1]';
  await pytanie({
    boty: { Olek: 'dobrze' },
    zrzutOdp: '15-odpowiedz-r2p3',
    telefon: async () => {
      const ilu = gra.gracze.length;
      const punkty = gra.gracze.find((x) => x.id === jaId).punkty;
      const gniazdPrzed = await tel.evaluate(() => window.__gniazda.length);
      await tel.evaluate(`${ostatnieGniazdo}.close()`);
      await tel.waitForFunction((n) => window.__gniazda.length > n && window.__gniazda[window.__gniazda.length - 1].readyState === 1, { timeout: 8000 }, gniazdPrzed);
      await tel.waitForFunction(() => document.getElementById('lacze').hidden && !document.body.classList.contains('rozlaczony') && document.querySelector('#ekran.ekran-odpowiedz .kafel'), { timeout: 8000 });
      assert.equal(gra.gracze.length, ilu, 'brak nowego gracza po zerwaniu');
      const g = gra.gracze.find((x) => x.id === jaId);
      assert.equal(g.online, true, 'online po powrocie');
      assert.equal(g.punkty, punkty, 'te same punkty po powrocie');
      const przed = ramkiOdpowiedz;
      await tel.tap('.kafel.odp-' + poprawna());
      await az(() => gra.odpowiedzi.has(jaId), 'odpowiedź po powrocie');
      await czekaj(200);
      assert.equal(ramkiOdpowiedz - przed, 1, 'jedna ramka odpowiedz po powrocie');
    },
  });
  // Pytanie 4: odpowiedź zginęła w martwym gnieździe → po ponownym połączeniu telefon dosyła ją sam.
  await pytanie({
    boty: { Olek: 'dobrze' },
    telefon: async () => {
      await ekran(tel, 'ekran-odpowiedz');
      await tel.evaluate(`${ostatnieGniazdo}.send = () => {}`);
      await tel.tap('.kafel.odp-' + poprawna());
      await ekran(tel, 'ekran-zapisane');
      await czekaj(200);
      assert.equal(gra.odpowiedzi.has(jaId), false, 'odpowiedź naprawdę zginęła');
      await tel.evaluate(`${ostatnieGniazdo}.close()`);
      await az(() => gra.odpowiedzi.has(jaId), 'odpowiedź dosłana po powrocie', 8000);
      assert.equal(gra.odpowiedzi.get(jaId).odp, poprawna());
    },
    zrzutOdkrycie: '17-odkrycie-seria',
  });
  await az(() => gra.faza === 'ranking', 'ranking 2');
  dalej();
  await az(() => gra.faza === 'kategoria', 'kategoria 3');

  // ── runda 3: liczby ──
  await kategoria('Liczby');
  await pytanie({
    boty: { Olek: 'dobrze', Ala: 'zle' },
    telefon: async () => {
      await ekran(tel, 'ekran-liczba');
      const cel = String(gra.pytanieAkt.poprawna + 3);
      for (const c of cel) {
        const klawisze = await tel.$$('.klawisz');
        for (const k of klawisze) if ((await k.evaluate((x) => x.textContent)) === c) { await k.tap(); break; }
      }
      await zrzut(tel, '18-liczba');
      await tel.tap('.klawisz.wyslij');
      await ekran(tel, 'ekran-zapisane');
      await zrzut(tel, '19-liczba-zapisane');
      await az(() => gra.odpowiedzi.has(jaId), 'liczba zapisana');
      assert.equal(gra.odpowiedzi.get(jaId).odp, Number(cel));
    },
    zrzutOdkrycie: '20-odkrycie-liczba-blisko',
  });
  await pytanie({ boty: dobrzeOba });
  await pytanie({ boty: dobrzeOba });
  await pytanie({ boty: dobrzeOba });
  await az(() => gra.faza === 'ranking', 'ranking 3');
  dalej();

  // ── zakład i finał ──
  await az(() => gra.faza === 'zaklad', 'zaklad');
  await ekran(tel, 'ekran-zaklad');
  const szybkie = await tel.$$('.szybki');
  await szybkie[2].tap(); // 50%
  await zrzut(tel, '21-zaklad');
  await tel.tap('.ekran-zaklad .wielki');
  await az(() => gra.zaklady.has(jaId), 'zakład zapisany');
  await tel.waitForFunction(() => /Postawione/.test(document.querySelector('.ekran-zaklad .wielki').textContent));
  await zrzut(tel, '22-zaklad-postawiony');
  const max = gra.gracze.find((x) => x.id === jaId).punkty;
  assert.equal(gra.zaklady.get(jaId), Math.floor(max * 0.5), 'zakład 50%');
  for (const b of boty) b.wyslij({ t: 'zaklad', kwota: 100 });
  dalej();
  await az(() => gra.faza === 'pytanie' && gra.pytanieAkt.final, 'pytanie finałowe');
  await pytanie({
    zrzutPytanie: '23-pytanie-final',
    boty: { Ala: 'zle', Olek: 'dobrze' },
    telefon: async () => {
      await ekran(tel, 'ekran-odpowiedz');
      assert.equal(await tel.$('.jokery:not([hidden])'), null, 'brak jokerów w finale');
      await zrzut(tel, '24-odpowiedz-final');
      await tel.tap('.kafel.odp-' + poprawna());
      await ekran(tel, 'ekran-zapisane');
    },
    zrzutOdkrycie: '25-odkrycie-final',
  });
  await az(() => gra.faza === 'koniec', 'koniec');
  await ekran(tel, 'ekran-koniec');
  await zrzut(tel, '26-koniec');

  // ── utrata połączenia → wskaźnik „łączę…” ──
  srv.close();
  for (const c of [tv, ...boty]) c.ws.terminate();
  await tel.waitForSelector('#lacze:not([hidden])', { timeout: 8000 });
  await zrzut(tel, '27-laczenie');

  await przegladarka.close();
  console.log('Zrzuty (' + zrzuty.length + '):\n  ' + zrzuty.join('\n  '));
  if (przepelnienia.length) console.log('PRZEPEŁNIENIA:\n  ' + przepelnienia.join('\n  '));
  const bledy = bledyKonsoli.filter((t) => !/WebSocket connection to .* failed|ERR_CONNECTION_REFUSED/.test(t));
  if (bledy.length) { console.log('BŁĘDY KONSOLI:\n  ' + bledy.join('\n  ')); process.exitCode = 1; }
  for (const b of boty) if (b.bledy.length) console.log('Błędy botów', b.imie, b.bledy);
  console.log(process.exitCode ? 'NIE OK' : 'OK: przeładowanie, podwójne tapnięcie, brak błędów konsoli, cała gra');
  process.exit(process.exitCode || 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
