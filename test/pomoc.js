// Wspólne narzędzia testów.
'use strict';

const path = require('path');
const { Gra } = require('../shared/silnik');
const { wczytajPlik } = require('../shared/pytania');

const PRZYKLAD = path.join(__dirname, '..', 'pytania', 'przyklad.json');

function przyklad() {
  const w = wczytajPlik(PRZYKLAD);
  if (!w.zestaw) throw new Error(w.bledy.join('\n'));
  return w.zestaw;
}

// Deterministyczny generator [0,1).
function ziarno(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nowaGra(opcje = {}) {
  const zegar = { t: 1_000_000 };
  const gra = new Gra(Object.assign({
    zestaw: opcje.zestaw || przyklad(),
    teraz: () => zegar.t,
    losuj: ziarno(opcje.seed || 1),
    joinUrl: 'http://test/',
  }, opcje));
  return { gra, zegar };
}

// Przesuwa zegar do końca bieżącej fazy i wywołuje tick.
function dalejCzas(gra, zegar) {
  if (gra.koniecFazy == null) return false;
  zegar.t = gra.koniecFazy;
  return gra.tick();
}

function idzDoFazy(gra, zegar, faza, limit = 200) {
  for (let i = 0; i < limit && gra.faza !== faza; i++) {
    if (!dalejCzas(gra, zegar)) break;
  }
  if (gra.faza !== faza) throw new Error(`Nie doszedłem do fazy ${faza} (jest ${gra.faza})`);
}

// Zestaw o zadanych pytaniach (z kategorią i typem).
function zestawZ(pytania, tytul = 'Test') {
  return { tytul, pytania };
}

function wybor(kategoria, i, poprawna = 0, n = 4, trudnosc = 2) {
  return {
    kategoria, typ: 'wybor', trudnosc, pytanie: `Pytanie ${kategoria} ${i}?`,
    odpowiedzi: Array.from({ length: n }, (_, k) => `Odp ${kategoria} ${i}.${k}`), poprawna,
    ciekawostka: `Ciekawostka ${kategoria} ${i}.`,
  };
}

module.exports = { przyklad, ziarno, nowaGra, dalejCzas, idzDoFazy, zestawZ, wybor, PRZYKLAD };
