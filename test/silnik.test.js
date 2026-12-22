'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const K = require('../shared/konfig');
const LT = require('../shared/lektor-teksty');
const { Gra } = require('../shared/silnik');
const KK = require('../shared/konkurencje');
const { nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor, przyklad, ziarno, PRZYKLAD } = require('./pomoc');

function trzechGraczy(gra) {
  const a = gra.dolacz({ imie: 'Ala', awatar: K.AWATARY[0] });
  const b = gra.dolacz({ imie: 'Bartek', awatar: K.AWATARY[1] });
  const c = gra.dolacz({ imie: 'Celina', awatar: K.AWATARY[2] });
  return [a, b, c];
}
const pkt = (gra, id) => gra.gracze.find((g) => g.id === id).punkty;
const poprawna = (gra) => gra.pytanieAkt.poprawna;
const zla = (gra) => (gra.pytanieAkt.poprawna + 1) % gra.pytanieAkt.odpowiedzi.length;
// Dowolna poprawna składniowo odpowiedź / trafna odpowiedź na bieżące pytanie.
const jakas = (gra, nr = 0) => (gra.pytanieAkt.typ === 'liczba' ? { t: 'odpowiedz', liczba: 1 } : { t: 'odpowiedz', nr });
const trafna = (gra) => (gra.pytanieAkt.typ === 'liczba'
  ? { t: 'odpowiedz', liczba: gra.pytanieAkt.poprawna } : { t: 'odpowiedz', nr: gra.pytanieAkt.poprawna });

// Zestaw tylko z pytaniami wybor (4 odpowiedzi), żeby kontrolować punktację.
function zestawWybor(kat = ['A', 'B', 'C', 'D'], naKat = 5) {
  const p = [];
  for (const k of kat) for (let i = 0; i < naKat; i++) p.push(wybor(k, i, i % 4, 4, (i % 3) + 1));
  return zestawZ(p);
}

test('pełna gra: 3 rundy × 4 pytania + zakład + finał, fazy w kolejności z protokołu', () => {
  const { gra, zegar } = nowaGra();
  trzechGraczy(gra);
  assert.equal(gra.faza, 'lobby');
  assert.equal(gra.akcja('tv', { t: 'start' }).zmiana, true);
  const fazy = [gra.faza];
  for (let i = 0; i < 500 && gra.faza !== 'koniec'; i++) {
    if (gra.faza === 'odpowiedz') for (const g of gra.gracze) gra.akcja(g.id, jakas(gra));
    else dalejCzas(gra, zegar);
    if (fazy[fazy.length - 1] !== gra.faza) fazy.push(gra.faza);
  }
  const runda = ['kategoria', ...Array(4).fill(['przeszkadzajki', 'pytanie', 'odpowiedz', 'odkrycie']).flat(), 'ranking'];
  const oczekiwane = ['zaczynamy', ...runda, ...runda, ...runda, 'zaklad', 'pytanie', 'odpowiedz', 'odkrycie', 'koniec'];
  assert.deepEqual(fazy, oczekiwane);
  assert.equal(gra.koniecFazy, null);
});

test('wybor: punkty za szybkość, zła odpowiedź = 0 i reset serii', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const [a, b, c] = trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  const t0 = zegar.t;
  const czas = gra.czasOdpowiedzi;
  gra.akcja(a.id, { t: 'odpowiedz', nr: poprawna(gra) }); // natychmiast → 1000
  zegar.t = t0 + czas / 2;
  gra.akcja(b.id, { t: 'odpowiedz', nr: poprawna(gra) }); // połowa czasu → 750
  gra.akcja(c.id, { t: 'odpowiedz', nr: zla(gra) });
  assert.equal(gra.faza, 'odkrycie');
  assert.equal(pkt(gra, a.id), 1000);
  assert.equal(pkt(gra, b.id), 750);
  assert.equal(pkt(gra, c.id), 0);
  const gc = gra.gracze.find((g) => g.id === c.id);
  assert.equal(gc.seria, 0);
  assert.equal(gc.zmiana, 0);
  assert.equal(gra.gracze.find((g) => g.id === a.id).zmiana, 1000);
  const o = gra.migawka('tv').odkrycie;
  assert.equal(o.rozklad.reduce((s, x) => s + x, 0), 3);
  assert.equal(o.rozklad[poprawna(gra)], 2);
  assert.equal(o.wyniki.find((w) => w.id === b.id).czasMs, czas / 2);
});

test('seria, mnożnik rundy 3 i joker „podwójna” (mnożą się)', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const a = gra.dolacz({ imie: 'Ala' });
  gra.akcja('tv', { t: 'start' });
  const zmiany = [];
  for (let i = 0; i < 12; i++) {
    idzDoFazy(gra, zegar, 'odpowiedz');
    if (i === 5) assert.equal(gra.akcja(a.id, { t: 'joker', rodzaj: 'podwojna' }).zmiana, true);
    gra.akcja(a.id, { t: 'odpowiedz', nr: poprawna(gra) }); // natychmiast → 1000 bazowo
    assert.equal(gra.faza, 'odkrycie');
    zmiany.push(gra.gracze[0].zmiana);
  }
  // seria: 1000, 1100, 1200, 1300, 1300…; pytanie 6 (i=5) ×2; runda 3 (i ≥ 8) ×2
  assert.deepEqual(zmiany, [1000, 1100, 1200, 1300, 1300, 2600, 1300, 1300, 2600, 2600, 2600, 2600]);
  idzDoFazy(gra, zegar, 'zaklad');
  assert.equal(gra.gracze[0].jokery.podwojna, false);
});

test('joker „podwójna” w fazie pytanie; mnożnik ×2 × runda 3 = ×4', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const a = gra.dolacz({ imie: 'Ala' });
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 8; i++) { idzDoFazy(gra, zegar, 'odpowiedz'); dalejCzas(gra, zegar); }
  idzDoFazy(gra, zegar, 'pytanie');
  assert.equal(gra.migawka('tv').runda.mnoznik, 2);
  assert.equal(gra.akcja(a.id, { t: 'joker', rodzaj: 'podwojna' }).zmiana, true);
  assert.equal(gra.migawka(a.id).ja.podwojnaTeraz, true);
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja(a.id, { t: 'odpowiedz', nr: poprawna(gra) });
  assert.equal(gra.gracze[0].zmiana, 4000);
});

test('joker „połowa” ukrywa 2 błędne odpowiedzi tylko temu graczowi; jokery nie działają w finale', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const a = gra.dolacz({ imie: 'Ala' });
  const b = gra.dolacz({ imie: 'Bob' });
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'pytanie');
  assert.equal(gra.akcja(a.id, { t: 'joker', rodzaj: 'polowa' }).zmiana, false, 'w fazie pytanie nie wolno');
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.akcja(a.id, { t: 'joker', rodzaj: 'polowa' }).zmiana, true);
  const ja = gra.migawka(a.id).ja;
  assert.equal(ja.ukryte.length, 2);
  assert.ok(!ja.ukryte.includes(poprawna(gra)));
  assert.deepEqual(gra.migawka(b.id).ja.ukryte, []);
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', nr: ja.ukryte[0] }).zmiana, false, 'ukrytej nie można wybrać');
  assert.equal(gra.akcja(a.id, { t: 'joker', rodzaj: 'polowa' }).zmiana, false, 'drugi raz nie');
  const c = gra.dolacz({ imie: 'Cyryl' });
  for (let i = 0; i < 200 && !(gra.faza === 'odpowiedz' && gra.pytanieAkt.final); i++) dalejCzas(gra, zegar);
  assert.equal(gra.pytanieAkt.final, true);
  assert.equal(gra.akcja(c.id, { t: 'joker', rodzaj: 'podwojna' }).zmiana, false);
  assert.equal(gra.akcja(c.id, { t: 'joker', rodzaj: 'polowa' }).zmiana, false);
});

test('liczba: miejsca 1000/600/300, trafienie +500, remis = to samo miejsce', () => {
  const p = [];
  for (const k of ['A', 'B', 'C']) {
    for (let i = 0; i < 5; i++) p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, pytanie: `Ile ${k} ${i}?`, poprawna: 100 });
  }
  p.push(wybor('F', 0, 0, 4, 3));
  const { gra, zegar } = nowaGra({ zestaw: zestawZ(p) });
  const g = ['A1', 'B1', 'C1', 'D1', 'E1'].map((imie) => gra.dolacz({ imie }));
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.pytanieAkt.typ, 'liczba');
  assert.equal(gra.migawka('tv').pytanie.odpowiedzi, null);
  gra.akcja(g[0].id, { t: 'odpowiedz', liczba: 100 }); // dokładnie: 1. miejsce 1000 + 500
  gra.akcja(g[1].id, { t: 'odpowiedz', liczba: 90 });  // 2. miejsce (remis) 600
  gra.akcja(g[2].id, { t: 'odpowiedz', liczba: '110' }); // 2. miejsce (remis) 600; tekst też przyjmujemy
  gra.akcja(g[3].id, { t: 'odpowiedz', liczba: 50 });  // 4. miejsce → 0
  dalejCzas(gra, zegar); // g[4] nie odpowiada
  assert.equal(gra.faza, 'odkrycie');
  const z = Object.fromEntries(gra.gracze.map((x) => [x.id, x.zmiana]));
  assert.deepEqual(g.map((x) => z[x.id]), [1500, 600, 600, 0, 0]);
  const o = gra.migawka('tv').odkrycie;
  assert.equal(o.poprawna, 100);
  assert.equal(o.rozklad, null);
  assert.equal(o.wyniki.find((w) => w.id === g[0].id).poprawnie, true);
  assert.equal(o.wyniki.find((w) => w.id === g[1].id).poprawnie, false);
  assert.equal(o.wyniki.find((w) => w.id === g[4].id).odp, null);
  assert.equal(gra.gracze.find((x) => x.id === g[0].id).seria, 1);
  assert.equal(gra.gracze.find((x) => x.id === g[1].id).seria, 0);
});

test('zakład: limit do posiadanych punktów, poprawnie +, źle −, brak zakładu = 0', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const [a, b, c] = trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 12; i++) {
    idzDoFazy(gra, zegar, 'odpowiedz');
    gra.akcja(a.id, { t: 'odpowiedz', nr: poprawna(gra) });
    gra.akcja(b.id, { t: 'odpowiedz', nr: poprawna(gra) });
    dalejCzas(gra, zegar);
  }
  idzDoFazy(gra, zegar, 'zaklad');
  const m = gra.migawka('tv');
  assert.deepEqual(m.kategoria.opcje.length, 1, 'kategoria finału widoczna przy zakładzie');
  assert.equal(m.kategoria.wybierajacy, null);
  assert.equal(m.pytanie, null);
  assert.equal(m.runda, null);
  const pa = pkt(gra, a.id);
  const pb = pkt(gra, b.id);
  assert.equal(gra.akcja(a.id, { t: 'zaklad', kwota: 999999 }).zmiana, true);
  assert.equal(gra.migawka(a.id).ja.zaklad, pa, 'przycięte do punktów');
  assert.equal(gra.migawka('tv').gracze.find((g) => g.id === a.id).odpowiedzial, true, 'odpowiedzial = postawił');
  gra.akcja(b.id, { t: 'zaklad', kwota: 500 });
  gra.akcja(b.id, { t: 'zaklad', kwota: 300 }); // zmiana zdania
  assert.equal(gra.akcja(c.id, { t: 'zaklad', kwota: 100 }).zmiana, true);
  assert.equal(gra.migawka(c.id).ja.zaklad, 0, 'c ma 0 punktów → stawka 0');
  assert.equal(gra.akcja(c.id, { t: 'zaklad', kwota: 'abc' }).zmiana, false);
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.pytanieAkt.final, true);
  assert.equal(gra.migawka('tv').pytanie.final, true);
  gra.akcja(a.id, { t: 'odpowiedz', nr: poprawna(gra) });
  gra.akcja(b.id, { t: 'odpowiedz', nr: zla(gra) });
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'odkrycie');
  assert.equal(pkt(gra, a.id), pa * 2);
  assert.equal(pkt(gra, b.id), pb - 300);
  assert.equal(pkt(gra, c.id), 0);
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'koniec');
});

test('odpowiedz kończy się wcześniej, gdy odpowiedzą wszyscy online (offline nie blokuje)', () => {
  const { gra, zegar } = nowaGra();
  const [a, b, c] = trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.rozlacz(c.id);
  gra.akcja(a.id, jakas(gra));
  assert.equal(gra.faza, 'odpowiedz');
  assert.equal(gra.akcja(a.id, jakas(gra)).zmiana, false, 'drugi raz nie wolno');
  gra.akcja(b.id, jakas(gra));
  assert.equal(gra.faza, 'odkrycie');
  assert.ok(LT.STALE.wszyscyOdpowiedzieli.includes(gra.lektor.kwestie[0]));
  // rozłączenie ostatniego nieodpowiadającego też kończy fazę
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja(a.id, jakas(gra));
  gra.rozlacz(b.id);
  assert.equal(gra.faza, 'odkrycie');
  // nikt online → nie kończymy od razu
  gra.rozlacz(a.id);
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.faza, 'odpowiedz');
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'odkrycie');
  assert.ok(LT.STALE.czasMinal.includes(gra.lektor.kwestie[0]));
});

test('poprawna odpowiedź nie trafia do klientów przed fazą odkrycie', () => {
  const { gra, zegar } = nowaGra();
  const [a] = trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 300 && gra.faza !== 'koniec'; i++) {
    for (const kto of ['tv', a.id]) {
      const m = gra.migawka(kto);
      const json = JSON.stringify(m);
      if (gra.faza !== 'odkrycie') {
        assert.equal(m.odkrycie, null);
        assert.ok(!json.includes('"poprawna"'), `wyciek w fazie ${gra.faza}`);
        assert.ok(!json.includes('"tekstPoprawnej"'));
        assert.ok(!json.includes('"poprawnie"'));
      } else {
        assert.notEqual(m.odkrycie, null);
      }
    }
    if (gra.faza === 'odpowiedz') gra.akcja(a.id, jakas(gra, 1));
    dalejCzas(gra, zegar);
  }
  assert.equal(gra.faza, 'koniec');
});

test('migawka ma dokładnie pola z protokołu; `ja` tylko dla telefonu', () => {
  const { gra, zegar } = nowaGra();
  const [a] = trzechGraczy(gra);
  const klucze = (o) => Object.keys(o).sort();
  const STAN = ['faza', 'teraz', 'koniecFazy', 'dlugoscFazy', 'zestaw', 'joinUrl', 'vip', 'gracze', 'runda', 'pytanieNr',
    'pytanWRundzie', 'kategoria', 'pytanie', 'odkrycie', 'lektor', 'nrWGrze', 'czasOdpowiedzi', 'przemowa', 'rzuty', 'krokAtaku', 'animacjaAtaku', 'pauza', 'pauzaMs', 'konkurencja', 'ai'].sort();
  let m = gra.migawka('tv');
  assert.deepEqual(klucze(m), STAN);
  assert.deepEqual(klucze(gra.migawka(a.id)), [...STAN, 'ja'].sort());
  assert.deepEqual(klucze(m.gracze[0]), ['id', 'imie', 'awatar', 'kolor', 'punkty', 'zmiana', 'seria', 'online', 'odpowiedzial', 'jokery', 'tarcza', 'zdecydowal'].sort());
  assert.deepEqual(klucze(m.gracze[0].jokery), ['podwojna', 'polowa']);
  assert.deepEqual(klucze(gra.migawka(a.id).ja), ['id', 'odpowiedz', 'ukryte', 'podwojnaTeraz', 'zaklad', 'wybieram', 'koniecOdpowiedzi', 'pokazano', 'piszePrzemowe', 'przeszkadzajki', 'rzut', 'tarczaTeraz', 'pelneCele', 'konkurencja', 'temat'].sort());
  assert.deepEqual(m.zestaw, { tytul: 'Wieczór z Bystrzakiem' });
  assert.equal(m.joinUrl, 'http://test/');
  assert.equal(m.vip, a.id);
  assert.equal(m.koniecFazy, null);
  assert.equal(typeof m.teraz, 'number');
  assert.deepEqual(klucze(m.lektor), ['kwestie', 'seq']);
  assert.ok(LT.STALE.powitanie.includes(m.lektor.kwestie[0]));
  assert.ok(K.KOLORY.includes(m.gracze[0].kolor));
  assert.equal(new Set(m.gracze.map((g) => g.kolor)).size, 3, 'różne kolory');
  gra.akcja('tv', { t: 'start' });
  assert.equal(gra.faza, 'zaczynamy');
  dalejCzas(gra, zegar);
  m = gra.migawka(a.id);
  assert.deepEqual(klucze(m.kategoria), ['opcje', 'wybierajacy', 'wybrana']);
  assert.deepEqual(m.runda, { nr: 1, z: 3, mnoznik: 1, graczy: false });
  assert.equal(m.dlugoscFazy, K.CZASY.kategoria);
  assert.equal(m.koniecFazy, m.teraz + K.CZASY.kategoria);
  idzDoFazy(gra, zegar, 'pytanie');
  m = gra.migawka('tv');
  // `prawdaFalsz` — dodatek zgodny wstecz
  assert.deepEqual(klucze(m.pytanie), ['typ', 'kategoria', 'tresc', 'odpowiedzi', 'jednostka', 'final', 'trudnosc', 'prawdaFalsz', 'tolerancja', 'temat'].sort());
  assert.equal(m.kategoria, null);
  assert.equal(m.pytanieNr, 1);
  assert.equal(m.pytanWRundzie, 4);
  idzDoFazy(gra, zegar, 'odkrycie');
  m = gra.migawka('tv');
  assert.deepEqual(klucze(m.odkrycie), ['poprawna', 'tekstPoprawnej', 'ciekawostka', 'rozklad', 'wyniki', 'podium'].sort()); // (015) podium
  assert.deepEqual(klucze(m.odkrycie.wyniki[0]), ['id', 'odp', 'poprawnie', 'punkty', 'czasMs', 'rozbicie'].sort()); // (013) rozbicie
  const p = m.gracze.map((g) => g.punkty);
  assert.deepEqual(p, p.slice().sort((x, y) => y - x), 'posortowani malejąco');
});

test('wybór kategorii: tylko wybierający; po wyborze faza się skraca; lektor czyta kategorię', () => {
  const { gra, zegar } = nowaGra();
  const gr = trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'kategoria');
  const k = gra.migawka('tv').kategoria;
  assert.equal(k.opcje.length, 3);
  const wyb = k.wybierajacy;
  const inny = gr.find((g) => g.id !== wyb);
  assert.equal(gra.migawka(wyb).ja.wybieram, true);
  assert.equal(gra.migawka(inny.id).ja.wybieram, false);
  assert.equal(gra.akcja(inny.id, { t: 'kategoria', nr: 0 }).zmiana, false);
  assert.equal(gra.akcja(wyb, { t: 'kategoria', nr: 7 }).zmiana, false);
  assert.equal(gra.akcja(wyb, { t: 'kategoria', nr: 2 }).zmiana, true);
  assert.equal(gra.akcja(wyb, { t: 'kategoria', nr: 1 }).zmiana, false, 'nie można zmienić');
  assert.equal(gra.migawka('tv').kategoria.wybrana, 2);
  assert.deepEqual(gra.lektor.kwestie, [LT.kwestiaKategorii(k.opcje[2])]);
  assert.ok(gra.koniecFazy - zegar.t <= K.CZASY.poWyborzeKategorii);
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'przeszkadzajki');
  idzDoFazy(gra, zegar, 'pytanie');
  assert.equal(gra.pytanieAkt.kategoria, k.opcje[2]);
  for (let i = 0; i < 4; i++) {
    idzDoFazy(gra, zegar, 'odpowiedz');
    gra.akcja(gr[0].id, trafna(gra));
    gra.akcja(gr[1].id, trafna(gra));
    dalejCzas(gra, zegar);
  }
  idzDoFazy(gra, zegar, 'kategoria');
  assert.notEqual(gra.migawka('tv').kategoria.wybierajacy, wyb, 'runda 2: wybiera ktoś inny niż w rundzie 1 (023)');
});

test('powrót z tokenem: ten sam gracz; zamknięcie starego połączenia nie robi go offline', () => {
  const { gra } = nowaGra();
  const a = gra.dolacz({ imie: 'Ala', awatar: K.AWATARY[3] });
  assert.ok(a.token && a.id);
  const ponownie = gra.dolacz({ imie: 'Ala', token: a.token });
  assert.equal(ponownie.id, a.id);
  assert.equal(ponownie.nowy, false);
  assert.equal(gra.gracze.length, 1);
  gra.rozlacz(a.id); // stare gniazdo się zamyka
  assert.equal(gra.gracze[0].online, true);
  gra.rozlacz(a.id);
  assert.equal(gra.gracze[0].online, false);
  const znow = gra.dolacz({ token: a.token });
  assert.equal(znow.id, a.id);
  assert.equal(gra.gracze[0].online, true);
  assert.equal(gra.gracze[0].awatar, K.AWATARY[3]);
  assert.ok(gra.dolacz({ token: 'zly' }).blad, 'nieznany token bez imienia → błąd');
  const d = gra.dolacz({ imie: '   Bardzo długie imię gracza   ' });
  assert.equal(gra.gracze.find((g) => g.id === d.id).imie.length, 16);
  const e = gra.dolacz({ imie: 'Ewa', awatar: 'nie-emoji' });
  assert.ok(K.AWATARY.includes(gra.gracze.find((g) => g.id === e.id).awatar));
});

test('gracz dołączający w trakcie gry zaczyna od 0 i może grać', () => {
  const { gra, zegar } = nowaGra();
  const [a] = trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja(a.id, trafna(gra));
  const nowy = gra.dolacz({ imie: 'Spóźniony' });
  assert.ok(nowy.id);
  assert.equal(gra.faza, 'odpowiedz');
  assert.equal(gra.akcja(nowy.id, jakas(gra)).zmiana, true);
  const g = gra.migawka(nowy.id).gracze.find((x) => x.id === nowy.id);
  assert.equal(g.punkty, 0);
  assert.equal(g.odpowiedzial, true);
  assert.deepEqual(g.jokery, { podwojna: true, polowa: true });
});

test('nowa_gra: te same osoby, punkty od zera, lobby', () => {
  const { gra, zegar } = nowaGra();
  const [a] = trzechGraczy(gra);
  assert.equal(gra.akcja('tv', { t: 'nowa_gra' }).zmiana, false, 'nie w lobby');
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 300 && gra.faza !== 'koniec'; i++) {
    if (gra.faza === 'odpowiedz') {
      gra.akcja(a.id, { t: 'joker', rodzaj: 'podwojna' });
      gra.akcja(a.id, trafna(gra));
    }
    dalejCzas(gra, zegar);
  }
  assert.equal(gra.faza, 'koniec');
  assert.ok(pkt(gra, a.id) > 0);
  assert.equal(gra.akcja('tv', { t: 'nowa_gra' }).zmiana, true);
  assert.equal(gra.faza, 'lobby');
  assert.equal(gra.gracze.length, 3);
  assert.ok(gra.gracze.every((g) => g.punkty === 0 && g.seria === 0 && g.zmiana === 0 && g.jokery.podwojna && g.jokery.polowa));
  assert.ok(LT.STALE.powitanie.includes(gra.lektor.kwestie[0]));
  assert.equal(gra.akcja(a.id, { t: 'start' }).zmiana, true, 'VIP startuje nową grę');
  assert.equal(gra.faza, 'zaczynamy');
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'kategoria');
  assert.equal(gra.migawka('tv').runda.nr, 1);
});

test('nowa_gra nie powtarza pytań, dopóki starcza niezadanych; potem zaczyna od nowa', () => {
  const { gra, zegar } = nowaGra();
  gra.dolacz({ imie: 'Ala' });
  const zadane = [];
  for (let n = 0; n < 5; n++) {
    gra.akcja('tv', { t: n ? 'nowa_gra' : 'start' });
    if (n) gra.akcja('tv', { t: 'start' });
    const tu = new Set();
    for (let i = 0; i < 300 && gra.faza !== 'koniec'; i++) {
      if (gra.faza === 'pytanie') tu.add(gra.pytanieAkt.nr);
      dalejCzas(gra, zegar);
    }
    assert.equal(tu.size, 13);
    zadane.push(tu);
  }
  // 57 pytań: gry 1–4 rozłączne (4 × 13 = 52), w grze 5 pula się odnawia
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    assert.ok([...zadane[i]].every((nr) => !zadane[j].has(nr)), `gra ${i + 1} i ${j + 1} się powtarzają`);
  }
});

test('runda 1: kwestia o losowym wybierającym na start; kolejne: o losowaniu wybierającego', () => {
  const { gra, zegar } = nowaGra();
  trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  assert.ok(LT.STALE.startGry.includes(gra.lektor.kwestie[0]), 'plansza „Zaczynamy!” z kwestią startu');
  idzDoFazy(gra, zegar, 'kategoria');
  assert.ok(gra.lektor.kwestie.some((k) => LT.STALE.wyborKategoriiLos.includes(k)));
  idzDoFazy(gra, zegar, 'ranking');
  idzDoFazy(gra, zegar, 'kategoria');
  assert.ok(gra.lektor.kwestie.some((k) => LT.STALE.wyborKategorii.includes(k)));
});

test('start: tylko VIP z telefonu, min. 1 gracz; dalej w lobby = start', () => {
  const { gra } = nowaGra();
  assert.equal(gra.akcja('tv', { t: 'start' }).zmiana, false, 'bez graczy nie');
  const a = gra.dolacz({ imie: 'Ala' });
  const b = gra.dolacz({ imie: 'Bob' });
  assert.equal(gra.akcja(b.id, { t: 'start' }).zmiana, false, 'nie-VIP nie startuje');
  assert.equal(gra.faza, 'lobby');
  gra.rozlacz(a.id);
  assert.equal(gra.vip, b.id, 'VIP offline w lobby → VIP przechodzi na kolejnego online');
  assert.equal(gra.akcja('tv', { t: 'dalej' }).zmiana, true);
  assert.equal(gra.faza, 'zaczynamy');
  assert.equal(gra.akcja('tv', { t: 'start' }).zmiana, false, 'drugi start nie');
});

test('dalej (TV) kończy bieżącą fazę od razu', () => {
  const { gra } = nowaGra();
  trzechGraczy(gra);
  gra.akcja('tv', { t: 'start' });
  gra.akcja('tv', { t: 'dalej' }); // zaczynamy → kategoria
  const seq = [];
  for (let i = 0; i < 8; i++) { gra.akcja('tv', { t: 'dalej' }); seq.push(gra.faza); }
  assert.deepEqual(seq, ['przeszkadzajki', 'pytanie', 'odpowiedz', 'odkrycie', 'przeszkadzajki', 'pytanie', 'odpowiedz', 'odkrycie']);
  assert.ok(LT.STALE.czasMinal.includes(gra.lektor.kwestie[0]));
});

test('złe wiadomości nie wywracają silnika', () => {
  const { gra, zegar } = nowaGra();
  const [a] = trzechGraczy(gra);
  const smieci = [null, undefined, 42, 'tekst', [], {}, { t: 5 }, { t: 'nieznane' }, { t: 'odpowiedz' },
    { t: 'odpowiedz', nr: 'x' }, { t: 'odpowiedz', nr: NaN }, { t: 'odpowiedz', nr: -1 }, { t: 'odpowiedz', nr: 1.5 },
    { t: 'odpowiedz', liczba: Infinity }, { t: 'odpowiedz', liczba: {} }, { t: 'kategoria', nr: {} },
    { t: 'joker', rodzaj: 'x' }, { t: 'joker' }, { t: 'zaklad', kwota: null }, { t: 'zaklad', kwota: -5 },
    { t: 'start' }, { t: 'nowa_gra' }, { t: '__proto__' }, { t: 'constructor' }, { t: 'toString' }];
  for (let r = 0; r < 120 && gra.faza !== 'koniec'; r++) {
    for (const kto of ['tv', a.id, 'nieistniejacy', null, undefined, 42, {}]) {
      for (const s of smieci) {
        if (kto === 'tv' && s && ['start', 'nowa_gra'].includes(s.t)) continue;
        const w = gra.akcja(kto, s);
        assert.equal(typeof w.zmiana, 'boolean');
      }
    }
    assert.doesNotThrow(() => gra.dolacz(null));
    assert.doesNotThrow(() => gra.dolacz({ imie: 123, awatar: {}, token: 5 }));
    assert.doesNotThrow(() => gra.rozlacz('nikt'));
    assert.doesNotThrow(() => gra.migawka('nikt'));
    if (gra.faza === 'lobby') gra.akcja('tv', { t: 'start' });
    dalejCzas(gra, zegar);
  }
  assert.equal(gra.faza, 'koniec');
});

test('odpowiedzi wybor (≥3) są tasowane, prawda/fałsz nie', () => {
  const pozycje = new Set();
  for (let seed = 1; seed <= 5; seed++) {
    const { gra } = nowaGra({ seed });
    gra.dolacz({ imie: 'Ala' });
    gra.akcja('tv', { t: 'start' });
    for (const q of [...gra.plan.pula, gra.plan.final]) {
      const oryg = gra.zestaw.pytania.find((x) => x.pytanie === q.pytanie);
      if (q.pf) {
        assert.deepEqual(q.odpowiedzi, ['Prawda', 'Fałsz']);
        assert.equal(q.poprawna, oryg.poprawna);
      } else if (q.typ === 'wybor') {
        pozycje.add(q.poprawna);
        assert.equal(q.odpowiedzi[q.poprawna], oryg.odpowiedzi[oryg.poprawna], 'tekst poprawnej się zgadza');
        assert.deepEqual(q.odpowiedzi.slice().sort(), oryg.odpowiedzi.slice().sort());
      }
    }
    assert.ok(gra.zestaw.pytania.filter((x) => x.typ === 'wybor' && !x.pf).every((x) => x.poprawna === 0), 'źródło niezmienione');
  }
  assert.ok(pozycje.size >= 3, 'poprawna trafia na różne pozycje');
  // wybor z 2 odpowiedziami nie jest tasowany
  const dwa = nowaGra({ zestaw: zestawZ([wybor('A', 0, 0, 2), wybor('A', 1, 0, 2), wybor('A', 2, 0, 2)]) });
  dwa.gra.dolacz({ imie: 'X' });
  dwa.gra.akcja('tv', { t: 'start' });
  assert.ok([...dwa.gra.plan.pula, dwa.gra.plan.final].every((q) => q.poprawna === 0));
});

test('mały zestaw: gra się skraca', () => {
  const p = [wybor('A', 0), wybor('A', 1), wybor('B', 0), wybor('B', 1), wybor('B', 2, 0, 4, 3), wybor('A', 2)];
  const { gra, zegar } = nowaGra({ zestaw: zestawZ(p) });
  gra.dolacz({ imie: 'Ala' });
  gra.akcja('tv', { t: 'start' });
  assert.equal(gra.plan.rundy, 1);
  assert.equal(gra.plan.final.trudnosc, 3);
  let pytan = 0;
  for (let i = 0; i < 100 && gra.faza !== 'koniec'; i++) { dalejCzas(gra, zegar); if (gra.faza === 'pytanie') pytan++; }
  assert.equal(gra.faza, 'koniec');
  assert.equal(pytan, 5, '1 runda × 4 + finał');
  const jedno = nowaGra({ zestaw: zestawZ([wybor('A', 0)]) });
  jedno.gra.dolacz({ imie: 'X' });
  jedno.gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 20 && jedno.gra.faza !== 'koniec'; i++) dalejCzas(jedno.gra, jedno.zegar);
  assert.equal(jedno.gra.faza, 'koniec');
});

test('SZYBKO skraca czasy ~10×; czas czytania pytania w granicach', () => {
  const w = nowaGra({ szybko: true });
  w.gra.dolacz({ imie: 'A' });
  w.gra.akcja('tv', { t: 'start' });
  assert.equal(w.gra.dlugoscFazy, K.CZASY.zaczynamy / 10);
  dalejCzas(w.gra, w.zegar);
  assert.equal(w.gra.dlugoscFazy, K.CZASY.kategoria / 10);
  const n = nowaGra();
  n.gra.dolacz({ imie: 'A' });
  n.gra.akcja('tv', { t: 'start' });
  idzDoFazy(n.gra, n.zegar, 'pytanie');
  assert.ok(n.gra.dlugoscFazy >= K.CZASY.czytanieMin && n.gra.dlugoscFazy <= K.CZASY.czytanieMax);
  idzDoFazy(n.gra, n.zegar, 'odkrycie');
  assert.ok(n.gra.dlugoscFazy >= K.CZASY.odkrycieMin);
});

test('lektor: każda kwestia wstawiona przez silnik należy do wszystkieKwestie(zestaw)', () => {
  const zestaw = przyklad();
  const konk = KK.wczytajKatalog(); // (018) konkurencje między rundami — ich kwestie też są w zbiorze nagrań
  const znane = new Set(LT.wszystkieKwestie(zestaw).concat(LT.kwestieKonkurencji(konk)));
  const surowy = JSON.parse(fs.readFileSync(PRZYKLAD, 'utf8'));
  assert.deepEqual(new Set(LT.wszystkieKwestie(surowy).concat(LT.kwestieKonkurencji(konk))), znane, 'surowy i znormalizowany dają ten sam zbiór');
  const powiedziane = new Set();
  for (let seed = 1; seed <= 25; seed++) {
    const los = ziarno(seed * 7919);
    const zegar = { t: 0 };
    const gra = new Gra({ zestaw: seed % 2 ? zestaw : surowy, teraz: () => zegar.t, losuj: ziarno(seed), konkurencje: konk });
    const ids = [];
    let seq = -1;
    const zapisz = () => {
      if (gra.lektor.seq === seq) return;
      seq = gra.lektor.seq;
      for (const [i, k] of gra.lektor.kwestie.entries()) {
        // (008) imiona i przemowa zwycięzcy są oznaczone naZywo — serwer syntezuje je w chwili potrzeby
        if (gra.lektor.naZywo && gra.lektor.naZywo[i]) { assert.match(k, /^(Wygryw|G\d+ mówi: )/); continue; }
        assert.ok(znane.has(k), `kwestia spoza zbioru: ${JSON.stringify(k)}`);
        powiedziane.add(k);
      }
    };
    zapisz();
    const n = 1 + Math.floor(los() * 4);
    for (let i = 0; i < n; i++) ids.push(gra.dolacz({ imie: 'G' + i }).id);
    gra.akcja('tv', { t: 'start' });
    for (let krok = 0; krok < 400 && gra.faza !== 'koniec'; krok++) {
      zapisz();
      const r = los();
      if (gra.faza === 'przeszkadzajki' && r < 0.6) { // (012) każdy rzuca w następnego, czasem ktoś podnosi Tarczę
        for (const [i, id] of ids.entries()) {
          if (los() < 0.2) gra.akcja(id, { t: 'tarcza' });
          gra.akcja(id, { t: 'rzut', cel: ids[(i + 1) % ids.length] });
        }
        dalejCzas(gra, zegar);
      } else if (gra.faza === 'kategoria' && r < 0.5) gra.akcja(gra.kategoriaStan.wybierajacy, { t: 'kategoria', nr: 0 });
      else if (gra.faza === 'odpowiedz' && r < 0.6) for (const id of ids) gra.akcja(id, jakas(gra));
      // (022) tekst — Kto to napisał? (bez wpisów nie ma kart ani typowania), na — typ autora
      else if (gra.faza === 'konkurencja_gra' && r < 0.6) for (const [i, id] of ids.entries()) gra.akcja(id, { t: 'konkurencja', k: gra.konk.nr, tap: true, zielone: true, nr: 0, kolejnosc: [0, 1, 2, 3], tekst: 'Coś ' + i, na: ids[(i + 1) % ids.length] });
      else if (gra.faza === 'zaklad') {
        for (const id of ids) gra.akcja(id, { t: 'zaklad', kwota: 100 });
        dalejCzas(gra, zegar);
      } else if (r < 0.1) gra.akcja('tv', { t: 'dalej' });
      else dalejCzas(gra, zegar);
      zapisz();
    }
    assert.equal(gra.faza, 'koniec');
    zapisz();
    if (gra.przemowaStan) gra.akcja(gra.przemowaStan.autor, { t: 'przemowa', tekst: seed % 3 ? 'Dzięki!' : '' }); // (008)
    zapisz();
    gra.akcja('tv', { t: 'nowa_gra' });
    zapisz();
  }
  for (const klucz of Object.keys(LT.STALE)) {
    assert.ok(LT.STALE[klucz].some((k) => powiedziane.has(k)), `nie użyto kwestii ${klucz}`);
  }
  for (const k of LT.wszystkieStale()) assert.ok(k.length <= 120, `za długa kwestia: ${k}`);
});


// ───────── 005: poprawki z recenzji 001 ─────────

test('joker „połowa”: dwaj gracze w tym samym pytaniu dostają TO SAMO ukryte (brak wycieku)', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { gra, zegar } = nowaGra({ zestaw: zestawWybor(), seed });
    const a = gra.dolacz({ imie: 'Ala' });
    const b = gra.dolacz({ imie: 'Bob' });
    gra.dolacz({ imie: 'Cyryl' });
    gra.akcja('tv', { t: 'start' });
    idzDoFazy(gra, zegar, 'odpowiedz');
    assert.equal(gra.akcja(a.id, { t: 'joker', rodzaj: 'polowa' }).zmiana, true);
    assert.equal(gra.akcja(b.id, { t: 'joker', rodzaj: 'polowa' }).zmiana, true);
    const ua = gra.migawka(a.id).ja.ukryte;
    assert.equal(ua.length, 2);
    assert.deepEqual(gra.migawka(b.id).ja.ukryte, ua, 'seed ' + seed);
    assert.ok(!ua.includes(poprawna(gra)));
  }
});

test('odpowiedź po czasie (teraz ≥ koniecFazy, przed tickiem) jest odrzucana', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const a = gra.dolacz({ imie: 'Ala' });
  gra.dolacz({ imie: 'Bob' });
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  zegar.t = gra.koniecFazy;
  assert.equal(gra.faza, 'odpowiedz');
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', nr: poprawna(gra) }).zmiana, false);
  gra.tick();
  assert.equal(gra.faza, 'odkrycie');
  assert.equal(pkt(gra, a.id), 0);
});

test('liczba: pusty tekst = błąd (nie 0), spacje jako separator tysięcy, przecinek dziesiętny', () => {
  assert.equal(Gra.parsujLiczbe(''), null);
  assert.equal(Gra.parsujLiczbe('   '), null);
  assert.equal(Gra.parsujLiczbe('abc'), null);
  assert.equal(Gra.parsujLiczbe('12abc'), null);
  assert.equal(Gra.parsujLiczbe(null), null);
  assert.equal(Gra.parsujLiczbe(NaN), null);
  assert.equal(Gra.parsujLiczbe('42 195'), 42195);
  assert.equal(Gra.parsujLiczbe('42\u00a0195'), 42195);
  assert.equal(Gra.parsujLiczbe('2,5'), 2.5);
  assert.equal(Gra.parsujLiczbe(' -3 '), -3);
  assert.equal(Gra.parsujLiczbe(7), 7);
  const p = [];
  for (const k of ['A', 'B', 'C']) for (let i = 0; i < 5; i++) p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, pytanie: `Ile ${k} ${i}?`, poprawna: 42195 });
  p.push(wybor('F', 0, 0, 4, 3));
  const { gra, zegar } = nowaGra({ zestaw: zestawZ(p) });
  const a = gra.dolacz({ imie: 'Ala' });
  gra.dolacz({ imie: 'Bob' });
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', liczba: '' }).zmiana, false);
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', liczba: '  ' }).zmiana, false);
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', liczba: '42 195' }).zmiana, true);
  assert.equal(gra.migawka(a.id).ja.odpowiedz, 42195);
});

test('liczba: tolerancja — lata ±5, pozostałe ±10% bez minimum, dokładna zawsze (010)', () => {
  assert.equal(Gra.rozsadnie(2004, 1995, 'rok'), false);
  assert.equal(Gra.rozsadnie(2000, 1995, 'rok'), true);
  assert.equal(Gra.rozsadnie(1990, 1995, 'rok'), true);
  assert.equal(Gra.rozsadnie(2001, 1995, 'rok'), false);
  assert.equal(Gra.rozsadnie(49, 44, 'rok p.n.e.'), true);
  assert.equal(Gra.rozsadnie(50, 44, 'rok p.n.e.'), false);
  assert.equal(Gra.rozsadnie(4, 3, 'rozbiory'), false);
  assert.equal(Gra.rozsadnie(400, 384, 'tys. km'), true);
  assert.equal(Gra.rozsadnie(11, 10, 'lat'), true, '„lat” to długość, nie data: 10%');
  assert.equal(Gra.rozsadnie(12, 10, 'lat'), false);
  assert.equal(Gra.rozsadnie(110, 100), true);
  assert.equal(Gra.rozsadnie(111, 100), false);
  assert.equal(Gra.rozsadnie(0.33, 0.3), true, 'granica mimo ułamków binarnych');
  assert.equal(Gra.rozsadnie(0, 0, '°C'), true);
  assert.equal(Gra.rozsadnie(1, 0, '°C'), false);
  assert.equal(Gra.rozsadnie(-11, -10), true);
});

test('liczba: teksty powodu i odmiana lat (010)', () => {
  const odm = { 1: 'rok', 2: 'lata', 4: 'lata', 5: 'lat', 12: 'lat', 14: 'lat', 21: 'lat', 22: 'lata', 24: 'lata', 25: 'lat', 112: 'lat', 122: 'lata' };
  for (const [n, t] of Object.entries(odm)) assert.equal(K.odmienLata(Number(n)), t, n);
  assert.equal(K.powodLiczby({ roznica: 0, wTolerancji: true, miejsce: 1 }, 'rok'), 'Dokładnie!');
  assert.equal(K.powodLiczby({ roznica: 4, wTolerancji: true, miejsce: 1 }, 'rok'), '4 lata obok, najbliżej');
  assert.equal(K.powodLiczby({ roznica: 5, wTolerancji: true, miejsce: 2 }, 'rok'), '5 lat obok, 2. miejsce');
  assert.equal(K.powodLiczby({ roznica: 9, wTolerancji: false, miejsce: null }, 'rok'), '9 lat obok, za daleko');
  assert.equal(K.powodLiczby({ roznica: Math.abs(7 - 7.32), wTolerancji: true, miejsce: 1 }, 'm'), '0,32 obok, najbliżej');
  assert.equal(K.powodLiczby({ roznica: null, wTolerancji: false, miejsce: null }, 'rok'), '');
});

test('liczba: 2004 przy 1995 = 0 pkt i koniec serii; miejsca tylko wśród odpowiedzi w tolerancji (010)', () => {
  const p = [];
  for (const k of ['A', 'B', 'C']) for (let i = 0; i < 5; i++) p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, pytanie: `Kiedy ${k} ${i}?`, poprawna: 1995, jednostka: 'rok' });
  p.push(wybor('F', 0, 0, 4, 3));
  const { gra, zegar } = nowaGra({ zestaw: zestawZ(p) });
  const a = gra.dolacz({ imie: 'Ala' });
  const b = gra.dolacz({ imie: 'Bob' });
  const c = gra.dolacz({ imie: 'Cyryl' });
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.deepEqual(gra.migawka(a.id).pytanie.tolerancja, { lata: 5 });
  gra.gracze.find((g) => g.id === a.id).seria = 2;
  gra.akcja(a.id, { t: 'odpowiedz', liczba: 2004 });
  gra.akcja(b.id, { t: 'odpowiedz', liczba: 2000 });
  gra.akcja(c.id, { t: 'odpowiedz', liczba: 1991 });
  const wy = (g) => { const w = gra.migawka('tv').odkrycie.wyniki.find((x) => x.id === g.id); return [w.punkty, w.roznica, w.wTolerancji, w.miejsce, w.poprawnie]; };
  assert.deepEqual(wy(a), [0, 9, false, null, false]);
  assert.deepEqual(wy(b), [600, 5, true, 2, false]);
  assert.deepEqual(wy(c), [1000, 4, true, 1, true]);
  assert.equal(gra.gracze.find((g) => g.id === a.id).seria, 0);
});

test('liczba: punkty za miejsce tylko w tolerancji — bzdura nie wygrywa walkowerem', () => {
  const p = [];
  for (const k of ['A', 'B', 'C']) for (let i = 0; i < 5; i++) p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, pytanie: `Ile ${k} ${i}?`, poprawna: 1410 });
  p.push(wybor('F', 0, 0, 4, 3));
  const { gra, zegar } = nowaGra({ zestaw: zestawZ(p) });
  const a = gra.dolacz({ imie: 'Ala' });
  const b = gra.dolacz({ imie: 'Bob' });
  const c = gra.dolacz({ imie: 'Cyryl' });
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja(a.id, { t: 'odpowiedz', liczba: 99999 }); // bzdura — sam jeden by „wygrał”
  gra.akcja(b.id, { t: 'odpowiedz', liczba: 1 });
  gra.akcja(c.id, { t: 'odpowiedz', liczba: 1500 });   // jedyna w tolerancji → 1. miejsce
  assert.equal(gra.faza, 'odkrycie');
  assert.deepEqual([a, b, c].map((g) => gra.gracze.find((x) => x.id === g.id).zmiana), [0, 0, 1000]);
  const w = gra.migawka('tv').odkrycie.wyniki;
  assert.equal(w.find((x) => x.id === a.id).poprawnie, false);
  assert.equal(w.find((x) => x.id === c.id).poprawnie, true);
});

test('gracz-duch (porzucony przez podwójne „Dołącz”) znika po 30 s offline; zwykły offline zostaje', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const duch = gra.dolacz({ imie: 'Ala' });
  const ala = gra.dolacz({ imie: 'Ala' });
  const bob = gra.dolacz({ imie: 'Bob' });
  gra.rozlacz(duch.id, true);
  gra.rozlacz(bob.id);
  zegar.t += K.DUCH_MS - 1;
  gra.tick();
  assert.equal(gra.gracze.length, 3);
  zegar.t += 1;
  assert.equal(gra.tick(), true);
  assert.deepEqual(gra.gracze.map((g) => g.id), [ala.id, bob.id]);
  assert.equal(gra.vip, ala.id);
  // powrót z tokenem przed upływem czasu ratuje gracza
  const x = gra.dolacz({ imie: 'Xena' });
  gra.rozlacz(x.id, true);
  gra.dolacz({ token: x.token });
  zegar.t += K.DUCH_MS * 2;
  gra.tick();
  assert.ok(gra.gracze.some((g) => g.id === x.id));
});
