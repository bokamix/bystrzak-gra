'use strict';
// (015) Podium najszybszych po pytaniu (odkrycie.podium) i (020) pułapka Trzęsienie w losowaniu (zastąpiła Kleksa).

const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../shared/konfig');
const { nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor } = require('./pomoc');

function zestawWybor() {
  const p = [];
  for (const k of ['A', 'B', 'C', 'D']) for (let i = 0; i < 5; i++) p.push(wybor(k, i, i % 4, 4, (i % 3) + 1));
  return zestawZ(p);
}
function zestawLiczba() {
  const p = [];
  for (const k of ['A', 'B', 'C', 'D']) for (let i = 0; i < 5; i++) p.push({ kategoria: k, typ: 'liczba', trudnosc: 1, pytanie: `Ile ${k} ${i}?`, poprawna: 1000 });
  p.push(wybor('F', 0, 1, 4, 3));
  return zestawZ(p);
}
function graN(n, zestaw) {
  const { gra, zegar } = nowaGra({ zestaw });
  const ids = ['Ala', 'Bartek', 'Celina', 'Darek', 'Ewa'].slice(0, n).map((imie, i) => gra.dolacz({ imie, awatar: K.AWATARY[i] }).id);
  gra.akcja('tv', { t: 'start' });
  return { gra, zegar, ids };
}
// Odpowiedź po `ms` od startu fazy (bez `pokazano` czas liczy się od startu fazy).
function odpowiedzPo(gra, zegar, id, ms, msg) {
  zegar.t = gra.startOdpowiedzi + ms;
  const w = gra.akcja(id, Object.assign({ t: 'odpowiedz' }, msg));
  assert.equal(w.zmiana, true, w.blad);
}
const zle = (q) => (q.poprawna + 1) % q.odpowiedzi.length;

test('podium wybor: tylko poprawne, od najszybszej; remis do 0,1 s = to samo miejsce', () => {
  const { gra, zegar, ids: [a, b, c, d] } = graN(5, zestawWybor());
  idzDoFazy(gra, zegar, 'odpowiedz');
  const q = gra.pytanieAkt;
  odpowiedzPo(gra, zegar, c, 300, { nr: zle(q) }); // najszybsza, ale zła
  odpowiedzPo(gra, zegar, b, 1420, { nr: q.poprawna });
  odpowiedzPo(gra, zegar, a, 1440, { nr: q.poprawna }); // 1,4 s jak b
  odpowiedzPo(gra, zegar, d, 3050, { nr: q.poprawna });
  dalejCzas(gra, zegar); // Ewa nie odpowiada
  assert.equal(gra.faza, 'odkrycie');
  const p = gra.migawka('tv').odkrycie.podium;
  assert.deepEqual(p, [
    { id: b, miejsce: 1, czasMs: 1420 },
    { id: a, miejsce: 1, czasMs: 1440 },
    { id: d, miejsce: 3, czasMs: 3050 },
  ]);
  assert.deepEqual(gra.migawka(c).odkrycie.podium, p, 'telefon dostaje to samo');
  assert.equal(K.tekstCzasu(1440), '1,4\u00a0s');
  assert.equal(K.tekstCzasu(3050), '3,1\u00a0s');
  // podium nie zmienia punktów: szybszy ma więcej
  const pkt = (id) => gra.odkrycieStan.wyniki.find((w) => w.id === id).punkty;
  assert.ok(pkt(b) > pkt(a) && pkt(a) > pkt(d));
});

test('podium wybor: nikt nie trafił → pusta lista; 8 poprawnych → wszystkie w kolejności czasu', () => {
  const { gra, zegar, ids } = graN(2, zestawWybor());
  idzDoFazy(gra, zegar, 'odpowiedz');
  for (const id of ids) gra.akcja(id, { t: 'odpowiedz', nr: zle(gra.pytanieAkt) });
  assert.equal(gra.faza, 'odkrycie');
  assert.deepEqual(gra.migawka('tv').odkrycie.podium, []);

  const { gra: g8, zegar: z8 } = nowaGra({ zestaw: zestawWybor() });
  const osiem = Array.from({ length: 8 }, (_, i) => g8.dolacz({ imie: 'G' + i }).id);
  g8.akcja('tv', { t: 'start' });
  idzDoFazy(g8, z8, 'odpowiedz');
  const czasy = [5200, 900, 3100, 1800, 7400, 2600, 4000, 1100];
  [...osiem.keys()].sort((x, y) => czasy[x] - czasy[y]).forEach((i) => odpowiedzPo(g8, z8, osiem[i], czasy[i], { nr: g8.pytanieAkt.poprawna }));
  const p = g8.migawka('tv').odkrycie.podium;
  assert.deepEqual(p.map((x) => x.czasMs), czasy.slice().sort((x, y) => x - y));
  assert.deepEqual(p.map((x) => x.miejsce), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('podium: Ślimak wlicza się w czas (ofiara spada za szybszego)', () => {
  const { gra, zegar, ids: [a, b] } = graN(2, zestawWybor());
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra._losujPulapke = () => 'slimak';
  assert.equal(gra.akcja(a, { t: 'rzut', cel: b }).zmiana, true);
  idzDoFazy(gra, zegar, 'odpowiedz');
  const q = gra.pytanieAkt;
  odpowiedzPo(gra, zegar, b, 500, { nr: q.poprawna }); // ofiara tapnęła pierwsza, ale Ślimak = min. 2 s
  odpowiedzPo(gra, zegar, a, 1500, { nr: q.poprawna });
  assert.deepEqual(gra.migawka('tv').odkrycie.podium, [
    { id: a, miejsce: 1, czasMs: 1500 },
    { id: b, miejsce: 2, czasMs: K.CZASY.slimak },
  ]);
});

test('podium liczba: według miejsc w tolerancji, przy równej odległości szybszy wyżej; z odpowiedzią i różnicą', () => {
  const { gra, zegar, ids: [a, b, c, d, e] } = graN(5, zestawLiczba());
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.pytanieAkt.typ, 'liczba');
  odpowiedzPo(gra, zegar, e, 400, { liczba: 5000 }); // poza tolerancją
  odpowiedzPo(gra, zegar, a, 2000, { liczba: 1050 });
  odpowiedzPo(gra, zegar, b, 3000, { liczba: 1000 });
  odpowiedzPo(gra, zegar, c, 4000, { liczba: 960 });
  odpowiedzPo(gra, zegar, d, 1000, { liczba: 1040 }); // ta sama odległość co c, ale szybciej
  assert.equal(gra.faza, 'odkrycie');
  const p = gra.migawka('tv').odkrycie.podium;
  assert.deepEqual(p, [
    { id: b, miejsce: 1, czasMs: 3000, odp: 1000, roznica: 0 },
    { id: d, miejsce: 2, czasMs: 1000, odp: 1040, roznica: 40 },
    { id: c, miejsce: 2, czasMs: 4000, odp: 960, roznica: 40 },
    { id: a, miejsce: 4, czasMs: 2000, odp: 1050, roznica: 50 },
  ]);
  // miejsce na podium = miejsce punktowe z wyników
  for (const x of p) assert.equal(gra.odkrycieStan.wyniki.find((w) => w.id === x.id).miejsce, x.miejsce);
});

test('finał: bez podium (null)', () => {
  const { gra, zegar, ids: [a, b] } = graN(2, zestawWybor());
  for (let i = 0; i < 400 && !(gra.faza === 'odpowiedz' && gra.pytanieAkt.final); i++) dalejCzas(gra, zegar);
  assert.equal(gra.pytanieAkt.final, true);
  odpowiedzPo(gra, zegar, a, 800, { nr: gra.pytanieAkt.poprawna });
  odpowiedzPo(gra, zegar, b, 900, { nr: gra.pytanieAkt.poprawna });
  assert.equal(gra.faza, 'odkrycie');
  assert.equal(gra.migawka('tv').odkrycie.podium, null);
});

test('Trzęsienie: jest w losowaniu (Kleksa nie ma), działa na ofiarę z czasem, Tarcza go blokuje', () => {
  assert.equal(K.PRZESZKADZAJKI.kleks, undefined, 'Kleks usunięty (020)');
  assert.equal(K.PRZESZKADZAJKI.trzesienie.obronna, undefined);
  assert.equal(K.PRZESZKADZAJKI.trzesienie.ikona, '🫨');
  assert.equal(K.PRZESZKADZAJKI.trzesienie.waga, K.PRZESZKADZAJKI.mgla.waga, 'waga jak reszta');
  assert.equal(K.CZASY.trzesienie, 3000);
  const { gra, zegar, ids: [a, b, c] } = graN(3, zestawWybor());
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra.losuj = () => 0.81; // przy 5 równych wagach: piąta = trzesienie (przed Tarczą w konfigu)
  gra.akcja(a, { t: 'rzut', cel: b });
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.deepEqual(gra.migawka(b).ja.przeszkadzajki, [{ rodzaj: 'trzesienie', od: a, ms: gra._czas(K.CZASY.trzesienie) }]);
  assert.deepEqual(gra.migawka(c).ja.przeszkadzajki, []);
  for (const id of [a, b, c]) gra.akcja(id, { t: 'odpowiedz', nr: 0 });
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra._losujPulapke = () => 'trzesienie';
  gra.akcja(a, { t: 'rzut', cel: b });
  gra.akcja(b, { t: 'tarcza' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.rzuty.find((r) => r.rodzaj === 'trzesienie').zablokowane, true);
  assert.deepEqual(gra.migawka(b).ja.przeszkadzajki, []);
});
