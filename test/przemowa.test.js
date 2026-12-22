'use strict';

// (008) Przemowa zwycięzcy w fazie `koniec`: okno 10 s, tylko zwycięzca, przycięcie, pusta przemowa, remis, lektor.
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../shared/konfig');
const LT = require('../shared/lektor-teksty');
const { Gra } = require('../shared/silnik');
const { nowaGra, dalejCzas } = require('./pomoc');

// Gra do `koniec`: kto(gra) → { id: 'dobrze' | 'zle' | null } dla każdego pytania.
function doKonca(gra, zegar, odpowiedzi) {
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 400 && gra.faza !== 'koniec'; i++) {
    if (gra.faza === 'odpowiedz') {
      const q = gra.pytanieAkt;
      for (const [id, jak] of Object.entries(odpowiedzi)) {
        if (!jak) continue;
        const dobra = q.typ === 'liczba' ? { t: 'odpowiedz', liczba: q.poprawna } : { t: 'odpowiedz', nr: q.poprawna };
        const zla = q.typ === 'liczba' ? { t: 'odpowiedz', liczba: q.poprawna * 100 + 1000 } : { t: 'odpowiedz', nr: (q.poprawna + 1) % q.odpowiedzi.length };
        gra.akcja(id, jak === 'dobrze' ? dobra : zla);
      }
      if (gra.faza !== 'odpowiedz') continue;
    }
    dalejCzas(gra, zegar);
  }
  assert.equal(gra.faza, 'koniec');
}

function trzech(gra) {
  return ['Ala', 'Bartek', 'Celina'].map((imie, i) => gra.dolacz({ imie, awatar: K.AWATARY[i] }));
}

test('koniec: lektor ogłasza zwycięzcę, okno przemowy tylko dla zwycięzcy, przycięcie do 80 znaków', () => {
  const { gra, zegar } = nowaGra();
  const [a, b, c] = trzech(gra);
  doKonca(gra, zegar, { [a.id]: 'dobrze', [b.id]: 'zle', [c.id]: null });
  assert.deepEqual(gra.lektor.kwestie, ['Wygrywa Ala!']);
  assert.deepEqual(gra.lektor.naZywo, [true], 'imię syntezowane na żywo');
  const m = gra.migawka('tv');
  assert.deepEqual(Object.keys(m.przemowa).sort(), ['autor', 'doKiedy', 'tekst', 'trwa', 'zwyciezcy']);
  assert.equal(m.przemowa.autor, a.id);
  assert.deepEqual(m.przemowa.zwyciezcy, [a.id]);
  assert.equal(m.przemowa.doKiedy, zegar.t + K.CZASY.przemowa);
  assert.equal(m.przemowa.trwa, true);
  assert.equal(m.przemowa.tekst, null);
  assert.equal(gra.migawka(a.id).ja.piszePrzemowe, true);
  assert.equal(gra.migawka(b.id).ja.piszePrzemowe, false);
  assert.ok(!('ja' in m));

  // tylko zwycięzca, TV nie
  assert.equal(gra.akcja(b.id, { t: 'przemowa', tekst: 'Ja też!' }).zmiana, false);
  assert.equal(gra.akcja('tv', { t: 'przemowa', tekst: 'x' }).zmiana, false);
  assert.equal(gra.akcja(a.id, { t: 'przemowa', tekst: 42 }).zmiana, false, 'zły typ');

  const dlugi = 'Dziękuję\u0007 wszystkim https://zly.example/x i www.cos.pl ' + 'ą'.repeat(100);
  zegar.t += 3000;
  assert.equal(gra.akcja(a.id, { t: 'przemowa', tekst: dlugi }).zmiana, true);
  const p = gra.migawka('tv').przemowa;
  assert.equal(p.trwa, false);
  assert.equal(Array.from(p.tekst).length, K.MAX_PRZEMOWA);
  assert.ok(p.tekst.startsWith('Dziękuję wszystkim i '), p.tekst);
  assert.ok(!/http|www|\u0007/.test(p.tekst));
  assert.equal(gra.migawka(a.id).ja.piszePrzemowe, false);
  // tylko raz
  assert.equal(gra.akcja(a.id, { t: 'przemowa', tekst: 'jeszcze raz' }).zmiana, false);
  // bez TV lektor od razu czyta przemowę + kwestię końca
  assert.equal(gra.lektor.kwestie.length, 2);
  assert.equal(gra.lektor.kwestie[0], LT.kwestiaPrzemowy('Ala', p.tekst));
  assert.ok(gra.lektor.kwestie[0].startsWith('Ala mówi: Dziękuję wszystkim'));
  assert.ok(LT.STALE.koniec.includes(gra.lektor.kwestie[1]));
  assert.deepEqual(gra.lektor.naZywo, [true, false]);
  // nowa gra czyści przemowę
  assert.equal(gra.akcja('tv', { t: 'nowa_gra' }).zmiana, true);
  assert.equal(gra.migawka('tv').przemowa, null);
});

test('okno 10 s: po terminie (z tolerancją sieci) przemowa odrzucona, lektor czyta samo zakończenie', () => {
  const { gra, zegar } = nowaGra();
  const [a, b] = trzech(gra);
  doKonca(gra, zegar, { [a.id]: 'zle', [b.id]: 'dobrze' });
  const p0 = gra.migawka('tv').przemowa;
  assert.equal(p0.autor, b.id);
  // tuż po terminie — jeszcze w tolerancji (telefon wysyła z końcem czasu)
  zegar.t = p0.doKiedy + K.CZASY.tolerancjaKlienta - 1;
  assert.equal(gra.tick(), false);
  assert.equal(gra.migawka('tv').przemowa.trwa, true);
  zegar.t = p0.doKiedy + K.CZASY.tolerancjaKlienta + 1;
  assert.equal(gra.akcja(b.id, { t: 'przemowa', tekst: 'Za późno' }).zmiana, false);
  assert.equal(gra.tick(), true);
  const p = gra.migawka('tv').przemowa;
  assert.equal(p.trwa, false);
  assert.equal(p.tekst, null);
  assert.equal(gra.lektor.kwestie.length, 1);
  assert.ok(LT.STALE.koniec.includes(gra.lektor.kwestie[0]));
});

test('pusta przemowa (same spacje / link) = brak przemowy; wysłanie w tolerancji przyjęte', () => {
  const { gra, zegar } = nowaGra();
  const [a] = trzech(gra);
  doKonca(gra, zegar, { [a.id]: 'dobrze' });
  zegar.t = gra.przemowaStan.doKiedy + 500;
  assert.equal(gra.akcja(a.id, { t: 'przemowa', tekst: '   http://x.pl  ' }).zmiana, true);
  assert.equal(gra.migawka('tv').przemowa.tekst, null);
  assert.deepEqual(gra.lektor.naZywo, [false]);
  assert.ok(LT.STALE.koniec.includes(gra.lektor.kwestie[0]));
  assert.equal(Gra.oczyscPrzemowe(''), null);
  assert.equal(Gra.oczyscPrzemowe(null), null);
  assert.equal(Gra.oczyscPrzemowe('  Hej\n\tludzie  '), 'Hej ludzie');
});

test('remis: lektor wymienia wszystkich z 1. miejsca, pisze pierwszy w tabeli (online)', () => {
  const { gra, zegar } = nowaGra();
  const [a, b, c] = trzech(gra);
  doKonca(gra, zegar, { [a.id]: 'dobrze', [b.id]: 'dobrze', [c.id]: 'zle' });
  assert.equal(gra.gracze.find((g) => g.id === a.id).punkty, gra.gracze.find((g) => g.id === b.id).punkty);
  assert.deepEqual(gra.lektor.kwestie, ['Wygrywają Ala i Bartek!']);
  const p = gra.migawka('tv').przemowa;
  assert.deepEqual(p.zwyciezcy, [a.id, b.id]);
  assert.equal(p.autor, a.id);
  assert.equal(gra.akcja(b.id, { t: 'przemowa', tekst: 'Remis!' }).zmiana, false, 'drugi z remisu nie pisze');
  assert.equal(LT.kwestiaZwyciezcy(['A', 'B', 'C']), 'Wygrywają A, B i C!');
});

test('zwycięzca offline → bez przemowy; z TV lektor czeka na koniec ogłoszenia; dalej z TV zamyka okno', () => {
  // a wygrywa, ale rozłącza się w finale (po odpowiedzi) — wszyscy zwycięzcy offline
  const { gra, zegar } = nowaGra();
  const [a] = trzech(gra);
  gra.ustawEkrany(1);
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 400 && gra.faza !== 'koniec'; i++) {
    if (gra.faza === 'odpowiedz') {
      const q = gra.pytanieAkt;
      gra.akcja(a.id, q.typ === 'liczba' ? { t: 'odpowiedz', liczba: q.poprawna } : { t: 'odpowiedz', nr: q.poprawna });
      if (q.final) gra.rozlacz(a.id);
    }
    if (gra.koniecFazy != null) zegar.t = Math.max(zegar.t, gra.koniecFazy);
    gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq });
    if (gra.koniecFazy != null) zegar.t = Math.max(zegar.t, gra.koniecFazy);
    gra.tick();
  }
  assert.equal(gra.faza, 'koniec');
  assert.equal(gra.migawka('tv').przemowa, null, 'zwycięzca offline — bez okna');
  assert.equal(gra.lektor.kwestie[0], 'Wygrywa Ala!');
  assert.ok(LT.STALE.koniec.includes(gra.lektor.kwestie[1]));

  // z TV: przemowa wysłana od razu, lektor czeka na lektor_koniec ogłoszenia
  const d = nowaGra();
  const [x, y] = trzech(d.gra);
  doKonca(d.gra, d.zegar, { [x.id]: 'dobrze', [y.id]: 'zle' });
  d.gra.ustawEkrany(1);
  const seq = d.gra.lektor.seq;
  assert.equal(d.gra.akcja(x.id, { t: 'przemowa', tekst: 'Siema' }).zmiana, true);
  assert.equal(d.gra.lektor.seq, seq, 'ogłoszenie nie jest przerywane');
  assert.equal(d.gra.migawka('tv').przemowa.tekst, 'Siema');
  d.gra.akcja('tv', { t: 'lektor_koniec', seq });
  assert.equal(d.gra.tick(), true);
  assert.deepEqual(d.gra.lektor.kwestie.slice(0, 1), ['Ala mówi: Siema.']);

  // dalej z TV zamyka okno
  const e = nowaGra();
  const [u] = trzech(e.gra);
  doKonca(e.gra, e.zegar, { [u.id]: 'dobrze' });
  assert.equal(e.gra.akcja('tv', { t: 'dalej' }).zmiana, false, 'zaraz po wejściu w koniec dalej nie zamyka okna');
  e.zegar.t += 3000;
  assert.equal(e.gra.akcja('tv', { t: 'dalej' }).zmiana, true);
  assert.equal(e.gra.migawka('tv').przemowa.trwa, false);
  assert.equal(e.gra.akcja(u.id, { t: 'przemowa', tekst: 'x' }).zmiana, false);
  assert.equal(e.gra.akcja('tv', { t: 'dalej' }).zmiana, false);
});
