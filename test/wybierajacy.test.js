'use strict';
// (023) Kategorię wybiera wylosowany gracz (nie „ostatni”); bez obowiązkowej kategorii „Święta” w rundzie 1.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Gra } = require('../shared/silnik');
const { sprawdz } = require('../shared/pytania');
const { nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor } = require('./pomoc');

function zestaw(kat = ['A', 'B', 'C', 'D', 'E'], naKat = 6) {
  const p = [];
  for (const k of kat) for (let i = 0; i < naKat; i++) p.push(wybor(k, i, i % 4, 4, (i % 3) + 1));
  return zestawZ(p);
}

// Rozgrywa grę do końca; `odp(gra, g)` decyduje, czy gracz odpowiada trafnie. Zwraca wybierających w kolejnych rundach.
function rozegraj(gra, zegar, odp) {
  const wyb = [];
  let runda = 0;
  for (let i = 0; i < 1000 && gra.faza !== 'koniec'; i++) {
    if (gra.faza === 'kategoria' && gra.rundaNr !== runda) {
      runda = gra.rundaNr;
      wyb.push(gra.kategoriaStan.wybierajacy);
    }
    if (gra.faza === 'odpowiedz' && !gra.pytanieAkt.final) {
      for (const g of gra.gracze) {
        if (gra.odpowiedzi.has(g.id)) continue;
        const q = gra.pytanieAkt;
        gra.akcja(g.id, { t: 'odpowiedz', nr: odp(gra, g) ? q.poprawna : (q.poprawna + 1) % q.odpowiedzi.length });
      }
    }
    dalejCzas(gra, zegar);
  }
  return wyb;
}

test('023: wybierający w rundach 2+ nie zależy od punktów — lider też wybiera; nigdy dwa razy z rzędu', () => {
  let liderWybral = 0;
  let nieOstatniWybral = 0;
  const licznik = new Map();
  for (let seed = 1; seed <= 40; seed++) {
    const { gra, zegar } = nowaGra({ zestaw: zestaw(), seed });
    const gr = ['Ala', 'Bartek', 'Celina'].map((imie) => gra.dolacz({ imie }));
    gra.akcja('tv', { t: 'start' });
    // Ala zawsze trafia, reszta nigdy → Ala prowadzi od rundy 1, Bartek i Celina mają po 0.
    const wyb = [];
    let runda = 0;
    for (let i = 0; i < 1000 && gra.faza !== 'koniec'; i++) {
      if (gra.faza === 'kategoria' && gra.rundaNr !== runda) {
        runda = gra.rundaNr;
        const w = gra.kategoriaStan.wybierajacy;
        wyb.push(w);
        if (runda >= 2) {
          licznik.set(w, (licznik.get(w) || 0) + 1);
          const pkt = gra.gracze.map((g) => g.punkty);
          const g = gra.gracze.find((x) => x.id === w);
          if (g.punkty === Math.max(...pkt) && g.punkty > Math.min(...pkt)) liderWybral++;
          if (g.punkty > Math.min(...pkt)) nieOstatniWybral++;
        }
      }
      if (gra.faza === 'odpowiedz' && !gra.pytanieAkt.final) {
        for (const g of gr) {
          if (gra.odpowiedzi.has(g.id)) continue;
          const q = gra.pytanieAkt;
          gra.akcja(g.id, { t: 'odpowiedz', nr: g.id === gr[0].id ? q.poprawna : (q.poprawna + 1) % q.odpowiedzi.length });
        }
      }
      dalejCzas(gra, zegar);
    }
    assert.equal(gra.faza, 'koniec');
    assert.equal(wyb.length, 3);
    for (let r = 1; r < wyb.length; r++) assert.notEqual(wyb[r], wyb[r - 1], `seed ${seed}: ten sam dwa razy z rzędu`);
    // 3 rundy, 3 graczy → każdy wybiera dokładnie raz
    assert.equal(new Set(wyb).size, 3, `seed ${seed}: każdy z trójki wybiera raz`);
  }
  assert.ok(liderWybral > 0, 'lider też wybiera w rundach 2+');
  assert.ok(nieOstatniWybral > 0);
  // rozkład w rundach 2+: każdy z graczy wybierał (Ala = id lidera też)
  assert.equal(licznik.size, 3);
});

test('023: przy 2 graczach wybierający się zmieniają; przy 1 graczu zawsze on', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const { gra, zegar } = nowaGra({ zestaw: zestaw(), seed });
    gra.dolacz({ imie: 'Ala' });
    gra.dolacz({ imie: 'Bartek' });
    gra.akcja('tv', { t: 'start' });
    const wyb = rozegraj(gra, zegar, () => true);
    assert.equal(wyb.length, 3);
    assert.notEqual(wyb[0], wyb[1]);
    assert.notEqual(wyb[1], wyb[2]);
  }
  const { gra, zegar } = nowaGra({ zestaw: zestaw() });
  const a = gra.dolacz({ imie: 'Solo' });
  gra.akcja('tv', { t: 'start' });
  assert.deepEqual(rozegraj(gra, zegar, () => true), [a.id, a.id, a.id]);
});

test('023: kolejna gra w pokoju zaczyna losowanie wybierających od nowa', () => {
  const { gra, zegar } = nowaGra({ zestaw: zestaw(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], 8), seed: 3 });
  ['Ala', 'Bartek', 'Celina', 'Darek'].forEach((imie) => gra.dolacz({ imie }));
  gra.akcja('tv', { t: 'start' });
  const w1 = rozegraj(gra, zegar, () => true);
  assert.equal(new Set(w1).size, 3, 'w jednej grze 3 różne osoby (4 graczy)');
  assert.equal(gra.wybieraliKat.size, 3);
  gra.akcja('tv', { t: 'nowa_gra' });
  assert.equal(gra.wybieraliKat.size, 0, 'nowa gra czyści listę wybierających');
  assert.equal(gra.ostatniWybierajacy, null);
  gra.akcja('tv', { t: 'start' });
  const w2 = rozegraj(gra, zegar, () => true);
  assert.equal(new Set(w2).size, 3);
});

test('023: runda 1 z wyborem, także gdy zestaw ma dawne pole pierwszaKategoria', () => {
  const z = zestaw(['Święta', 'A', 'B', 'C']);
  z.pierwszaKategoria = 'Święta';
  const w = sprawdz(z);
  assert.deepEqual(w.bledy, []);
  assert.equal(w.zestaw.pierwszaKategoria, undefined, 'pole ignorowane');
  assert.equal(sprawdz(Object.assign(zestaw(), { pierwszaKategoria: 5 })).bledy.length, 0, 'zły typ też nie psuje');
  let swietaWOpcjach = false;
  for (let seed = 1; seed <= 15; seed++) {
    const { gra, zegar } = nowaGra({ zestaw: z, seed });
    const a = gra.dolacz({ imie: 'Ala' });
    gra.dolacz({ imie: 'Bartek' });
    gra.akcja('tv', { t: 'start' });
    idzDoFazy(gra, zegar, 'kategoria');
    const m = gra.migawka(a.id);
    assert.equal(m.kategoria.opcje.length, 3, 'runda 1 to zwykły wybór z 3');
    assert.ok(m.kategoria.wybierajacy, 'ktoś wybiera');
    assert.equal(m.kategoria.wybrana, null);
    assert.equal('obowiazkowa' in m.runda, false);
    if (m.kategoria.opcje.includes('Święta')) swietaWOpcjach = true;
    assert.equal(rozegraj(gra, zegar, () => true).length, 3, 'gra przechodzi do końca');
    assert.equal(gra.faza, 'koniec');
  }
  assert.ok(swietaWOpcjach, '„Święta” bywa zwykłą opcją w wyborze');
  // Gra wprost z obiektu z polem (bez walidatora) też działa
  const g2 = new Gra({ zestaw: z, teraz: () => 0 });
  assert.equal(g2.zestaw.pierwszaKategoria, undefined);
});
