'use strict';
// (018) Mini-konkurencje między rundami: Refleks, Ułóż po kolei, Jak większość.

const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../shared/konfig');
const KK = require('../shared/konkurencje');
const LT = require('../shared/lektor-teksty');
const { nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor } = require('./pomoc');

const ULOZ = [{ polecenie: 'Od najmniejszej', elementy: ['A', 'B', 'C', 'D'], podpisy: ['1', '2', '3', '4'] }];
const WIEKSZOSC = [{ pytanie: 'Karp czy pierogi?', opcje: ['Karp', 'Pierogi', 'Śledź'] }];

function zestaw(o = {}) {
  const p = [];
  for (const k of ['Historia', 'Geografia', 'Kino']) for (let i = 0; i < 4; i++) p.push(wybor(k, i));
  p.push(wybor('Finał', 9, 0, 4, 3));
  return Object.assign(zestawZ(p), o);
}

function doKonkurencji(o = {}) {
  const { gra, zegar } = nowaGra(Object.assign({ zestaw: zestaw(o.zestaw), konkurencje: { uloz: ULOZ, wiekszosc: WIEKSZOSC } }, o.gra));
  const ids = [];
  for (let i = 0; i < (o.graczy || 3); i++) ids.push(gra.dolacz({ imie: 'G' + i }).id);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'ranking');
  dalejCzas(gra, zegar);
  return { gra, zegar, ids };
}

// Wymusza rodzaj: losowanie oznacza pozostałe jako użyte.
function doRodzaju(rodzaj, o = {}) {
  for (let seed = 1; seed < 60; seed++) {
    const g = doKonkurencji(Object.assign({}, o, { gra: Object.assign({ seed }, o.gra) }));
    if (g.gra.faza === 'konkurencja' && g.gra.konk.rodzaj === rodzaj) return g;
  }
  throw new Error('nie wylosowano ' + rodzaj);
}

const akcja = (gra, id, x) => gra.akcja(id, Object.assign({ t: 'konkurencja', k: gra.konk.nr }, x));
const pkt = (gra, id) => gra.gracze.find((g) => g.id === id).punkty;

test('przebieg: ranking → konkurencja → gra → wynik → ranking → kategoria; nie przed finałem', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestaw(), konkurencje: { uloz: ULOZ, wiekszosc: WIEKSZOSC } });
  gra.dolacz({ imie: 'A' }); gra.dolacz({ imie: 'B' });
  gra.akcja('tv', { t: 'start' });
  const fazy = [];
  for (let i = 0; i < 400 && gra.faza !== 'koniec'; i++) {
    if (fazy[fazy.length - 1] !== gra.faza) fazy.push(gra.faza);
    dalejCzas(gra, zegar);
  }
  const s = fazy.join(' ');
  assert.equal(s.split('ranking konkurencja konkurencja_gra konkurencja_wynik ranking kategoria').length - 1, 2);
  assert.match(s, /ranking zaklad/);
});

// (022) Pula: refleks, uloz, wiekszosc, zapamietaj (Kto to napisał? wymaga ≥ 3 online — tu nikt nie gra).
test('losowanie bez powtórzeń; bez treści tylko Refleks i Zapamiętaj', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { gra } = nowaGra({ zestaw: zestaw(), konkurencje: { uloz: ULOZ, wiekszosc: WIEKSZOSC }, seed });
    const r = [];
    for (let i = 0; i < 9; i++) r.push(gra._losujKonkurencje().rodzaj);
    assert.equal(new Set(r.slice(0, 4)).size, 4, r.join());
    assert.equal(new Set(r.slice(4, 8)).size, 4, r.join());
    for (let i = 1; i < r.length; i++) assert.notEqual(r[i], r[i - 1]);
  }
  const { gra } = nowaGra({ zestaw: zestaw(), konkurencje: { uloz: [], wiekszosc: [] } });
  const r = new Set();
  for (let i = 0; i < 6; i++) r.add(gra._losujKonkurencje().rodzaj);
  assert.deepEqual([...r].sort(), ['refleks', 'zapamietaj']);
});

test('wyłączenie: brak treści, zestaw "konkurencje": false, < 2 graczy online', () => {
  assert.equal(doKonkurencji({ gra: { konkurencje: undefined } }).gra.faza, 'kategoria');
  assert.equal(doKonkurencji({ zestaw: { konkurencje: false } }).gra.faza, 'kategoria');
  assert.equal(doKonkurencji({ graczy: 1 }).gra.faza, 'kategoria');
  assert.equal(doKonkurencji({ graczy: 2 }).gra.faza, 'konkurencja');
});

test('Refleks: czerwone ukrywa koniec fazy; falstart −100; miejsca 300/200/100; remis', () => {
  const { gra, zegar, ids } = doRodzaju('refleks', { graczy: 5 });
  const [a, b, c, d, e] = ids;
  dalejCzas(gra, zegar);
  const m = gra.migawka(a);
  assert.equal(m.konkurencja.etap, 'czekaj');
  assert.equal(m.koniecFazy, null);
  assert.ok(akcja(gra, e, { tap: true, zielone: false }).zmiana);
  dalejCzas(gra, zegar);
  assert.equal(gra.konk.etap, 'teraz');
  const t0 = zegar.t;
  zegar.t = t0 + 400; akcja(gra, b, { tap: true, zielone: true });
  zegar.t = t0 + 600; akcja(gra, a, { tap: true, zielone: true });
  akcja(gra, c, { tap: true, zielone: true });
  zegar.t = t0 + 800; akcja(gra, d, { tap: true, zielone: false });
  assert.equal(gra.faza, 'konkurencja_wynik');
  assert.deepEqual(gra.konk.wynik.podium.map((p) => [p.id, p.miejsce, p.punkty]), [[b, 1, 300], [a, 2, 200], [c, 2, 200]]);
  assert.deepEqual(ids.map((id) => pkt(gra, id)), [200, 300, 200, -100, -100]);
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'ranking');
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'kategoria');
});

test('Ułóż: trafność, potem czas; 0 trafień bez miejsca; kolejność tajna do wyniku', () => {
  const { gra, zegar, ids } = doRodzaju('uloz', { graczy: 4 });
  dalejCzas(gra, zegar);
  const m = gra.migawka(ids[0]).konkurencja;
  assert.notDeepEqual(m.elementy, ['A', 'B', 'C', 'D']);
  assert.ok(!JSON.stringify(gra.migawka(ids[0])).includes('pokazane'));
  const dobra = ['A', 'B', 'C', 'D'].map((x) => m.elementy.indexOf(x));
  const t0 = zegar.t;
  zegar.t = t0 + 5000; akcja(gra, ids[0], { kolejnosc: dobra });
  zegar.t = t0 + 3000; akcja(gra, ids[1], { kolejnosc: [dobra[1], dobra[0], dobra[2], dobra[3]] });
  zegar.t = t0 + 4000; akcja(gra, ids[2], { kolejnosc: dobra });
  zegar.t = t0 + 4500; akcja(gra, ids[3], { kolejnosc: [dobra[1], dobra[0], dobra[3], dobra[2]] });
  assert.equal(gra.faza, 'konkurencja_wynik');
  assert.deepEqual(ids.map((id) => pkt(gra, id)), [200, 100, 300, 0]);
});

test('Jak większość: najczęstsza opcja (remis opcji = obie), miejsca po czasie; offline nie blokuje', () => {
  const { gra, zegar, ids } = doRodzaju('wiekszosc', { graczy: 5 });
  dalejCzas(gra, zegar);
  const t0 = zegar.t;
  zegar.t = t0 + 1000; akcja(gra, ids[0], { nr: 0 });
  zegar.t = t0 + 2000; akcja(gra, ids[1], { nr: 1 });
  zegar.t = t0 + 2500; akcja(gra, ids[3], { nr: 0 });
  zegar.t = t0 + 2600; akcja(gra, ids[2], { nr: 1 });
  gra.rozlacz(ids[4]);
  assert.equal(gra.faza, 'konkurencja_wynik');
  assert.deepEqual(gra.konk.wynik.zwycieskie, [0, 1]);
  assert.deepEqual(ids.map((id) => pkt(gra, id)), [300, 200, 0, 100, 0]);
});

test('walidator i treści z repo', () => {
  const kat = KK.wczytajKatalog();
  assert.deepEqual(kat.bledy, []);
  assert.ok(kat.uloz.length >= 5 && kat.wiekszosc.length >= 5);
  assert.ok(KK.sprawdzKonkurencje({ rodzaj: 'uloz', zadania: [{ polecenie: 'x', elementy: ['a'] }] }).bledy.length);
  for (const k of LT.kwestieKonkurencji(kat)) assert.ok(k.length <= 120, k);
});
