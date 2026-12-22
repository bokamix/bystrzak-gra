'use strict';

// (019) Pauza gry: TV albo VIP, zamraża wszystkie czasy, wznowienie z odliczaniem 3-2-1.
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../shared/konfig');
const { nowaGra, idzDoFazy, dalejCzas, zestawZ, wybor } = require('./pomoc');

const ODL = K.CZASY.odliczaniePauzy;

function zestawWybor() {
  const p = [];
  for (const k of ['A', 'B', 'C', 'D']) for (let i = 0; i < 5; i++) p.push(wybor(k, i, i % 4, 4, (i % 3) + 1));
  return zestawZ(p);
}
function start(n = 2, opcje = {}) {
  const zdarzenia = [];
  const { gra, zegar } = nowaGra(Object.assign({ zestaw: zestawWybor(), naZdarzenie: (typ, d) => zdarzenia.push([typ, d]) }, opcje));
  const g = [];
  for (let i = 0; i < n; i++) g.push(gra.dolacz({ imie: 'G' + i, awatar: K.AWATARY[i] }));
  gra.akcja('tv', { t: 'start' });
  return { gra, zegar, g, zdarzenia };
}
/** Pauza od `kto` na `ile` ms, potem wznowienie i odliczanie do końca. Zwraca łączną długość pauzy. */
function pauzuj(gra, zegar, ile, kto = 'tv', wznawia = kto) {
  assert.equal(gra.akcja(kto, { t: 'pauza' }).zmiana, true, 'pauza przyjęta');
  zegar.t += ile;
  assert.equal(gra.tick(), false);
  assert.equal(gra.akcja(wznawia, { t: 'wznow' }).zmiana, true, 'wznow przyjęte');
  zegar.t = gra.pauza.wznowienie - 1;
  gra.tick();
  assert.ok(gra.pauza, 'odliczanie jeszcze trwa');
  zegar.t += 1;
  assert.equal(gra.tick(), true);
  assert.equal(gra.pauza, null);
  return ile + ODL;
}
const pop = (gra) => gra.pytanieAkt.poprawna;

test('pauza w każdej fazie z czasem: faza stoi, koniec fazy przesuwa się o pauzę + odliczanie', () => {
  const { gra, zegar } = start(2);
  const sprawdzone = new Set();
  for (let i = 0; i < 300 && gra.faza !== 'koniec'; i++) {
    const faza = gra.faza;
    if (!sprawdzone.has(faza) && gra.koniecFazy != null) {
      sprawdzone.add(faza);
      zegar.t += 50;
      const koniec = gra.koniecFazy;
      const plan = gra.koniecPlan;
      gra.akcja('tv', { t: 'pauza' });
      zegar.t = koniec + 60000; // daleko po końcu fazy
      gra.tick();
      assert.equal(gra.faza, faza, 'faza stoi w pauzie: ' + faza);
      assert.equal(gra.akcja('tv', { t: 'dalej' }).zmiana, false, 'dalej w pauzie: ' + faza);
      gra.akcja('tv', { t: 'wznow' });
      const d = gra.pauza.wznowienie - gra.pauza.od;
      zegar.t = gra.pauza.wznowienie;
      gra.tick();
      assert.equal(gra.faza, faza, 'po wznowieniu ta sama faza: ' + faza);
      assert.equal(gra.koniecFazy, koniec + d, 'koniecFazy przesunięty: ' + faza);
      assert.equal(gra.koniecPlan, plan + d);
    }
    if (faza === 'odpowiedz') {
      for (const x of gra.gracze) gra.akcja(x.id, { t: 'odpowiedz', nr: 0 });
      continue;
    }
    if (faza === 'zaklad') for (const x of gra.gracze) gra.akcja(x.id, { t: 'zaklad', kwota: 0 });
    dalejCzas(gra, zegar);
  }
  for (const f of ['zaczynamy', 'kategoria', 'przeszkadzajki', 'pytanie', 'odpowiedz', 'odkrycie', 'ranking', 'zaklad']) {
    assert.ok(sprawdzone.has(f), 'sprawdzona faza ' + f);
  }
  assert.equal(gra.faza, 'koniec');
});

test('pauza na planszy ataków i w finale (odpowiedz) też działa', () => {
  const { gra, zegar, g: [a, b] } = start(2);
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra.akcja(a.id, { t: 'rzut', cel: b.id });
  gra.akcja(b.id, { t: 'rzut', cel: a.id });
  idzDoFazy(gra, zegar, 'ataki');
  const k = gra.koniecFazy;
  const d = pauzuj(gra, zegar, 5000);
  assert.equal(gra.faza, 'ataki');
  assert.equal(gra.koniecFazy, k + d);
  // finał
  idzDoFazy(gra, zegar, 'zaklad');
  for (const x of gra.gracze) gra.akcja(x.id, { t: 'zaklad', kwota: 0 });
  idzDoFazy(gra, zegar, 'odpowiedz');
  assert.ok(gra.pytanieAkt.final);
  zegar.t += 300;
  gra.akcja(a.id, { t: 'pokazano', nr: gra.nrWGrze });
  const kf = gra.koniecFazy;
  const termin = gra._terminGracza(a.id);
  const d2 = pauzuj(gra, zegar, 9000, a.id);
  assert.equal(gra.faza, 'odpowiedz');
  assert.equal(gra.koniecFazy, kf + d2);
  assert.equal(gra._terminGracza(a.id), termin + d2);
});

test('własne terminy graczy i start odpowiedzi przesuwają się o długość pauzy', () => {
  const { gra, zegar, g: [a, b] } = start(2);
  idzDoFazy(gra, zegar, 'odpowiedz');
  const t0 = zegar.t;
  zegar.t = t0 + 1000;
  gra.akcja(a.id, { t: 'pokazano', nr: gra.nrWGrze });
  const terminA = gra._terminGracza(a.id);
  const terminB = gra._terminGracza(b.id);
  const d = pauzuj(gra, zegar, 20000, a.id); // a = VIP (pierwszy gracz)
  assert.equal(gra.startOdpowiedzi, t0 + d);
  assert.equal(gra.pokazano.get(a.id), t0 + 1000 + d);
  assert.equal(gra._terminGracza(a.id), terminA + d);
  assert.equal(gra._terminGracza(b.id), terminB + d);
  assert.equal(gra.migawka(a.id).ja.koniecOdpowiedzi, terminA + d);
  assert.equal(gra.migawka(a.id).pauzaMs, d);
});

test('punkty za szybkość bez czasu pauzy: te same co w grze bez pauzy', () => {
  function graj(zPauza) {
    const { gra, zegar, g: [a, b] } = start(2);
    idzDoFazy(gra, zegar, 'odpowiedz');
    const nr = gra.nrWGrze;
    gra.akcja(a.id, { t: 'pokazano', nr });
    gra.akcja(b.id, { t: 'pokazano', nr });
    zegar.t += 2000;
    let d = 0;
    if (zPauza) d = pauzuj(gra, zegar, 45000);
    zegar.t += 2000;
    // telefon odejmuje pauzę od swojego pomiaru (przyrost stan.pauzaMs) → 4000
    assert.equal(gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra), czasMs: 4000 }).zmiana, true);
    assert.equal(gra.akcja(b.id, { t: 'odpowiedz', nr: pop(gra) }).zmiana, true); // bez czasMs: czas serwera
    const w = (id) => gra.odkrycieStan.wyniki.find((x) => x.id === id);
    return { a: w(a.id), b: w(b.id), d };
  }
  const bez = graj(false);
  const z = graj(true);
  assert.ok(z.d > 40000);
  assert.equal(z.a.czasMs, 4000);
  assert.equal(z.b.czasMs, 4000);
  assert.equal(z.a.punkty, bez.a.punkty);
  assert.equal(z.b.punkty, bez.b.punkty);
  assert.ok(z.a.punkty > K.PUNKTY.wyborBaza);
});

test('odpowiedź, rzut, joker, zakład i wybór kategorii w pauzie i w odliczaniu są odrzucane', () => {
  const { gra, zegar, g: [a, b] } = start(2);
  idzDoFazy(gra, zegar, 'kategoria');
  gra.akcja('tv', { t: 'pauza' });
  const wyb = gra.kategoriaStan.wybierajacy;
  assert.equal(gra.akcja(wyb, { t: 'kategoria', nr: 0 }).blad, 'Gra jest zatrzymana.');
  gra.akcja('tv', { t: 'wznow' });
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra.akcja('tv', { t: 'pauza' });
  assert.equal(gra.akcja(a.id, { t: 'rzut', cel: b.id }).zmiana, false);
  assert.equal(gra.akcja(a.id, { t: 'tarcza' }).zmiana, false);
  gra.akcja('tv', { t: 'wznow' });
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja('tv', { t: 'pauza' });
  const odp = gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra) });
  assert.equal(odp.zmiana, false);
  assert.equal(odp.blad, 'Gra jest zatrzymana.');
  assert.equal(gra.akcja(a.id, { t: 'joker', rodzaj: 'polowa' }).zmiana, false);
  gra.akcja('tv', { t: 'wznow' });
  zegar.t += 1000; // odliczanie trwa
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra) }).zmiana, false, 'w odliczaniu też nie');
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
  assert.equal(gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra) }).zmiana, true, 'po odliczaniu przyjęta');
});

test('uprawnienia: TV i VIP tak, inny gracz nie; VIP pauzuje, TV wznawia', () => {
  const { gra, zegar, g: [a, b] } = start(3);
  idzDoFazy(gra, zegar, 'kategoria');
  assert.equal(gra.vip, a.id);
  const r = gra.akcja(b.id, { t: 'pauza' });
  assert.equal(r.zmiana, false);
  assert.ok(r.blad);
  assert.equal(gra.pauza, null);
  assert.equal(gra.akcja(a.id, { t: 'pauza' }).zmiana, true);
  assert.equal(gra.migawka('tv').pauza.kto, a.id);
  assert.equal(gra.akcja(a.id, { t: 'pauza' }).zmiana, false, 'druga pauza nic nie zmienia');
  assert.equal(gra.akcja(b.id, { t: 'wznow' }).zmiana, false);
  assert.equal(gra.akcja('tv', { t: 'wznow' }).zmiana, true);
  assert.equal(gra.akcja(a.id, { t: 'wznow' }).zmiana, false, 'odliczanie już trwa');
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
  assert.equal(gra.pauza, null);
  assert.equal(gra.akcja('tv', { t: 'wznow' }).zmiana, false, 'bez pauzy nie ma czego wznawiać');
});

test('pauza w lobby i w końcu gry odrzucona', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestawWybor() });
  const a = gra.dolacz({ imie: 'A' });
  assert.equal(gra.akcja('tv', { t: 'pauza' }).zmiana, false);
  assert.equal(gra.akcja(a.id, { t: 'pauza' }).zmiana, false);
  assert.equal(gra.pauza, null);
  gra.akcja('tv', { t: 'start' });
  for (let i = 0; i < 300 && gra.faza !== 'koniec'; i++) dalejCzas(gra, zegar);
  assert.equal(gra.faza, 'koniec');
  assert.equal(gra.akcja('tv', { t: 'pauza' }).zmiana, false);
  assert.equal(gra.pauza, null);
});

test('pauza w trakcie odliczania wraca do pauzy z tym samym początkiem', () => {
  const { gra, zegar } = start(2);
  idzDoFazy(gra, zegar, 'kategoria');
  const k = gra.koniecFazy;
  gra.akcja('tv', { t: 'pauza' });
  const od = gra.pauza.od;
  zegar.t += 5000;
  gra.akcja('tv', { t: 'wznow' });
  zegar.t += 1000;
  assert.equal(gra.akcja('tv', { t: 'pauza' }).zmiana, true);
  assert.equal(gra.pauza.od, od);
  assert.equal(gra.pauza.wznowienie, null);
  zegar.t += 100000;
  gra.tick();
  assert.ok(gra.pauza, 'bez wznowienia stoi');
  gra.akcja('tv', { t: 'wznow' });
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
  assert.equal(gra.koniecFazy, k + (zegar.t - od));
  assert.equal(gra.faza, 'kategoria');
});

test('rozłączenie w pauzie nie kończy odpowiedzi ani wyboru pułapek; powrót gracza widzi pauzę', () => {
  const { gra, zegar, g: [a, b] } = start(2);
  idzDoFazy(gra, zegar, 'przeszkadzajki');
  gra.akcja(a.id, { t: 'rzut', cel: b.id });
  const k = gra.koniecFazy;
  gra.akcja('tv', { t: 'pauza' });
  gra.rozlacz(b.id); // a zdecydował; b offline → normalnie wybór kończyłby się za poDecyzjach
  gra.tick();
  assert.equal(gra.koniecFazy, k);
  const powrot = gra.dolacz({ token: b.token });
  assert.equal(powrot.nowy, false);
  const m = gra.migawka(b.id);
  assert.ok(m.pauza);
  assert.equal(m.pauza.kto, 'tv');
  assert.equal(m.faza, 'przeszkadzajki');
  pauzujDalej(gra, zegar);
  assert.equal(gra.faza, 'przeszkadzajki');
  assert.ok(gra.koniecFazy > k);
});

test('rozłączenie ostatniego bez odpowiedzi w pauzie nie kończy fazy odpowiedz', () => {
  const { gra, zegar, g: [a, b] } = start(2);
  idzDoFazy(gra, zegar, 'odpowiedz');
  gra.akcja(a.id, { t: 'odpowiedz', nr: pop(gra) });
  gra.akcja('tv', { t: 'pauza' });
  gra.rozlacz(b.id);
  gra.tick();
  assert.equal(gra.faza, 'odpowiedz');
  gra.dolacz({ token: gra.gracze.find((x) => x.id === b.id).token });
  assert.ok(gra.migawka(b.id).pauza);
  gra.akcja('tv', { t: 'wznow' });
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
  assert.equal(gra.faza, 'odpowiedz');
  assert.equal(gra.akcja(b.id, { t: 'odpowiedz', nr: pop(gra) }).zmiana, true);
  assert.equal(gra.faza, 'odkrycie');
});

test('lektor_koniec i pokazano w pauzie liczą się od startu pauzy', () => {
  const { gra, zegar, g: [a] } = start(2);
  idzDoFazy(gra, zegar, 'pytanie');
  gra.ustawEkrany(1);
  const seq = gra.lektor.seq;
  gra.akcja('tv', { t: 'pauza' });
  const od = gra.pauza.od;
  zegar.t += 10000;
  gra.akcja('tv', { t: 'lektor_koniec', seq });
  assert.equal(gra.lektorKoniec, od);
  gra.akcja('tv', { t: 'wznow' });
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
  const d = zegar.t - od;
  assert.equal(gra.lektorKoniec, od + d);
  // pokazano w pauzie
  gra.ustawEkrany(0);
  idzDoFazy(gra, zegar, 'odpowiedz');
  const t0 = zegar.t;
  zegar.t += 500;
  gra.akcja('tv', { t: 'pauza' });
  zegar.t += 7000;
  gra.akcja(a.id, { t: 'pokazano', nr: gra.nrWGrze });
  assert.equal(gra.pokazano.get(a.id), t0 + 500);
  const d2 = 7000 + ODL;
  pauzujDalej(gra, zegar);
  assert.equal(gra.pokazano.get(a.id), t0 + 500 + d2);
});
function pauzujDalej(gra, zegar) {
  gra.akcja('tv', { t: 'wznow' });
  zegar.t = gra.pauza.wznowienie;
  gra.tick();
}

test('log: zdarzenia pauza i wznow z kto i długością', () => {
  const { gra, zegar, g: [a], zdarzenia } = start(2);
  idzDoFazy(gra, zegar, 'kategoria');
  const d = pauzuj(gra, zegar, 12000, a.id, 'tv');
  const p = zdarzenia.find(([t]) => t === 'pauza');
  const w = zdarzenia.find(([t]) => t === 'wznow');
  assert.equal(p[1].kto, a.id);
  assert.equal(p[1].faza, 'kategoria');
  assert.equal(w[1].kto, 'tv');
  assert.equal(w[1].pauzowal, a.id);
  assert.equal(w[1].dlugosc, d);
});

test('tryb szybki skaluje odliczanie', () => {
  const { gra, zegar } = start(2, { szybko: true });
  idzDoFazy(gra, zegar, 'kategoria');
  gra.akcja('tv', { t: 'pauza' });
  gra.akcja('tv', { t: 'wznow' });
  assert.equal(gra.pauza.wznowienie - zegar.t, ODL / K.SZYBKO_DZIELNIK);
  assert.equal(gra.migawka('tv').pauza.odliczanie, ODL / K.SZYBKO_DZIELNIK);
});
