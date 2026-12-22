'use strict';
// (013) Logi gry: rozbicie punktów (sumuje się do `punkty`, punktacja bez zmian), dziennik JSONL, sekrety poza logiem,
// odporność na błąd zapisu, narzędzie `npm run logi`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const K = require('../shared/konfig');
const { Gra } = require('../shared/silnik');
const { Dziennik, skrocIp, dzien } = require('../serwer/logi');
const { raport, wczytaj, opisRozbicia } = require('../scripts/logi');
const { uruchom, opcjeLogow } = require('../server');
const { nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor, ziarno, PRZYKLAD } = require('./pomoc');

const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), 'bystrzak-logi-' + n + '-'));

function zestawWybor() {
  const p = [];
  for (const k of ['A', 'B', 'C', 'D']) for (let i = 0; i < 5; i++) p.push(wybor(k, i, i % 4, 4, (i % 3) + 1));
  return zestawZ(p);
}

// Cała gra z losowymi decyzjami: rzuty (też Ślimak), jokery, odpowiedzi w losowych chwilach, zakłady.
function losowaGra(seed, zdarzenia) {
  const { gra, zegar } = nowaGra({ seed, naZdarzenie: (typ, d) => zdarzenia.push(Object.assign({ typ }, d)) });
  const los = ziarno(seed * 7 + 3);
  const ids = ['Ala', 'Bartek', 'Celina', 'Darek'].map((imie) => gra.dolacz({ imie }).id);
  const rodzaje = ['slimak', 'mgla', 'karuzela', 'lustro'];
  gra._losujPulapke = () => rodzaje[Math.floor(los() * rodzaje.length)];
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 2000 && gra.faza !== 'koniec'; i++) {
    if (gra.faza === 'przeszkadzajki') {
      ids.forEach((id, j) => { if (los() < 0.7) gra.akcja(id, { t: 'rzut', cel: ids[(j + 1) % ids.length] }); });
      dalejCzas(gra, zegar);
    } else if (gra.faza === 'pytanie') {
      for (const id of ids) if (los() < 0.1) gra.akcja(id, { t: 'joker', rodzaj: 'podwojna' });
      dalejCzas(gra, zegar);
    } else if (gra.faza === 'zaklad') {
      for (const id of ids) gra.akcja(id, { t: 'zaklad', kwota: Math.floor(los() * 3000) });
      dalejCzas(gra, zegar);
    } else if (gra.faza === 'odpowiedz') {
      const q = gra.pytanieAkt;
      for (const id of ids) {
        if (los() < 0.5) gra.akcja(id, { t: 'pokazano', nr: gra.nrWGrze });
        zegar.t += Math.floor(los() * gra.czasOdpowiedzi / 3);
        if (los() < 0.1) continue; // brak odpowiedzi
        const dobra = los() < 0.6;
        const msg = q.typ === 'liczba'
          ? { t: 'odpowiedz', liczba: dobra ? q.poprawna : Math.round(q.poprawna * (0.85 + los() * 0.3)) }
          : { t: 'odpowiedz', nr: dobra ? q.poprawna : (q.poprawna + 1) % q.odpowiedzi.length };
        if (los() < 0.5) msg.czasMs = Math.max(0, zegar.t - gra._startGracza(id) - Math.floor(los() * 2000));
        gra.akcja(id, msg);
      }
      if (gra.faza === 'odpowiedz') dalejCzas(gra, zegar);
    } else if (!dalejCzas(gra, zegar)) break;
  }
  assert.equal(gra.faza, 'koniec', 'gra doszła do końca (ziarno ' + seed + ')');
  return gra;
}

test('rozbicie sumuje się do punktów w każdym pytaniu (losowe gry: szybkość, seria, mnożnik, podwójna, Ślimak, liczby, finał)', () => {
  const widziane = new Set();
  for (let seed = 1; seed <= 25; seed++) {
    const zd = [];
    const gra = losowaGra(seed, zd);
    const wyniki = zd.filter((z) => z.typ === 'wyniki');
    assert.equal(wyniki.length, gra.nrWGrze, 'zdarzenie wyniki po każdym pytaniu');
    const suma = new Map();
    for (const w of wyniki) {
      for (const x of w.wyniki) {
        assert.equal(Gra.sumaRozbicia(x.rozbicie), x.punkty, `ziarno ${seed}, pytanie ${w.nr}: ${JSON.stringify(x)}`);
        suma.set(x.id, (suma.get(x.id) || 0) + x.punkty);
        for (const k of Object.keys(x.rozbicie)) widziane.add(k);
        if (x.slimakPodbil) widziane.add('slimakPodbil');
        if (w.final) assert.deepEqual(Object.keys(x.rozbicie), ['stawka']);
      }
    }
    for (const g of gra.gracze) assert.equal(suma.get(g.id), g.punkty, 'suma punktów z logu = punkty gracza');
  }
  for (const k of ['baza', 'szybkosc', 'seria', 'mnoznik', 'podwojna', 'miejsce', 'dokladnie', 'stawka', 'slimakPodbil']) {
    assert.ok(widziane.has(k), 'w losowych grach wystąpiło: ' + k);
  }
});

test('rozbicie: seria + runda 3 + podwójna — dokładne składniki; migawka niesie kopię rozbicia', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const a = gra.dolacz({ imie: 'Ala' }).id;
  gra.akcja('tv', { t: 'start' });
  let w;
  for (let i = 0; i < 9; i++) {
    idzDoFazy(gra, zegar, 'pytanie');
    if (i === 8) assert.equal(gra.akcja(a, { t: 'joker', rodzaj: 'podwojna' }).zmiana, true);
    idzDoFazy(gra, zegar, 'odpowiedz');
    gra.akcja(a, { t: 'odpowiedz', nr: gra.pytanieAkt.poprawna });
    w = gra.odkrycieStan.wyniki[0];
    if (i === 0) assert.deepEqual(w.rozbicie, { baza: 500, szybkosc: 500 });
    if (i === 1) assert.deepEqual(w.rozbicie, { baza: 500, szybkosc: 500, seria: 100 });
  }
  assert.equal(gra.rundaNr, 3);
  assert.deepEqual(w.rozbicie, { baza: 500, szybkosc: 500, seria: 300, mnoznik: 2, podwojna: 2 });
  assert.equal(w.punkty, 5200);
  const m = gra.migawka('tv').odkrycie.wyniki[0];
  assert.deepEqual(m.rozbicie, w.rozbicie);
  m.rozbicie.baza = 0;
  assert.equal(w.rozbicie.baza, 500, 'migawka ma kopię');
  assert.equal(opisRozbicia(w.rozbicie), '(500 baza + 500 szybkość + 300 seria) × 2 runda × 2 podwójna');
});

test('rozbicie: Ślimak podbija czas i zabiera szybkość; zdarzenie odpowiedz mówi o tym', () => {
  const zd = [];
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor(), naZdarzenie: (typ, d) => zd.push(Object.assign({ typ }, d)) });
  const [a, b] = ['Ala', 'Bartek'].map((imie) => gra.dolacz({ imie }).id);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra._losujPulapke = () => 'slimak';
  gra.akcja(a, { t: 'rzut', cel: b });
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja(b, { t: 'pokazano', nr: gra.nrWGrze });
  gra.akcja(a, { t: 'odpowiedz', nr: gra.pytanieAkt.poprawna, czasMs: 0 });
  gra.akcja(b, { t: 'odpowiedz', nr: gra.pytanieAkt.poprawna, czasMs: 0 });
  const od = zd.filter((z) => z.typ === 'odpowiedz' && z.przyjeta);
  const ob = od.find((z) => z.id === b);
  assert.equal(ob.slimak, true);
  assert.equal(ob.slimakPodbil, true);
  assert.equal(ob.czasMs, K.CZASY.slimak);
  assert.equal(ob.pokazano, true);
  assert.equal(od.find((z) => z.id === a).slimak, false);
  const wy = zd.find((z) => z.typ === 'wyniki');
  const wb = wy.wyniki.find((x) => x.id === b);
  assert.equal(wb.rozbicie.szybkosc, Math.round(500 * (gra.czasOdpowiedzi - K.CZASY.slimak) / gra.czasOdpowiedzi));
  assert.equal(Gra.sumaRozbicia(wb.rozbicie), wb.punkty);
  assert.deepEqual(wy.pulapki.map((r) => [r.od, r.cel, r.rodzaj]), [[a, b, 'slimak']]);
  // odrzucona odpowiedź ma powód
  gra.akcja(a, { t: 'odpowiedz', nr: 0 });
  assert.equal(zd[zd.length - 1].powod, 'faza odkrycie');
});

test('rozbicie: liczba — miejsce, dokładnie, mnożnik; poza tolerancją i bez odpowiedzi puste', () => {
  const p = [];
  for (const k of ['A', 'B', 'C']) for (let i = 0; i < 5; i++) p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, pytanie: `Ile ${k} ${i}?`, poprawna: 100 });
  p.push(wybor('F', 0, 0, 4, 3));
  const { gra, zegar } = nowaGra({ zestaw: zestawZ(p) });
  const g = ['A1', 'B1', 'C1', 'D1'].map((imie) => gra.dolacz({ imie }).id);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'pytanie');
  gra.akcja(g[1], { t: 'joker', rodzaj: 'podwojna' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja(g[0], { t: 'odpowiedz', liczba: 100 });
  gra.akcja(g[1], { t: 'odpowiedz', liczba: 95 });
  gra.akcja(g[2], { t: 'odpowiedz', liczba: 300 });
  dalejCzas(gra, zegar);
  const r = Object.fromEntries(gra.odkrycieStan.wyniki.map((w) => [w.id, w.rozbicie]));
  assert.deepEqual(r[g[0]], { miejsce: 1000, dokladnie: 500 });
  assert.deepEqual(r[g[1]], { miejsce: 600, podwojna: 2 });
  assert.deepEqual(r[g[2]], {});
  assert.deepEqual(r[g[3]], {});
  for (const w of gra.odkrycieStan.wyniki) assert.equal(Gra.sumaRozbicia(w.rozbicie), w.punkty);
});

test('dziennik: JSONL z ts i kodem pokoju, bez klucza i tokenu, IP skrócone; LOGI=0 wyłącza', async () => {
  const kat = tmp('jsonl');
  const d = new Dziennik({ katalog: kat });
  const log = d.dlaPokoju('ABCD');
  log('test', { a: 1, klucz: 'SEKRET-KLUCZ', dane: { token: 'SEKRET-TOKEN', imie: 'Ola' } });
  d.zapisz({ typ: 'bez_pokoju', x: [1, 2] });
  const cykl = {}; cykl.ja = cykl;
  d.zapisz({ typ: 'cykl', cykl }); // nie rzuca
  await d.zamknij();
  const plik = path.join(kat, dzien(Date.now()) + '.jsonl');
  const tekst = fs.readFileSync(plik, 'utf8');
  assert.ok(!tekst.includes('SEKRET'), 'sekrety wycięte');
  const linie = tekst.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(linie.length, 3);
  assert.equal(linie[0].pokoj, 'ABCD');
  assert.equal(linie[0].typ, 'test');
  assert.equal(linie[0].dane.imie, 'Ola');
  assert.match(linie[0].ts, /^\d{4}-\d\d-\d\dT/);
  assert.equal(linie[2].typ, 'blad_logu');
  assert.equal(skrocIp('192.168.1.77'), '192.168.1.x');
  assert.equal(skrocIp('2001:db8:1:2::/64'), '2001:db8:1:2::/64');
  assert.equal(opcjeLogow({ LOGI: '0' }), false);
  assert.equal(opcjeLogow({ LOGI_DIR: '/x/y' }).katalog, '/x/y');
  assert.equal(opcjeLogow({}).dni, 14);
});

test('dziennik: błąd zapisu nie przerywa gry — jedno ostrzeżenie; limit rozmiaru; sprzątanie starych plików', async () => {
  const kat = tmp('blad');
  const zly = path.join(kat, 'to-jest-plik');
  fs.writeFileSync(zly, 'x');
  const ostrz = [];
  const d = new Dziennik({ katalog: zly, ostrzez: (t) => ostrz.push(t) });
  const { gra, zegar } = nowaGra({ naZdarzenie: d.dlaPokoju('ZZZZ') });
  gra.dolacz({ imie: 'Ala' });
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 30; i++) { dalejCzas(gra, zegar); await new Promise((r) => setImmediate(r)); }
  await d.zamknij();
  assert.ok(gra.nrWGrze >= 1, 'gra idzie dalej');
  assert.equal(ostrz.length, 1, 'jedno ostrzeżenie: ' + ostrz.join(' | '));

  // rzucający obserwator też nie psuje gry
  const g2 = nowaGra({ naZdarzenie: () => { throw new Error('bum'); } });
  g2.gra.dolacz({ imie: 'Ala' });
  assert.equal(g2.gra.akcja('tv', { t: 'start' }).zmiana, true);

  const kat2 = tmp('rozmiar');
  const ostrz2 = [];
  const d2 = new Dziennik({ katalog: kat2, maxBajtow: 300, ostrzez: (t) => ostrz2.push(t) });
  for (let i = 0; i < 20; i++) { d2.zapisz({ typ: 'x', i, pad: 'y'.repeat(40) }); await d2.oproznij(); }
  await d2.zamknij();
  const rozmiar = fs.statSync(path.join(kat2, dzien(Date.now()) + '.jsonl')).size;
  assert.ok(rozmiar <= 300, 'plik nie rośnie ponad limit: ' + rozmiar);
  assert.equal(ostrz2.length, 1);

  const kat3 = tmp('stare');
  const stary = path.join(kat3, '2000-01-01.jsonl');
  const swiezy = path.join(kat3, dzien(Date.now()) + '.jsonl');
  const obcy = path.join(kat3, 'notatki.txt');
  for (const f of [stary, swiezy, obcy]) fs.writeFileSync(f, '{}\n');
  const d3 = new Dziennik({ katalog: kat3, dni: 14 });
  await new Promise((r) => setTimeout(r, 100));
  await d3.zamknij();
  assert.equal(fs.existsSync(stary), false, 'stary plik usunięty');
  assert.ok(fs.existsSync(swiezy) && fs.existsSync(obcy));
});

function klient(port, kod) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?pokoj=${kod}`);
    const k = { ws, wiad: [] };
    ws.on('message', (d) => k.wiad.push(JSON.parse(String(d))));
    k.wyslij = (o) => ws.send(JSON.stringify(o));
    k.czekaj = (f, ms = 5000) => new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const m = k.wiad.find(f);
        if (m) { clearInterval(iv); res(m); } else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error('czas')); }
      }, 10);
    });
    ws.once('open', () => resolve(k));
    ws.once('error', reject);
  });
}

test('spam od klienta nie zapycha logu: teksty przycięte, najwyżej 20 odrzuconych na gniazdo na 60 s, potem jedno „tłumię”; zdarzeń silnika nie tłumimy', { timeout: 30000 }, async () => {
  const kat = tmp('spam');
  const zegar = { przes: 0 };
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true, logi: { katalog: kat }, teraz: () => Date.now() + zegar.przes });
  try {
    const tel = await klient(srv.port, srv.kod);
    tel.wyslij({ t: 'dolacz', imie: 'Ola', awatar: K.AWATARY[0] });
    const { id } = await tel.czekaj((m) => m.t === 'witaj');
    const dlugi = 'x'.repeat(3500); // dwa takie pola mieszczą się w maxPayload 8 KB
    for (let i = 0; i < 60; i++) tel.wyslij({ t: 'joker', rodzaj: dlugi, smiec: { a: dlugi } }); // lobby: odmowa z `blad`
    for (let i = 0; i < 60; i++) tel.wyslij({ t: 'pokazano', nr: 99 }); // odrzucone w silniku, bez `blad`
    const bezRoli = await klient(srv.port, srv.kod);
    for (let i = 0; i < 60; i++) bezRoli.wyslij({ t: 'odpowiedz', nr: 1, x: dlugi });
    for (let i = 0; i < 60; i++) bezRoli.ws.send('to nie json');
    await tel.czekaj((m) => m.t === 'blad' && false, 300).catch(() => {}); // chwila na obsłużenie spamu
    zegar.przes = 61000; // nowe okno: odrzucona wiadomość znów trafia do logu
    tel.wyslij({ t: 'joker', rodzaj: 'po-oknie' });
    tel.wyslij({ t: 'start' }); // dobra wiadomość po spamie dalej się loguje
    await tel.czekaj((m) => m.t === 'stan' && m.stan.faza !== 'lobby');
    tel.ws.close(); bezRoli.ws.close();
    await srv.close();
    const zd = wczytaj(fs.readdirSync(kat).map((f) => path.join(kat, f)));
    const wiadTel = zd.filter((z) => z.typ === 'wiadomosc' && z.kto === id);
    const odrzTel = wiadTel.filter((z) => !z.zmiana);
    assert.equal(odrzTel.length, 21, '20 w pierwszym oknie + 1 w następnym');
    assert.ok(odrzTel.some((z) => z.dane.rodzaj === 'po-oknie'), 'po 60 s znów logujemy');
    assert.ok(wiadTel.some((z) => z.t === 'start' && z.zmiana), 'dobra wiadomość po spamie jest w logu');
    assert.equal(zd.filter((z) => z.typ === 'pokazano' && z.id === id && z.przyjete === false).length, 60, 'odmowy z silnika nigdy nie są tłumione');
    const bez = zd.filter((z) => (z.typ === 'wiadomosc' && z.kto === null) || z.typ === 'zla_wiadomosc');
    assert.equal(bez.length, 20, 'gniazdo bez roli ograniczone');
    assert.equal(zd.filter((z) => z.typ === 'tlumie_wiadomosci').length, 2, 'jedno „tłumię” na gniazdo w oknie');
    for (const z of zd) assert.ok(JSON.stringify(z).length < 2000, 'linia przycięta: ' + JSON.stringify(z).slice(0, 80));
    // narzędzie czyta strumieniowo i filtruje po kodzie
    const { przegladaj } = require('../scripts/logi');
    const zPokoju = [];
    const zle = await przegladaj(fs.readdirSync(kat).map((f) => path.join(kat, f)), srv.kod.toLowerCase(), (z) => zPokoju.push(z));
    assert.equal(zle, 0);
    assert.equal(zPokoju.length, zd.filter((z) => z.pokoj === srv.kod).length);
  } finally {
    await srv.close();
  }
});

test('serwer z logiem: start, pokój, gracze, wiadomości, pełna gra → narzędzie pokazuje wszystkie pytania; bez klucza i tokenów', { timeout: 60000 }, async () => {
  const kat = tmp('serwer');
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true, logi: { katalog: kat } });
  const tokeny = [];
  try {
    const tv = await klient(srv.port, srv.kod);
    tv.wyslij({ t: 'tv', klucz: srv.klucz });
    await tv.czekaj((m) => m.t === 'ekran');
    const tel = [];
    for (const imie of ['Ola', 'Kuba']) {
      const k = await klient(srv.port, srv.kod);
      k.wyslij({ t: 'dolacz', imie, awatar: K.AWATARY[0] });
      const w = await k.czekaj((m) => m.t === 'witaj');
      tokeny.push(w.token);
      tel.push(k);
    }
    // powrót z tokenem
    tel[1].wyslij({ t: 'dolacz', token: tokeny[1] });
    tv.wyslij({ t: 'start' });
    const gra = srv.gra;
    // Gra toczy się w pętli serwera (SZYBKO); odpowiadamy z telefonów, gdy jest pytanie.
    let ostatnie = 0;
    let krok = '';
    const t0 = Date.now();
    while (gra.faza !== 'koniec' && Date.now() - t0 < 50000) {
      // Fazy bez decyzji graczy pomija TV (`dalej`), żeby test trwał kilka sekund.
      const teraz = `${gra.faza}/${gra.rundaNr}/${gra.pytanieNr}/${gra.nrWGrze}`;
      if (teraz !== krok && ['zaczynamy', 'kategoria', 'przeszkadzajki', 'ataki', 'pytanie', 'odkrycie', 'ranking'].includes(gra.faza)) {
        krok = teraz;
        tv.wyslij({ t: 'dalej' });
      }
      if (gra.faza === 'odpowiedz' && gra.nrWGrze !== ostatnie) {
        ostatnie = gra.nrWGrze;
        const q = gra.pytanieAkt;
        tel.forEach((k, i) => {
          k.wyslij({ t: 'pokazano', nr: gra.nrWGrze });
          k.wyslij(q.typ === 'liczba' ? { t: 'odpowiedz', liczba: q.poprawna + i } : { t: 'odpowiedz', nr: i === 0 ? q.poprawna : (q.poprawna + 1) % q.odpowiedzi.length, czasMs: 50 });
        });
      }
      if (gra.faza === 'zaklad') tel.forEach((k) => k.wyslij({ t: 'zaklad', kwota: 100 }));
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(gra.faza, 'koniec');
    const pytan = gra.nrWGrze;
    for (const k of [tv, ...tel]) k.ws.close();
    await srv.close();
    const pliki = fs.readdirSync(kat).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(kat, f));
    const tekst = pliki.map((f) => fs.readFileSync(f, 'utf8')).join('');
    assert.ok(!tekst.includes(srv.klucz), 'klucz TV nie trafia do logu');
    for (const t of tokeny) assert.ok(!tekst.includes(t), 'token gracza nie trafia do logu');
    const zd = wczytaj(pliki);
    const typy = new Set(zd.map((z) => z.typ));
    for (const t of ['start_serwera', 'pokoj_utworzony', 'polaczenie', 'ekran', 'gracz_dolaczyl', 'gracz_wrocil', 'wiadomosc', 'faza', 'pytanie',
      'pokazano', 'odpowiedz', 'wyniki', 'zaklad', 'koniec_gry', 'pokoj_zamkniety', 'stop_serwera']) assert.ok(typy.has(t), 'w logu jest ' + t);
    assert.ok(zd.filter((z) => z.typ === 'polaczenie').every((z) => z.ip === '127.0.0.x'), 'IP skrócone');
    assert.equal(zd.filter((z) => z.typ === 'wyniki' && z.pokoj === srv.kod).length, pytan);
    const r = raport(zd, srv.kod);
    for (let n = 1; n <= pytan; n++) assert.ok(r.includes(`\n#${n} · `), 'raport ma pytanie #' + n + '\n' + r);
    assert.match(r, /FINAŁ/);
    assert.match(r, /Ranking końcowy: 1\. Ola/);
  } finally {
    await srv.close();
  }
});
