'use strict';
// (022) Mini-konkurencje: Kto to napisał? i Zapamiętaj (silnik, punkty, pauza, tajność migawki).

const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../shared/konfig');
const KK = require('../shared/konkurencje');
const LT = require('../shared/lektor-teksty');
const { Gra } = require('../shared/silnik');
const { nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor } = require('./pomoc');

const KTO = [{ zdanie: 'Na Wigilię najbardziej lubię…' }];
const TRESCI = { uloz: [{ polecenie: 'Od najmniejszej', elementy: ['A', 'B', 'C', 'D'] }], wiekszosc: [{ pytanie: 'Karp?', opcje: ['Tak', 'Nie'] }], kto: KTO };

function zestaw() {
  const p = [];
  for (const k of ['Historia', 'Geografia', 'Kino']) for (let i = 0; i < 4; i++) p.push(wybor(k, i));
  p.push(wybor('Finał', 9, 0, 4, 3));
  return zestawZ(p);
}

/** Gra po rankingu rundy 1, wymuszony rodzaj konkurencji (pozostałe oznaczone jako użyte); faza `konkurencja`. */
function doRodzaju(rodzaj, graczy = 4, seed = 1) {
  const { gra, zegar } = nowaGra({ zestaw: zestaw(), konkurencje: TRESCI, seed });
  const ids = [];
  for (let i = 0; i < graczy; i++) ids.push(gra.dolacz({ imie: 'G' + i }).id);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'ranking');
  gra.konkRodzajeUzyte = new Set(Object.keys(K.KONKURENCJE).filter((r) => r !== rodzaj));
  gra.konkOstatni = null;
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'konkurencja');
  assert.equal(gra.konk.rodzaj, rodzaj);
  return { gra, zegar, ids };
}

const akcja = (gra, id, x) => gra.akcja(id, Object.assign({ t: 'konkurencja', k: gra.konk.nr, krok: gra.konk.krok }, x));
const pkt = (gra, id) => gra.gracze.find((g) => g.id === id).punkty;

test('losowanie: obie nowe konkurencje w puli; Kto tylko przy ≥ 3 online; Zapamiętaj bez treści', () => {
  assert.deepEqual(KK.dostepneRodzaje(TRESCI, 3).sort(), ['kto', 'refleks', 'uloz', 'wiekszosc', 'zapamietaj']);
  assert.deepEqual(KK.dostepneRodzaje(TRESCI, 2).sort(), ['refleks', 'uloz', 'wiekszosc', 'zapamietaj']);
  assert.deepEqual(KK.dostepneRodzaje({ uloz: [], wiekszosc: [], kto: [] }, 5).sort(), ['refleks', 'zapamietaj']);
  const widziane = { 2: new Set(), 3: new Set() };
  for (const n of [2, 3]) {
    for (let seed = 1; seed <= 12; seed++) {
      const { gra } = nowaGra({ zestaw: zestaw(), konkurencje: TRESCI, seed });
      for (let i = 0; i < n; i++) gra.dolacz({ imie: 'G' + i });
      const r = [];
      for (let i = 0; i < 5; i++) r.push(gra._losujKonkurencje().rodzaj);
      for (const x of r) widziane[n].add(x);
      if (n === 3) assert.equal(new Set(r).size, 5, r.join()); // pełny obieg bez powtórzeń
    }
  }
  assert.ok(!widziane[2].has('kto'));
  assert.ok(widziane[2].has('zapamietaj'));
  assert.ok(widziane[3].has('kto') && widziane[3].has('zapamietaj'));
});

test('Kto: pisanie (oczyszczanie, pominięcie, offline), karty anonimowe, typy, +100 za trafienie, autor +50 za rozpoznanie', () => {
  const { gra, zegar, ids } = doRodzaju('kto', 4);
  const [a, b, c, d] = ids;
  assert.equal(gra.migawka(a).konkurencja.zdanie, null); // treść dopiero od startu gry
  dalejCzas(gra, zegar);
  assert.equal(gra.konk.etap, 'pisz');
  assert.equal(gra.migawka(a).konkurencja.zdanie, 'Na Wigilię najbardziej lubię…');
  assert.ok(gra.lektor.kwestie.includes('Dokończcie zdanie: Na Wigilię najbardziej lubię…'));
  // A pisze z HTML, linkiem i znakami sterującymi, B za długo, C pomija, D offline
  assert.ok(akcja(gra, a, { tekst: '  <b>pierogi</b>\u0007 z www.x.pl  ' }).zmiana);
  assert.equal(akcja(gra, a, { tekst: 'drugi raz' }).zmiana, false);
  assert.ok(akcja(gra, b, { tekst: 'x'.repeat(80) }).zmiana);
  assert.ok(akcja(gra, c, { pomin: true }).zmiana);
  assert.equal(gra.migawka(c).ja.konkurencja.mojTekst, null);
  gra.rozlacz(d);
  // wszyscy online zagrali → karty (2 wpisy), pierwsza karta w typowaniu
  assert.equal(gra.konk.etap, 'typuj');
  assert.equal(gra.konk.karty.length, 2);
  assert.equal(gra.konk.pisanie.get(a).odp, 'b pierogi /b z');
  assert.equal(gra.konk.pisanie.get(b).odp.length, K.MAX_KTO);
  // tajność: autor karty nigdzie w migawce w trakcie typowania (poza ja.mojaKarta autora)
  const karta1 = gra.konk.karty[0];
  const inny = karta1.autor === a ? b : a;
  const mk = gra.migawka(c);
  assert.equal(mk.konkurencja.karta.autor, null);
  assert.equal(mk.konkurencja.karta.typy, null);
  assert.equal(mk.konkurencja.karta.nr, 1);
  assert.equal(mk.konkurencja.karta.z, 2);
  assert.deepEqual(mk.konkurencja.kandydaci, ids);
  assert.ok(!JSON.stringify(mk.konkurencja).includes('"autor":"'));
  assert.equal(gra.migawka(karta1.autor).ja.konkurencja.mojaKarta, true);
  assert.equal(gra.migawka(inny).ja.konkurencja.mojaKarta, false);
  // typy: siebie nie można; spóźniony krok odrzucony; autor typuje dla niepoznaki (bez punktów)
  assert.equal(akcja(gra, c, { na: c }).zmiana, false);
  assert.equal(gra.akcja(c, { t: 'konkurencja', k: gra.konk.nr, krok: gra.konk.krok - 1, na: karta1.autor }).zmiana, false);
  assert.ok(akcja(gra, c, { na: karta1.autor }).zmiana); // trafienie → C +100, autor +50
  assert.ok(akcja(gra, inny, { na: c }).zmiana);         // pudło → nic
  assert.equal(gra.konk.etap, 'typuj');                  // autor jeszcze nie „typował”
  assert.ok(akcja(gra, karta1.autor, { na: c }).zmiana); // niepoznaka
  assert.equal(gra.konk.etap, 'odslona');
  const odk = gra.migawka(c).konkurencja.karta;
  assert.equal(odk.autor, karta1.autor);
  assert.deepEqual(odk.typy.map((t) => [t.id, t.trafil]).sort(), [[c, true], [inny, false]].sort());
  // druga karta
  dalejCzas(gra, zegar);
  assert.equal(gra.konk.etap, 'typuj');
  const karta2 = gra.konk.karty[1];
  assert.equal(karta2.autor, inny);
  akcja(gra, c, { na: d });               // pudło (D offline, ale można go typować)
  akcja(gra, karta1.autor, { na: inny }); // trafienie → +100, autor (inny) +50
  akcja(gra, inny, { na: c });            // niepoznaka
  assert.equal(gra.konk.etap, 'odslona');
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'konkurencja_wynik');
  const P = K.PUNKTY;
  const oczek = new Map([[c, P.ktoTrafienie], [karta1.autor, P.ktoAutor + P.ktoTrafienie], [inny, P.ktoAutor], [d, 0]]);
  for (const [id, p] of oczek) assert.equal(pkt(gra, id), p, id);
  const w = gra.migawka(a).konkurencja.wynik;
  assert.deepEqual(w.podium.map((p) => [p.id, p.miejsce, p.punkty]),
    [[karta1.autor, 1, 150], [c, 2, 100], [inny, 3, 50]]);
  assert.deepEqual(w.wyniki.find((x) => x.id === c).rozbicie, { trafienia: 100 });
  assert.deepEqual(w.wyniki.find((x) => x.id === karta1.autor).rozbicie, { trafienia: 100, autor: 50 });
  assert.equal(Gra.sumaRozbicia({ trafienia: 100, autor: 50 }), 150);
  assert.equal(w.wyniki.find((x) => x.id === karta1.autor).rozpoznali, 1);
  assert.equal(w.karty.length, 2);
  assert.ok(w.karty.every((x) => x.autor && Array.isArray(x.typy)));
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'ranking');
});

test('Kto: nikt nic nie napisał → od razu wynik bez punktów; typowanie kończy się po czasie', () => {
  const { gra, zegar, ids } = doRodzaju('kto', 3);
  dalejCzas(gra, zegar);
  dalejCzas(gra, zegar); // koniec pisania po czasie, bez wpisów
  assert.equal(gra.faza, 'konkurencja_wynik');
  assert.deepEqual(gra.konk.wynik.podium, []);
  assert.ok(ids.every((id) => pkt(gra, id) === 0));

  const g2 = doRodzaju('kto', 3, 2);
  dalejCzas(g2.gra, g2.zegar);
  akcja(g2.gra, g2.ids[0], { tekst: 'Karpia' });
  dalejCzas(g2.gra, g2.zegar);
  assert.equal(g2.gra.konk.etap, 'typuj');
  assert.equal(g2.gra.konk.karty.length, 1);
  dalejCzas(g2.gra, g2.zegar); // nikt nie typował
  assert.equal(g2.gra.konk.etap, 'odslona');
  dalejCzas(g2.gra, g2.zegar);
  assert.equal(g2.gra.faza, 'konkurencja_wynik');
  assert.ok(g2.ids.every((id) => pkt(g2.gra, id) === 0));
});

test('Zapamiętaj: siatka tajna w pytaniu, odpowiedź tajna do odsłony, 2 tury, trafienia + szybkość → 300/200/100', () => {
  const { gra, zegar, ids } = doRodzaju('zapamietaj', 4);
  const [a, b, c, d] = ids;
  dalejCzas(gra, zegar);
  assert.equal(gra.konk.etap, 'patrz');
  let m = gra.migawka(a).konkurencja;
  assert.equal(m.tura.siatka.length, 6);
  assert.equal(new Set(m.tura.siatka).size, 6);
  assert.equal(m.tura.opcje, null);
  assert.equal(m.tura.typ, null);
  assert.equal(akcja(gra, a, { nr: 0 }).zmiana, false); // w trakcie patrzenia nie można
  const t1 = gra.konk.tury[0];
  dalejCzas(gra, zegar);
  assert.equal(gra.konk.etap, 'pytanie');
  m = gra.migawka(a).konkurencja;
  assert.equal(m.tura.siatka, null);
  assert.equal(m.tura.dobra, null);
  assert.equal(m.tura.opcje.length, 4);
  assert.equal(gra.lektor.kwestie[0], LT.kwestiaZapamietaj(t1.typ, t1.pozycja));
  const dobra1 = t1.typ === 'nie' ? t1.opcje.find((e) => !t1.siatka.includes(e)) : t1.siatka[t1.pozycja];
  assert.equal(t1.opcje[t1.poprawna], dobra1);
  const zla1 = (t1.poprawna + 1) % 4;
  const s1 = zegar.t;
  zegar.t = s1 + 2000; akcja(gra, a, { nr: t1.poprawna });
  zegar.t = s1 + 1000; akcja(gra, b, { nr: t1.poprawna });
  zegar.t = s1 + 1500; akcja(gra, c, { nr: zla1 });
  gra.rozlacz(d); // offline nie blokuje
  assert.equal(gra.konk.etap, 'odslona');
  m = gra.migawka(a).konkurencja;
  assert.equal(m.tura.dobra, t1.poprawna);
  assert.equal(m.tura.siatka.length, 6);
  assert.equal(m.tura.odpowiedzi.find((x) => x.id === c).dobrze, false);
  dalejCzas(gra, zegar);
  assert.equal(gra.konk.etap, 'patrz');
  const t2 = gra.konk.tury[1];
  assert.notEqual(t2.typ, t1.typ);
  dalejCzas(gra, zegar);
  const s2 = zegar.t;
  zegar.t = s2 + 3000; akcja(gra, a, { nr: t2.poprawna });
  zegar.t = s2 + 4000; akcja(gra, b, { nr: t2.poprawna });
  zegar.t = s2 + 500; akcja(gra, c, { nr: t2.poprawna });
  assert.equal(gra.konk.etap, 'odslona');
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'konkurencja_wynik');
  // A: 2 trafienia 5,0 s; B: 2 trafienia 5,0 s → remis 1. miejsca; C: 1 trafienie → 3.
  const w = gra.konk.wynik;
  assert.deepEqual(w.podium.map((p) => [p.id, p.miejsce, p.punkty, p.trafione]), [[a, 1, 300, 2], [b, 1, 300, 2], [c, 3, 100, 1]]);
  assert.deepEqual(ids.map((id) => pkt(gra, id)), [300, 300, 100, 0]);
  const wa = gra.migawka(a).konkurencja.wynik.wyniki.find((x) => x.id === a);
  assert.deepEqual(wa.odp, [t1.poprawna, t2.poprawna]);
  assert.equal(gra.migawka(a).konkurencja.wynik.tury.length, 2);
});

test('pauza: w pisaniu, w typowaniu, na siatce i w pytaniu Zapamiętaj czas stoi, akcje odrzucone, terminy przesunięte', () => {
  const { gra, zegar, ids } = doRodzaju('kto', 3);
  dalejCzas(gra, zegar);
  assert.equal(gra.konk.etap, 'pisz');
  const koniec = gra.koniecFazy;
  assert.ok(gra.akcja('tv', { t: 'pauza' }).zmiana);
  assert.equal(akcja(gra, ids[0], { tekst: 'w pauzie' }).zmiana, false);
  zegar.t += 60000; gra.tick();
  assert.equal(gra.konk.etap, 'pisz');
  gra.akcja('tv', { t: 'wznow' });
  zegar.t += 3000; gra.tick();
  assert.equal(gra.pauza, null);
  assert.equal(gra.koniecFazy, koniec + 63000);
  assert.ok(akcja(gra, ids[0], { tekst: 'po pauzie' }).zmiana);
  // typowanie: pauza zatrzymuje kartę, typ w pauzie odrzucony, po wznowieniu przyjęty
  assert.ok(akcja(gra, ids[1], { tekst: 'drugi' }).zmiana);
  assert.ok(akcja(gra, ids[2], { pomin: true }).zmiana);
  assert.equal(gra.konk.etap, 'typuj');
  const autor = gra.konk.karty[0].autor;
  const typer = ids.find((id) => id !== autor);
  const koniecT = gra.koniecFazy;
  gra.akcja('tv', { t: 'pauza' });
  assert.equal(akcja(gra, typer, { na: autor }).zmiana, false);
  zegar.t += 40000; gra.tick();
  assert.equal(gra.konk.etap, 'typuj');
  gra.akcja('tv', { t: 'wznow' });
  zegar.t += 3000; gra.tick();
  assert.equal(gra.koniecFazy, koniecT + 43000);
  assert.ok(akcja(gra, typer, { na: autor }).zmiana);

  const z = doRodzaju('zapamietaj', 3);
  dalejCzas(z.gra, z.zegar);
  assert.equal(z.gra.konk.etap, 'patrz');
  z.gra.akcja('tv', { t: 'pauza' });
  z.zegar.t += 20000; z.gra.tick();
  assert.equal(z.gra.konk.etap, 'patrz');
  z.gra.akcja('tv', { t: 'wznow' });
  z.zegar.t += 3000; z.gra.tick();
  assert.equal(z.gra.konk.etap, 'patrz');
  dalejCzas(z.gra, z.zegar);
  assert.equal(z.gra.konk.etap, 'pytanie');
  const p0 = z.zegar.t;
  // telefon pokazał pytanie, potem pauza 30 s: odpowiedź po wznowieniu liczona bez pauzy
  assert.ok(z.gra.akcja(z.ids[0], { t: 'konkurencja', k: z.gra.konk.nr, krok: z.gra.konk.krok, pokazano: true }).zmiana);
  z.zegar.t = p0 + 1000;
  z.gra.akcja('tv', { t: 'pauza' });
  z.zegar.t += 30000; z.gra.tick();
  assert.equal(z.gra.konk.etap, 'pytanie');
  z.gra.akcja('tv', { t: 'wznow' });
  z.zegar.t += 3000; z.gra.tick();
  z.zegar.t += 1000;
  const t = z.gra.konk.tury[0];
  assert.ok(akcja(z.gra, z.ids[0], { nr: t.poprawna }).zmiana);
  assert.equal(t.akcje.get(z.ids[0]).czasMs, 2000);
});

test('treści z repo: kto.json, lektor ma kwestie zdań i pytań Zapamiętaj; pula obrazków bez powtórzeń', () => {
  const kat = KK.wczytajKatalog();
  assert.deepEqual(kat.bledy, []);
  assert.ok(kat.kto.length >= 15);
  assert.ok(kat.kto.every((x) => x.zdanie.length <= KK.MAX_ZDANIE));
  assert.ok(KK.sprawdzKonkurencje({ rodzaj: 'kto', zdania: ['ok…', ''] }).bledy.length);
  const kw = LT.kwestieKonkurencji(kat);
  assert.ok(kw.includes('Dokończcie zdanie: ' + kat.kto[0].zdanie));
  const stale = LT.wszystkieStale();
  assert.ok(stale.includes('Którego nie było?'));
  for (let i = 0; i < 6; i++) assert.ok(stale.includes(LT.kwestiaZapamietaj('pozycja', i)));
  assert.equal(new Set(K.ZAPAMIETAJ.emoji).size, K.ZAPAMIETAJ.emoji.length);
  assert.ok(K.ZAPAMIETAJ.emoji.length >= 50);
});
