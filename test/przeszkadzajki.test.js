'use strict';
// (007, 010, 012) Pułapki (w kodzie „przeszkadzajki”): wybór ofiary przed każdym pytaniem, losowanie przy odsłonięciu,
// tajność, limit, Tarcza raz na grę, plansza ataków, brak w finale.

const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../shared/konfig');
const LT = require('../shared/lektor-teksty');
const { nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor } = require('./pomoc');

const ATAKI = Object.keys(K.PRZESZKADZAJKI).filter((r) => !K.PRZESZKADZAJKI[r].obronna);

function zestawWybor() {
  const p = [];
  for (const k of ['A', 'B', 'C', 'D']) for (let i = 0; i < 5; i++) p.push(wybor(k, i, i % 4, 4, (i % 3) + 1));
  return zestawZ(p);
}

function graN(imiona, seed) {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor(), seed });
  const ids = imiona.map((imie, i) => gra.dolacz({ imie, awatar: K.AWATARY[i % K.AWATARY.length] }).id);
  gra.akcja('tv', { t: 'start' });
  return { gra, zegar, ids };
}
function gra3() {
  const { gra, zegar, ids: [a, b, c] } = graN(['Ala', 'Bartek', 'Celina']);
  return { gra, zegar, a, b, c };
}
const G = (gra, id) => gra.gracze.find((g) => g.id === id);
const rzut = (gra, od, cel) => gra.akcja(od, { t: 'rzut', cel });
const tarcza = (gra, od) => gra.akcja(od, { t: 'tarcza' });
// Losowanie ustalone z góry: { id rzucającego: rodzaj }.
const ustalLosy = (gra, losy) => { gra._losujPulapke = (od) => losy[od]; };
const tarczeJawne = (m) => Object.fromEntries(m.gracze.map((g) => [g.id, g.tarcza]));
// Przejdź przez bieżące pytanie (wszyscy odpowiadają) do następnego wyboru/pytania.
function nastepnePytanie(gra, zegar) {
  idzDoFazy(gra, zegar, 'odpowiedz');
  for (const g of gra.gracze) gra.akcja(g.id, { t: 'odpowiedz', nr: 0 });
  dalejCzas(gra, zegar);
}

test('rzut przed każdym pytaniem rundy: kategoria → wybór (8 s) → ataki → pytanie, 12 razy w grze', () => {
  const { gra, zegar, a, b } = gra3();
  idzDoFazy(gra, zegar, 'kategoria');
  let wybory = 0;
  for (let i = 0; i < 200 && gra.faza !== 'zaklad'; i++) {
    dalejCzas(gra, zegar);
    if (gra.faza !== 'przeszkadzajki') continue;
    wybory++;
    assert.equal(gra.dlugoscFazy, 8000);
    const m = gra.migawka('tv');
    assert.equal(m.pytanieNr, (wybory - 1) % 4 + 1);
    assert.equal(m.runda.nr, Math.ceil(wybory / 4));
    assert.equal(rzut(gra, a, b).zmiana, true, 'rzut nr ' + wybory);
    dalejCzas(gra, zegar);
    assert.equal(gra.faza, 'ataki');
    dalejCzas(gra, zegar);
    assert.equal(gra.faza, 'pytanie');
    assert.equal(gra.migawka('tv').pytanieNr, m.pytanieNr);
  }
  assert.equal(wybory, K.RUNDY * K.PYTAN_W_RUNDZIE);
});

test('losowanie: na ofiarę nie lecą dwie takie same, gracz nie losuje dwa razy z rzędu tej samej, wypada każda', () => {
  const ile = Object.fromEntries(ATAKI.map((r) => [r, 0]));
  for (let seed = 1; seed <= 40; seed++) {
    const { gra, zegar, ids } = graN(['A', 'B', 'C', 'D', 'E', 'F'], seed);
    const ostatnia = {};
    for (let i = 0; i < 300 && gra.faza !== 'zaklad'; i++) {
      if (gra.faza === 'przeszkadzajki') {
        // po dwóch na każdą ofiarę; co trzecie pytanie co drugi gracz nie rzuca — „z rzędu” liczy się między rzutami
        ids.forEach((id, j) => {
          if ((gra.pytanieNr + j) % 3 === 0 && j % 2) return;
          const cel = ids[(j < 2 ? 2 : j < 4 ? 4 : 0) + gra.pytanieNr % 2];
          assert.equal(rzut(gra, id, cel).zmiana, true);
        });
      }
      if (gra.faza === 'ataki') {
        const naCel = {};
        for (const r of gra.rzuty) {
          assert.ok(ATAKI.includes(r.rodzaj), 'losowane są tylko ataki: ' + r.rodzaj);
          assert.notEqual(r.rodzaj, ostatnia[r.od], 'powtórka u tego samego gracza');
          ostatnia[r.od] = r.rodzaj;
          naCel[r.cel] = naCel[r.cel] || new Set();
          assert.ok(!naCel[r.cel].has(r.rodzaj), 'dwie takie same na jednej ofierze');
          naCel[r.cel].add(r.rodzaj);
          ile[r.rodzaj]++;
        }
      }
      dalejCzas(gra, zegar);
    }
  }
  const suma = Object.values(ile).reduce((x, y) => x + y, 0);
  // (015) równe wagi: każda pułapka ok. 1/N rzutów (wykluczenia trochę spłaszczają rozkład)
  const udzial = 1 / ATAKI.length;
  for (const r of ATAKI) assert.ok(ile[r] > suma * udzial * 0.72 && ile[r] < suma * udzial * 1.28, `${r}: ${ile[r]} z ${suma}`);
});

test('losowanie idzie przez wstrzyknięty rng i wagi z konfigu', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra.losuj = () => 0;
  rzut(gra, a, b);
  rzut(gra, c, b);
  gra.akcja('tv', { t: 'dalej' });
  assert.deepEqual(gra.rzuty.map((r) => r.rodzaj), [ATAKI[0], ATAKI[1]], 'najniższy los = pierwsza dozwolona');
  nastepnePytanie(gra, zegar);
  gra.losuj = () => 0.999999;
  rzut(gra, a, b);
  gra.akcja('tv', { t: 'dalej' });
  assert.equal(gra.rzuty[0].rodzaj, ATAKI[ATAKI.length - 1]);
});

test('pomijanie: mniej niż 2 graczy online → od razu pytanie; bez decyzji nie ma planszy ataków', () => {
  const { gra, zegar, b, c } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'pytanie', 'nikt nie rzucił → bez planszy');
  gra.rozlacz(b);
  nastepnePytanie(gra, zegar);
  assert.equal(gra.faza, 'przeszkadzajki', '2 online: wybór jest');
  gra.rozlacz(c);
  nastepnePytanie(gra, zegar);
  assert.equal(gra.faza, 'pytanie', '1 online: wybór pominięty');

  const solo = graN(['Sam']);
  for (let i = 0; i < 300 && solo.gra.faza !== 'koniec'; i++) {
    dalejCzas(solo.gra, solo.zegar);
    assert.ok(!['przeszkadzajki', 'ataki'].includes(solo.gra.faza), 'solo bez pułapek');
  }
});

test('2 graczy: rzucają w siebie nawzajem, wybór kończy się po obu decyzjach', () => {
  const { gra, zegar, ids: [a, b] } = graN(['Ala', 'Bartek']);
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  assert.equal(rzut(gra, a, b).zmiana, true);
  assert.equal(rzut(gra, b, a).zmiana, true);
  assert.equal(gra.koniecFazy, zegar.t + K.CZASY.poDecyzjach);
  dalejCzas(gra, zegar);
  assert.deepEqual(gra.rzuty.map((r) => [r.od, r.cel]), [[a, b], [b, a]]);
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.equal(gra.migawka(a).ja.przeszkadzajki.length, 1);
  assert.equal(gra.migawka(b).ja.przeszkadzajki.length, 1);
});

test('tajemnica pytania: przed fazą pytanie migawka nie ma treści, numeru ani odpowiedzi', () => {
  const { gra, zegar, a, b } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  const q = gra.nastepne;
  const sprawdz = () => {
    for (const m of [gra.migawka('tv'), gra.migawka(a), gra.migawka(b)]) {
      assert.equal(m.pytanie, null);
      assert.equal(m.nrWGrze, 0);
      const s = JSON.stringify(m);
      assert.ok(!s.includes(q.pytanie) && !q.odpowiedzi.some((o) => s.includes(o)), 'treść pytania wycieka w ' + gra.faza);
    }
  };
  sprawdz();
  rzut(gra, a, b);
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'ataki');
  sprawdz();
  dalejCzas(gra, zegar);
  assert.equal(gra.migawka('tv').pytanie.tresc, q.pytanie);
});

test('rzut: tylko w fazie wyboru, jedna decyzja na pytanie, nie w siebie, dobry cel', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'kategoria');
  assert.equal(rzut(gra, a, b).zmiana, false, 'przed wyborem');
  assert.equal(tarcza(gra, a).zmiana, false);
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  for (const zly of [a, 'g999', undefined, null, 5, {}]) assert.equal(rzut(gra, a, zly).zmiana, false, 'zły cel ' + zly);
  assert.equal(rzut(gra, a, b).zmiana, true);
  assert.equal(rzut(gra, a, c).zmiana, false, 'drugi rzut w tym samym pytaniu');
  assert.equal(tarcza(gra, a).zmiana, false, 'Tarcza po rzucie');
  assert.equal(G(gra, a).tarcza, true, 'odrzucona Tarcza nie przepada');
  for (const faza of ['ataki', 'pytanie', 'odpowiedz']) {
    idzDoFazy(gra, zegar, faza);
    assert.equal(rzut(gra, b, c).zmiana, false, 'nie można rzucać w fazie ' + faza);
    assert.equal(tarcza(gra, b).zmiana, false, 'ani podnieść Tarczy w fazie ' + faza);
    const r = gra.migawka('tv').rzuty;
    assert.equal(r.length, 1);
    assert.ok(r[0].od === a && r[0].cel === b && ATAKI.includes(r[0].rodzaj) && r[0].zablokowane === false, 'rzut widoczny w ' + faza);
  }
  nastepnePytanie(gra, zegar);
  assert.equal(gra.faza, 'przeszkadzajki');
  assert.equal(gra.rzuty.length, 0, 'rzuty z poprzedniego pytania znikają');
  assert.equal(rzut(gra, a, c).zmiana, true);
});

test('wcześniejszy koniec: 1 s po decyzjach wszystkich online; offline nie blokuje, nowy gracz tak', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  const plan = gra.koniecFazy;
  zegar.t += 2000;
  rzut(gra, a, c);
  tarcza(gra, c);
  assert.equal(gra.koniecFazy, plan, 'b jeszcze myśli');
  gra.rozlacz(b);
  assert.equal(gra.koniecFazy, zegar.t + K.CZASY.poDecyzjach, 'b offline nie blokuje');
  zegar.t += 100;
  gra.tick();
  assert.equal(gra.koniecFazy, zegar.t - 100 + K.CZASY.poDecyzjach, 'kolejne ticki nie odsuwają końca');
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'ataki');
  // wszyscy offline: nie skracamy (wygaszone telefony mogą wrócić)
  const d = gra3();
  idzDoFazy(d.gra, d.zegar, 'przeszkadzajki');
  const p2 = d.gra.koniecFazy;
  for (const id of [d.a, d.b, d.c]) d.gra.rozlacz(id);
  d.gra.tick();
  assert.equal(d.gra.koniecFazy, p2);
});

test('offline: można w niego rzucić', () => {
  const { gra, zegar, a, b } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra.rozlacz(b);
  assert.equal(rzut(gra, a, b).zmiana, true);
});

test('tajność do odsłonięcia: pułapka jeszcze niewylosowana, nikt nie widzi rzutów ani podniesionej Tarczy', () => {
  const { gra, zegar, ids: [a, b, c, d] } = graN(['Ala', 'Bartek', 'Celina', 'Darek']);
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  rzut(gra, a, b);
  tarcza(gra, b);
  for (const m of [gra.migawka('tv'), gra.migawka(c), gra.migawka(d)]) {
    assert.deepEqual(m.rzuty, []);
    assert.deepEqual(m.gracze.map((g) => [g.id, g.zdecydowal, g.tarcza]), [[a, true, true], [b, true, true], [c, false, true], [d, false, true]],
      'widać tylko, kto zdecydował — podniesiona Tarcza wygląda jak niewykorzystana');
    if (m.ja) assert.deepEqual([m.ja.rzut, m.ja.tarczaTeraz, m.ja.pelneCele], [null, false, []]);
  }
  // rzucający zna tylko cel; także po stronie serwera pułapki jeszcze nie ma
  const mA = gra.migawka(a);
  assert.deepEqual(mA.ja.rzut, { cel: b }, 'własny rzut bez rodzaju i bez informacji o Tarczy');
  assert.equal(gra.rzuty[0].rodzaj, null);
  for (const m of [mA, gra.migawka(b), gra.migawka('tv')]) {
    const s = JSON.stringify(m);
    for (const r of [...ATAKI, 'zablokowane', 'ostatniaPulapka']) assert.ok(!s.includes(r), 'wyciek: ' + r);
  }
  const mB = gra.migawka(b);
  assert.deepEqual([mB.ja.rzut, mB.ja.tarczaTeraz], [null, true]);
  // odsłonięcie
  dalejCzas(gra, zegar);
  const m = gra.migawka('tv');
  assert.equal(m.faza, 'ataki');
  assert.ok(ATAKI.includes(m.rzuty[0].rodzaj));
  assert.deepEqual(m.rzuty.map((r) => [r.od, r.cel, r.zablokowane]), [[a, b, true], [b, b, false]]);
  assert.deepEqual(tarczeJawne(m), { [a]: true, [b]: false, [c]: true, [d]: true });
  assert.ok(!JSON.stringify(m).includes('ostatniaPulapka'));
  assert.deepEqual([gra.migawka(a).ja.rzut, gra.migawka(b).ja.tarczaTeraz], [null, false]);
});

test('limit: najwyżej 2 pułapki na gracza; pełny cel niedostępny, a ofiara o tym nie wie', () => {
  const { gra, zegar, ids: [ofiara, x, y, z] } = graN(['A', 'B', 'C', 'D']);
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  assert.equal(rzut(gra, x, ofiara).zmiana, true);
  assert.deepEqual(gra.migawka(z).ja.pelneCele, []);
  assert.equal(rzut(gra, y, ofiara).zmiana, true);
  assert.deepEqual(gra.migawka(z).ja.pelneCele, [ofiara]);
  assert.deepEqual(gra.migawka(ofiara).ja.pelneCele, [], 'ofiara nie dowiaduje się, że ją atakują');
  assert.deepEqual(gra.migawka(x).ja.pelneCele, [], 'po decyzji lista niepotrzebna');
  const trzeci = rzut(gra, z, ofiara);
  assert.equal(trzeci.zmiana, false, 'trzecia pułapka na tego samego gracza');
  assert.match(trzeci.blad, /komplet/);
  assert.equal(rzut(gra, z, x).zmiana, true, 'na innego gracza można');
});

test('plansza ataków: ok. 5 s przy 1–3 wpisach, najwyżej 8 s; Tarcza, która zadziałała, nie liczy się osobno', () => {
  const czas = (rzuty) => {
    const { gra, zegar, ids } = graN(Array.from({ length: 20 }, (_, i) => 'G' + i));
    idzDoFazy(gra, zegar, 'przeszkadzajki');
    for (const [od, cel] of rzuty) assert.equal((cel == null ? tarcza(gra, ids[od]) : rzut(gra, ids[od], ids[cel])).zmiana, true);
    dalejCzas(gra, zegar);
    assert.equal(gra.faza, 'ataki');
    const m = gra.migawka('tv');
    assert.equal(m.animacjaAtaku, 2000);
    return [gra.dlugoscFazy, m.krokAtaku];
  };
  assert.deepEqual(czas([[0, 1]]), [4600, 400]);
  assert.deepEqual(czas([[0, 1], [1], [2, 3]]), [5000, 400]);
  assert.deepEqual(czas([[0]]), [4600, 400], 'sama Tarcza też jest pokazana');
  assert.deepEqual(czas([[0, 1], [2, 3], [4, 5]]), [5400, 400]);
  assert.deepEqual(czas(Array.from({ length: 20 }, (_, i) => [i, (i + 1) % 20])), [8000, 179]);
});

test('plansza ataków z lektorem: pauza po kwestii, ale razem nigdy dłużej niż 8 s', () => {
  const start = () => {
    const x = gra3();
    idzDoFazy(x.gra, x.zegar, 'przeszkadzajki');
    x.gra.ustawEkrany(1);
    rzut(x.gra, x.a, x.b);
    x.gra.akcja('tv', { t: 'dalej' });
    assert.equal(x.gra.faza, 'ataki');
    return x;
  };
  const { gra, zegar } = start();
  const t0 = zegar.t;
  zegar.t += 2000;
  gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq });
  assert.equal(gra.koniecFazy, t0 + 2000 + K.PAUZA_PO_LEKTORZE);
  assert.equal(gra.koniecFazy - gra.dlugoscFazy, t0, 'początek fazy stoi — od niego liczą się animacje po odświeżeniu');
  const d = start();
  const t1 = d.zegar.t;
  d.zegar.t = t1 + 7000;
  d.gra.tick();
  assert.equal(d.gra.faza, 'ataki', 'TV jeszcze czyta');
  d.gra.akcja('tv', { t: 'lektor_koniec', seq: d.gra.lektor.seq });
  assert.equal(d.gra.koniecFazy, t1 + K.CZASY.atakiMax, 'spóźniony koniec czytania nie wydłuża ponad limit');
  const e = start(); // TV milczy
  e.zegar.t += K.CZASY.atakiMax;
  e.gra.tick();
  assert.equal(e.gra.faza, 'pytanie');
});

test('lektor: zapowiedź i komentarz ataków raz na rundę, Tarcza zawsze, gdy zadziała; wybór nie czeka na pauzę', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'kategoria');
  gra.ustawEkrany(1);
  const powiedz = () => gra.akcja('tv', { t: 'lektor_koniec', seq: gra.lektor.seq });
  const doWyboru = () => { for (let i = 0; i < 9 && gra.faza !== 'przeszkadzajki'; i++) gra.akcja('tv', { t: 'dalej' }); assert.equal(gra.faza, 'przeszkadzajki'); };
  const ataki = (fn) => { fn(); gra.akcja('tv', { t: 'dalej' }); assert.equal(gra.faza, 'ataki'); return gra.lektor.kwestie; };
  doWyboru();
  assert.ok(LT.STALE.wyborPrzeszkadzajek.includes(gra.lektor.kwestie[0]));
  // wszyscy zdecydowali, zanim TV doczytał zapowiedź: nie ucinamy jej, ale i bez pauzy 3,5 s
  const plan = gra.koniecFazy;
  zegar.t += 1000;
  rzut(gra, a, b); rzut(gra, b, c); rzut(gra, c, a);
  assert.equal(gra.koniecFazy, plan, 'TV jeszcze czyta zapowiedź');
  zegar.t += 1000;
  assert.equal(powiedz().zmiana, true);
  assert.equal(gra.koniecFazy, zegar.t + K.CZASY.poDecyzjach);
  let k = ataki(() => {});
  assert.equal(k.length, 1);
  assert.ok(LT.STALE.przeszkadzajki.includes(k[0]), 'pierwsza plansza rundy: komentarz');
  gra.akcja('tv', { t: 'dalej' });
  // drugie pytanie: cisza przy wyborze i na planszy
  doWyboru();
  assert.deepEqual(gra.lektor.kwestie, []);
  assert.deepEqual(ataki(() => rzut(gra, a, b)), []);
  // trzecie: zadziałała Tarcza → jedno zdanie, mimo drugiego, trafionego rzutu
  gra.akcja('tv', { t: 'dalej' });
  doWyboru();
  k = ataki(() => { rzut(gra, a, b); tarcza(gra, b); rzut(gra, c, a); });
  assert.equal(k.length, 1);
  assert.ok(LT.STALE.tarcza.includes(k[0]));
  // czwarte: Tarcza, która nic nie zablokowała → cisza
  gra.akcja('tv', { t: 'dalej' });
  doWyboru();
  assert.deepEqual(ataki(() => tarcza(gra, a)), []);
  // nowa runda: zapowiedź i komentarz wracają
  gra.akcja('tv', { t: 'dalej' });
  doWyboru();
  assert.equal(gra.rundaNr, 2);
  assert.ok(LT.STALE.wyborPrzeszkadzajek.includes(gra.lektor.kwestie[0]));
  assert.ok(LT.STALE.przeszkadzajki.includes(ataki(() => rzut(gra, a, b))[0]));
  // milczące TV: wybór trwa najwyżej 8 s
  const d = gra3();
  d.gra.ustawEkrany(1);
  for (let i = 0; i < 2; i++) d.gra.akcja('tv', { t: 'dalej' });
  d.zegar.t += K.CZASY.przeszkadzajki;
  d.gra.tick();
  assert.equal(d.gra.faza, 'pytanie');
});

test('teksty lektora nie mówią o kartach ani „przeszkadzajkach”', () => {
  for (const k of LT.wszystkieStale()) assert.ok(!/przeszkadzajk|\bkart|na później/i.test(k), k);
});

test('ofiara ma efekty dopiero w fazie odpowiedz; ślimak zabiera bonus za szybkość', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  ustalLosy(gra, { [a]: 'slimak', [c]: 'lustro' });
  rzut(gra, a, b);
  rzut(gra, c, b);
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'ataki');
  dalejCzas(gra, zegar);
  assert.deepEqual(gra.migawka(b).ja.przeszkadzajki, [], 'w fazie pytanie jeszcze nie działa');
  const seq = gra.lektor.seq;
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'odpowiedz');
  assert.equal(gra.lektor.seq, seq, 'przy odpowiedzi lektor już nie komentuje');
  const p = gra.migawka(b).ja.przeszkadzajki;
  assert.deepEqual(p.map((x) => [x.rodzaj, x.od]), [['slimak', a], ['lustro', c]]);
  assert.equal(p[0].ms, K.CZASY.slimak);
  assert.deepEqual(gra.migawka(a).ja.przeszkadzajki, [], 'rzucający nie ma efektów');
  // a i b odpowiadają natychmiast i poprawnie: b (ślimak) dostaje czas ≥ 2 s
  const pop = gra.pytanieAkt.poprawna;
  gra.akcja(a, { t: 'odpowiedz', nr: pop, czasMs: 0 });
  gra.akcja(b, { t: 'odpowiedz', nr: pop, czasMs: 0 });
  gra.akcja(c, { t: 'odpowiedz', nr: pop });
  const w = gra.odkrycieStan.wyniki;
  assert.equal(w.find((x) => x.id === a).czasMs, 0);
  assert.equal(w.find((x) => x.id === b).czasMs, K.CZASY.slimak);
  assert.ok(G(gra, b).punkty < G(gra, a).punkty, 'ślimak zabrał część bonusu');
});

test('Tarcza: blokuje wszystkie pułapki w tym pytaniu — rzucone wcześniej i później', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  ustalLosy(gra, { [a]: 'mgla', [c]: 'karuzela' });
  assert.equal(rzut(gra, a, b).zmiana, true);
  assert.equal(tarcza(gra, b).zmiana, true);
  assert.equal(rzut(gra, b, a).zmiana, false, 'Tarcza jest zamiast rzutu');
  assert.equal(rzut(gra, c, b).zmiana, true, 'rzut w gracza z Tarczą jest przyjęty');
  dalejCzas(gra, zegar);
  assert.deepEqual(gra.migawka('tv').rzuty, [
    { od: a, cel: b, rodzaj: 'mgla', zablokowane: true },
    { od: b, cel: b, rodzaj: 'tarcza', zablokowane: false },
    { od: c, cel: b, rodzaj: 'karuzela', zablokowane: true },
  ]);
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.deepEqual(gra.migawka(b).ja.przeszkadzajki, [], 'nic nie działa na gracza z Tarczą');
});

test('Tarcza raz na grę: w kolejnych pytaniach i rundach nie wraca, wraca w nowej grze', () => {
  const { gra, zegar, a, b, c } = gra3();
  assert.equal(G(gra, b).tarcza, true, 'każdy zaczyna z Tarczą');
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  tarcza(gra, b);
  nastepnePytanie(gra, zegar);
  assert.equal(gra.faza, 'przeszkadzajki');
  assert.equal(tarcza(gra, b).zmiana, false, 'druga Tarcza odrzucona');
  assert.equal(rzut(gra, a, b).zmiana, true);
  assert.equal(rzut(gra, b, c).zmiana, true, 'bez Tarczy dalej można rzucać');
  dalejCzas(gra, zegar);
  assert.equal(gra.rzuty[0].zablokowane, false, 'stara Tarcza już nie chroni');
  idzDoFazy(gra, zegar, 'ranking');
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  assert.equal(gra.rundaNr, 2);
  assert.equal(tarcza(gra, b).zmiana, false, 'nowa runda nie oddaje Tarczy');
  assert.deepEqual(tarczeJawne(gra.migawka('tv')), { [a]: true, [b]: false, [c]: true });
  idzDoFazy(gra, zegar, 'koniec');
  gra.akcja('tv', { t: 'nowa_gra' });
  assert.deepEqual(gra.gracze.map((g) => [g.tarcza, g.ostatniaPulapka]), [[true, null], [true, null], [true, null]]);
  gra.akcja('tv', { t: 'start' });
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  assert.equal(tarcza(gra, b).zmiana, true);
});

test('reconnect i dołączenie w trakcie wyboru: powrót z własną decyzją; nowy gracz od razu rzuca i jest celem', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  const wroc = (id) => { const token = G(gra, id).token; gra.rozlacz(id); assert.equal(gra.dolacz({ token }).id, id); };
  rzut(gra, a, c);
  tarcza(gra, b);
  wroc(a);
  wroc(b);
  assert.deepEqual(gra.migawka(a).ja.rzut, { cel: c });
  assert.equal(rzut(gra, a, b).zmiana, false, 'powrót nie daje drugiego rzutu');
  assert.equal(gra.migawka(b).ja.tarczaTeraz, true);
  assert.equal(G(gra, b).tarcza, false, 'powrót nie oddaje Tarczy');
  const plan = gra.koniecFazy;
  const d = gra.dolacz({ imie: 'Darek' }).id;
  assert.equal(gra.migawka('tv').gracze.find((g) => g.id === d).tarcza, true, 'nowy gracz ma Tarczę');
  assert.equal(rzut(gra, c, d).zmiana, true, 'w nowego gracza można rzucić');
  assert.equal(gra.koniecFazy, plan, 'czekamy na nowego');
  assert.equal(rzut(gra, d, a).zmiana, true);
  assert.equal(gra.koniecFazy, zegar.t + K.CZASY.poDecyzjach);
});

test('dołączenie i powrót w trakcie planszy ataków: pełna plansza, czas fazy bez zmian, potem pytanie', () => {
  const { gra, zegar, a, b, c } = gra3();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  ustalLosy(gra, { [a]: 'mgla', [b]: 'lustro' });
  rzut(gra, a, c);
  rzut(gra, b, c);
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'ataki');
  const koniec = gra.koniecFazy;
  const token = G(gra, c).token;
  gra.rozlacz(c);
  assert.equal(gra.dolacz({ token }).id, c);
  const d = gra.dolacz({ imie: 'Darek' }).id;
  for (const id of [c, d]) {
    const m = gra.migawka(id);
    assert.equal(m.faza, 'ataki');
    assert.deepEqual(m.rzuty.map((r) => [r.od, r.cel, r.rodzaj]), [[a, c, 'mgla'], [b, c, 'lustro']]);
    assert.equal(m.pytanie, null);
  }
  assert.equal(rzut(gra, d, a).zmiana, false);
  assert.equal(gra.koniecFazy, koniec);
  dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'pytanie');
});

test('finał: bez pułapek (faza pominięta, rzut i Tarcza odrzucone)', () => {
  const { gra, zegar, a, b } = gra3();
  idzDoFazy(gra, zegar, 'zaklad');
  for (const faza of ['zaklad', 'pytanie', 'odpowiedz']) {
    idzDoFazy(gra, zegar, faza);
    assert.equal(rzut(gra, a, b).zmiana, false);
    assert.equal(tarcza(gra, a).zmiana, false);
    assert.deepEqual(gra.migawka('tv').rzuty, []);
    if (faza === 'zaklad') { dalejCzas(gra, zegar); assert.equal(gra.faza, 'pytanie', 'po zakładzie od razu pytanie'); assert.equal(gra.pytanieAkt.final, true); }
  }
});
