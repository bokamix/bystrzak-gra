'use strict';

// (006) Uczciwy czas: liczony od wyświetlenia odpowiedzi na telefonie gracza.
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../shared/konfig');
const { nowaGra, idzDoFazy, zestawZ, wybor } = require('./pomoc');

function zestawWybor() {
  const p = [];
  for (const k of ['A', 'B', 'C', 'D']) for (let i = 0; i < 5; i++) p.push(wybor(k, i, i % 4, 4, (i % 3) + 1));
  return zestawZ(p);
}
function start(n = 2) {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const g = [];
  for (let i = 0; i < n; i++) g.push(gra.dolacz({ imie: 'G' + i, awatar: K.AWATARY[i] }));
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'odpowiedz');
  return { gra, zegar, g, t0: zegar.t, czas: gra.czasOdpowiedzi };
}
const pop = (gra) => gra.pytanieAkt.poprawna;
const zmiana = (gra, id) => gra.gracze.find((x) => x.id === id).zmiana;
const wynik = (gra, id) => gra.odkrycieStan.wyniki.find((w) => w.id === id);

test('A widzi pytanie 2 s później niż B, obaj odpowiadają 1 s po swoim pokazaniu → te same punkty', () => {
  const { gra, zegar, g: [a, b], t0 } = start();
  const nr = gra.migawka(a.id).nrWGrze;
  assert.ok(nr >= 1);
  gra.akcja(b.id, { t: 'pokazano', nr });           // B od razu
  zegar.t = t0 + 1000;
  gra.akcja(b.id, { t: 'odpowiedz', nr: pop(gra), czasMs: 1000 });
  zegar.t = t0 + 2000;
  gra.akcja(a.id, { t: 'pokazano', nr });           // A 2 s później
  zegar.t = t0 + 3000;
  gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra), czasMs: 1000 });
  assert.equal(gra.faza, 'odkrycie');
  assert.equal(wynik(gra, a.id).czasMs, 1000);
  assert.equal(wynik(gra, b.id).czasMs, 1000);
  assert.equal(zmiana(gra, a.id), zmiana(gra, b.id));
  assert.ok(zmiana(gra, a.id) > 500);
});

test('bez czasMs z telefonu: czas serwera od własnego pokazania — też te same punkty', () => {
  const { gra, zegar, g: [a, b], t0 } = start();
  const nr = gra.nrWGrze;
  gra.akcja(b.id, { t: 'pokazano', nr });
  zegar.t = t0 + 1000;
  gra.akcja(b.id, { t: 'odpowiedz', nr: pop(gra) });
  zegar.t = t0 + 2000;
  gra.akcja(a.id, { t: 'pokazano', nr });
  zegar.t = t0 + 3000;
  gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra) });
  assert.equal(zmiana(gra, a.id), zmiana(gra, b.id));
});

test('pokazano 10 s po starcie → start od +3 s; czasMs = 0 przy czasie serwera 5 s → czas serwera', () => {
  const { gra, zegar, g: [a, b], t0, czas } = start();
  zegar.t = t0 + 10000;
  assert.equal(gra.akcja(a.id, { t: 'pokazano', nr: gra.nrWGrze }).zmiana, true); // koniec fazy się przesuwa
  assert.equal(gra.pokazano.get(a.id), t0 + K.CZASY.pokazanoMax);
  assert.equal(gra.koniecFazy, t0 + K.CZASY.pokazanoMax + czas);
  assert.equal(gra.migawka(a.id).ja.koniecOdpowiedzi, t0 + K.CZASY.pokazanoMax + czas);
  zegar.t = t0 + 3000 + 5000;
  gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra), czasMs: 0 });
  gra.akcja(b.id, { t: 'odpowiedz', nr: pop(gra) });
  assert.equal(wynik(gra, a.id).czasMs, 5000);
});

test('czasMs klienta przyjęty tylko w oknie [serwer − 1500, serwer]', () => {
  const { gra, zegar, g: [a, b, c], t0 } = start(3);
  const nr = gra.nrWGrze;
  for (const x of [a, b, c]) gra.akcja(x.id, { t: 'pokazano', nr });
  zegar.t = t0 + 4000;
  gra.akcja(a.id, { t: 'odpowiedz', nr: 0, czasMs: 3000 });   // sieć 1 s → przyjęte
  gra.akcja(b.id, { t: 'odpowiedz', nr: 0, czasMs: 2000 });   // za krótko → serwer
  gra.akcja(c.id, { t: 'odpowiedz', nr: 0, czasMs: 4500 });   // dłużej niż serwer → serwer
  assert.equal(wynik(gra, a.id).czasMs, 3000);
  assert.equal(wynik(gra, b.id).czasMs, 4000);
  assert.equal(wynik(gra, c.id).czasMs, 4000);
});

test('spóźniony telefon odpowiada przez pełny czas od swojego pokazania; faza trwa dla niego', () => {
  const { gra, zegar, g: [a, b], t0, czas } = start();
  gra.akcja(b.id, { t: 'pokazano', nr: gra.nrWGrze });
  zegar.t = t0 + 2000;
  gra.akcja(a.id, { t: 'pokazano', nr: gra.nrWGrze });
  zegar.t = t0 + 500;
  gra.akcja(b.id, { t: 'odpowiedz', nr: pop(gra) });
  zegar.t = t0 + czas + 1000;                          // po terminie B, przed terminem A
  assert.equal(gra.tick(), false);
  assert.equal(gra.faza, 'odpowiedz');
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra) }).zmiana, true);
  assert.equal(gra.faza, 'odkrycie');
  assert.ok(zmiana(gra, a.id) > 500);                  // 1 s przed własnym końcem → mały bonus, ale jest
});

test('faza kończy się w max(startGracza) + czas, a gracz bez pokazano nie odpowie po swoim terminie', () => {
  const { gra, zegar, g: [a, b], t0, czas } = start();
  zegar.t = t0 + 2000;
  gra.akcja(a.id, { t: 'pokazano', nr: gra.nrWGrze });
  zegar.t = t0 + czas + 100;                           // B (bez pokazano) po terminie
  assert.equal(gra.akcja(b.id, { t: 'odpowiedz', nr: 0 }).zmiana, false);
  assert.equal(gra.faza, 'odpowiedz');
  zegar.t = t0 + czas + 2000;
  gra.tick();
  assert.equal(gra.faza, 'odkrycie');
});

test('gdy wszyscy oprócz przeterminowanych odpowiedzieli, faza kończy się bez czekania', () => {
  const { gra, zegar, g: [a, b], t0, czas } = start();
  zegar.t = t0 + 3000;
  gra.akcja(a.id, { t: 'pokazano', nr: gra.nrWGrze });
  zegar.t = t0 + 3500;
  gra.akcja(a.id, { t: 'odpowiedz', nr: 0 });          // A odpowiedział, B milczy (bez pokazano)
  zegar.t = t0 + czas;                                 // termin B minął, faza trwałaby do +3 s
  assert.equal(gra.tick(), true);
  assert.equal(gra.faza, 'odkrycie');
});

test('odrzucone pokazano (duplikat, złe nr, zła faza) bez tekstu błędu', () => {
  const { gra, zegar, g: [a], t0 } = start();
  const nr = gra.nrWGrze;
  assert.deepEqual(gra.akcja(a.id, { t: 'pokazano', nr: nr + 1 }), { zmiana: false, blad: null });
  zegar.t = t0 + 1000;
  gra.akcja(a.id, { t: 'pokazano', nr });
  zegar.t = t0 + 2000;
  assert.deepEqual(gra.akcja(a.id, { t: 'pokazano', nr }), { zmiana: false, blad: null });
  assert.equal(gra.pokazano.get(a.id), t0 + 1000);    // pierwsze się liczy
  const { gra: g2, g: [x] } = start();
  g2.akcja('tv', { t: 'dalej' });                      // → odkrycie
  assert.deepEqual(g2.akcja(x.id, { t: 'pokazano', nr: g2.nrWGrze }), { zmiana: false, blad: null });
});

test('nrWGrze rośnie z każdym pytaniem, jest w migawce tylko przy pytaniu', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  gra.dolacz({ imie: 'A' });
  assert.equal(gra.migawka('tv').nrWGrze, 0);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'pytanie');
  assert.equal(gra.migawka('tv').nrWGrze, 1);
  idzDoFazy(gra, zegar, 'odkrycie');
  idzDoFazy(gra, zegar, 'pytanie');
  assert.equal(gra.migawka('tv').nrWGrze, 2);
});

// ───────── (006, rozszerzenie) pauza po lektorze ─────────

function doPytania(ekrany) {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  gra.dolacz({ imie: 'A' });
  gra.ustawEkrany(ekrany);
  gra.akcja('tv', { t: 'start' });
  assert.equal(gra.faza, 'zaczynamy');
  gra.akcja('tv', { t: 'dalej' });
  gra.akcja('tv', { t: 'dalej' });
  assert.equal(gra.faza, 'pytanie');
  return { gra, zegar, plan: gra.koniecFazy };
}

test('pauza po lektorze: faza pytanie kończy się dopiero lektor_koniec + PAUZA', () => {
  const { gra, zegar, plan } = doPytania(1);
  zegar.t = plan;
  assert.equal(gra.tick(), false);
  assert.equal(gra.faza, 'pytanie', 'TV jeszcze czyta → czekamy');
  zegar.t = plan + 1000;
  assert.equal(gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq - 1 }).zmiana, false, 'stare seq ignorowane');
  assert.equal(gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq }).zmiana, true);
  assert.equal(gra.koniecFazy, plan + 1000 + K.PAUZA_PO_LEKTORZE);
  assert.equal(gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq }).zmiana, false, 'drugi raz nic');
  zegar.t = plan + 1000 + K.PAUZA_PO_LEKTORZE - 1;
  gra.tick();
  assert.equal(gra.faza, 'pytanie');
  zegar.t += 1;
  gra.tick();
  assert.equal(gra.faza, 'odpowiedz');
});

test('pauza po lektorze: lektor skończył wcześnie → koniec jak w planie', () => {
  const { gra, zegar, plan } = doPytania(1);
  zegar.t = plan - K.PAUZA_PO_LEKTORZE - 500;
  assert.equal(gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq }).zmiana, false);
  zegar.t = plan;
  gra.tick();
  assert.equal(gra.faza, 'odpowiedz');
});

test('pauza po lektorze: TV milczy → najwyżej plan + LIMIT; bez TV → jak dotąd', () => {
  const { gra, zegar, plan } = doPytania(1);
  zegar.t = plan + K.LIMIT_CZEKANIA_NA_LEKTORA - 1;
  gra.tick();
  assert.equal(gra.faza, 'pytanie');
  zegar.t += 1;
  gra.tick();
  assert.equal(gra.faza, 'odpowiedz');
  // lektor_koniec tuż przed limitem nie przedłuża ponad limit
  const d = doPytania(1);
  d.zegar.t = d.plan + K.LIMIT_CZEKANIA_NA_LEKTORA - 1000;
  d.gra.akcja('tv', { t: 'lektor_koniec', seq: d.gra.lektor.seq });
  assert.equal(d.gra.koniecFazy, d.plan + K.LIMIT_CZEKANIA_NA_LEKTORA);
  const bez = doPytania(0);
  bez.zegar.t = bez.plan;
  bez.gra.tick();
  assert.equal(bez.gra.faza, 'odpowiedz');
});

test('pauza po lektorze nie dotyczy fazy odpowiedz; po wyborze kategorii min. 4 s', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const a = gra.dolacz({ imie: 'A' });
  gra.ustawEkrany(1);
  gra.akcja('tv', { t: 'start' });
  gra.akcja('tv', { t: 'dalej' });
  assert.equal(gra.faza, 'kategoria');
  gra.akcja(a.id, { t: 'kategoria', nr: 0 });
  assert.equal(gra.koniecFazy - zegar.t, K.CZASY.poWyborzeKategorii);
  assert.ok(K.CZASY.poWyborzeKategorii >= 4000);
  gra.akcja('tv', { t: 'dalej' });
  gra.akcja('tv', { t: 'dalej' });
  assert.equal(gra.faza, 'odpowiedz');
  zegar.t = gra.koniecFazy;
  gra.tick();
  assert.equal(gra.faza, 'odkrycie', 'odpowiedz nie czeka na lektora');
});

test('SZYBKO skraca też pauzę i limit lektora', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor(), szybko: true });
  gra.dolacz({ imie: 'A' });
  gra.ustawEkrany(1);
  gra.akcja('tv', { t: 'start' });
  const plan = gra.koniecFazy;
  zegar.t = plan + 100;
  gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq });
  assert.equal(gra.koniecFazy, plan + 100 + K.PAUZA_PO_LEKTORZE / 10);
  zegar.t = gra.koniecFazy;
  gra.tick();
  assert.equal(gra.faza, 'kategoria');
});
