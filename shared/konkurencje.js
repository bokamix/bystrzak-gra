// Bystrzak — (018) mini-konkurencje między rundami: treści (walidacja, wczytanie) i rozstrzyganie miejsc.
// Czyste funkcje; tylko wczytajKatalog / wczytajPlikKonkurencji używają fs (Node). Format: docs/PROTOKOL.md „po 018”.
'use strict';

const path = require('path');
const K = require('./konfig');

const ULOZ_ELEMENTOW = 4;
const WIEKSZOSC_OPCJI = [2, 4];
const MAX_TEKST = 60;
const MAX_ZDANIE = 60;
// (022) rodzaje z plikiem treści (pozostałe z K.KONKURENCJE mają bezTresci)
const RODZAJE_TRESCI = ['uloz', 'wiekszosc', 'kto'];

const czyTekst = (x) => typeof x === 'string' && x.trim().length > 0;

/**
 * Sprawdza plik treści konkurencji: { "rodzaj": "uloz", "tytul", "zadania": [{ polecenie, elementy[4] (we właściwej
 * kolejności), podpisy?[4] }] } albo { "rodzaj": "wiekszosc", "tytul", "pytania": [{ pytanie, opcje[2–4] }] }.
 * Zwraca { rodzaj, tresci: [] | null, bledy: [], ostrzezenia: [] }.
 */
function sprawdzKonkurencje(dane) {
  const bledy = [];
  const ostrzezenia = [];
  if (!dane || typeof dane !== 'object' || Array.isArray(dane)) {
    return { rodzaj: null, tresci: null, bledy: ['Plik musi zawierać obiekt JSON { "rodzaj": "uloz" | "wiekszosc", … }.'], ostrzezenia };
  }
  const rodzaj = dane.rodzaj;
  if (rodzaj === 'uloz') {
    if (!Array.isArray(dane.zadania)) return { rodzaj, tresci: null, bledy: ['Brak tablicy "zadania".'], ostrzezenia };
    const tresci = [];
    const widziane = new Set();
    dane.zadania.forEach((z, i) => {
      const nr = `Zadanie ${i + 1}`;
      if (!z || typeof z !== 'object') { bledy.push(`${nr}: to nie jest obiekt.`); return; }
      if (!czyTekst(z.polecenie)) bledy.push(`${nr}: brak "polecenie" (np. „Od najstarszego do najnowszego”).`);
      else if (z.polecenie.trim().length > 80) bledy.push(`${nr}: "polecenie" ma ponad 80 znaków.`);
      if (!Array.isArray(z.elementy) || z.elementy.length !== ULOZ_ELEMENTOW || !z.elementy.every(czyTekst)) {
        bledy.push(`${nr}: "elementy" musi mieć dokładnie ${ULOZ_ELEMENTOW} niepuste teksty (we właściwej kolejności).`);
        return;
      }
      if (z.elementy.some((e) => e.trim().length > MAX_TEKST)) bledy.push(`${nr}: element dłuższy niż ${MAX_TEKST} znaków.`);
      if (new Set(z.elementy.map((e) => e.trim().toLowerCase())).size !== z.elementy.length) bledy.push(`${nr}: powtórzony element.`);
      if (z.podpisy != null && (!Array.isArray(z.podpisy) || z.podpisy.length !== ULOZ_ELEMENTOW || !z.podpisy.every(czyTekst))) {
        bledy.push(`${nr}: "podpisy" (opcjonalne) to ${ULOZ_ELEMENTOW} teksty, np. lata albo liczby.`);
      }
      const k = String(z.polecenie || '').trim().toLowerCase() + '|' + z.elementy.join('|').toLowerCase();
      if (widziane.has(k)) ostrzezenia.push(`${nr}: duplikat.`);
      widziane.add(k);
      tresci.push({
        polecenie: String(z.polecenie || '').trim(),
        elementy: z.elementy.map((e) => e.trim()),
        podpisy: Array.isArray(z.podpisy) ? z.podpisy.map((p) => String(p).trim()) : null,
      });
    });
    if (!dane.zadania.length) ostrzezenia.push('Brak zadań — „Ułóż po kolei” nie będzie losowane.');
    return { rodzaj, tresci: bledy.length ? null : tresci, bledy, ostrzezenia };
  }
  if (rodzaj === 'wiekszosc') {
    if (!Array.isArray(dane.pytania)) return { rodzaj, tresci: null, bledy: ['Brak tablicy "pytania".'], ostrzezenia };
    const tresci = [];
    const widziane = new Set();
    dane.pytania.forEach((q, i) => {
      const nr = `Pytanie ${i + 1}`;
      if (!q || typeof q !== 'object') { bledy.push(`${nr}: to nie jest obiekt.`); return; }
      if (!czyTekst(q.pytanie)) bledy.push(`${nr}: brak "pytanie".`);
      else if (q.pytanie.trim().length > 90) bledy.push(`${nr}: "pytanie" ma ponad 90 znaków.`);
      const [min, max] = WIEKSZOSC_OPCJI;
      if (!Array.isArray(q.opcje) || q.opcje.length < min || q.opcje.length > max || !q.opcje.every(czyTekst)) {
        bledy.push(`${nr}: "opcje" to ${min}–${max} niepuste teksty.`);
        return;
      }
      if (q.opcje.some((o) => o.trim().length > 40)) bledy.push(`${nr}: opcja dłuższa niż 40 znaków.`);
      if (new Set(q.opcje.map((o) => o.trim().toLowerCase())).size !== q.opcje.length) bledy.push(`${nr}: powtórzona opcja.`);
      const k = String(q.pytanie || '').trim().toLowerCase();
      if (widziane.has(k)) ostrzezenia.push(`${nr}: duplikat pytania.`);
      widziane.add(k);
      tresci.push({ pytanie: String(q.pytanie || '').trim(), opcje: q.opcje.map((o) => o.trim()) });
    });
    if (!dane.pytania.length) ostrzezenia.push('Brak pytań — „Jak większość” nie będzie losowane.');
    return { rodzaj, tresci: bledy.length ? null : tresci, bledy, ostrzezenia };
  }
  if (rodzaj === 'kto') {
    // (022) { "rodzaj": "kto", "zdania": ["Na Wigilię najbardziej lubię…", …] } — początki zdań do dokończenia
    if (!Array.isArray(dane.zdania)) return { rodzaj, tresci: null, bledy: ['Brak tablicy "zdania".'], ostrzezenia };
    const tresci = [];
    const widziane = new Set();
    dane.zdania.forEach((z, i) => {
      const nr = `Zdanie ${i + 1}`;
      if (!czyTekst(z)) { bledy.push(`${nr}: to musi być niepusty tekst.`); return; }
      const t = z.trim();
      if (t.length > MAX_ZDANIE) bledy.push(`${nr}: ponad ${MAX_ZDANIE} znaków.`);
      if (/[<>]/.test(t)) bledy.push(`${nr}: bez znaków < >.`);
      if (!/(…|\.\.\.)$/.test(t)) ostrzezenia.push(`${nr}: zwykle kończy się wielokropkiem „…”.`);
      const k = t.toLowerCase();
      if (widziane.has(k)) ostrzezenia.push(`${nr}: duplikat.`);
      widziane.add(k);
      tresci.push({ zdanie: t });
    });
    if (!dane.zdania.length) ostrzezenia.push('Brak zdań — „Kto to napisał?” nie będzie losowane.');
    return { rodzaj, tresci: bledy.length ? null : tresci, bledy, ostrzezenia };
  }
  return { rodzaj: null, tresci: null, bledy: [`Pole "rodzaj" musi być jednym z: ${RODZAJE_TRESCI.join(', ')}.`], ostrzezenia };
}

function wczytajPlikKonkurencji(plik) {
  const fs = require('fs');
  let dane;
  try {
    dane = JSON.parse(fs.readFileSync(plik, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    return { rodzaj: null, tresci: null, bledy: [`Nie mogę wczytać ${plik}: ${e.message}`], ostrzezenia: [] };
  }
  return sprawdzKonkurencje(dane);
}

const KATALOG = path.join(__dirname, '..', 'pytania', 'konkurencje');

/** Wszystkie pliki *.json z katalogu → { uloz: [], wiekszosc: [], kto: [], bledy: [] } (pliki z błędami pomijane). */
function wczytajKatalog(katalog = KATALOG) {
  const fs = require('fs');
  const out = { uloz: [], wiekszosc: [], kto: [], bledy: [] };
  let pliki = [];
  try { pliki = fs.readdirSync(katalog).filter((f) => f.endsWith('.json')).sort(); } catch (e) { return out; }
  for (const f of pliki) {
    const w = wczytajPlikKonkurencji(path.join(katalog, f));
    if (w.tresci && out[w.rodzaj]) out[w.rodzaj].push(...w.tresci);
    for (const b of w.bledy) out.bledy.push(`${f}: ${b}`);
  }
  return out;
}

/** Treść podana silnikowi → { uloz: [], wiekszosc: [], kto: [] } albo null (konkurencje wyłączone). */
function normalizujTresci(t) {
  if (!t || typeof t !== 'object') return null;
  const tablica = (x) => (Array.isArray(x) ? x.filter((y) => y && typeof y === 'object') : []);
  const out = {};
  for (const r of RODZAJE_TRESCI) out[r] = tablica(t[r]);
  out.kto = out.kto.filter((z) => czyTekst(z.zdanie));
  return out;
}

/**
 * Rodzaje, które da się rozegrać przy tych treściach (Refleks i Zapamiętaj treści nie potrzebują). (022) `online` —
 * liczba graczy online; rodzaj z `minGraczy` (Kto to napisał?: 3) odpada, gdy jest ich mniej. Bez `online` bez warunku.
 */
function dostepneRodzaje(tresci, online) {
  return Object.keys(K.KONKURENCJE).filter((r) => {
    const m = K.KONKURENCJE[r];
    if (online != null && m.minGraczy && online < m.minGraczy) return false;
    return m.bezTresci || !!(tresci && tresci[r] && tresci[r].length > 0);
  });
}

/**
 * Miejsca: `lista` = [{ id, klucz: [liczby, mniej = lepiej], i (kolejność przyjęcia) }] tylko kandydatów do miejsc.
 * Miejsce = 1 + liczba lepszych (remis = to samo miejsce: 1, 1, 3). Zwraca posortowaną kopię z polem `miejsce`.
 */
function miejsca(lista) {
  const lepszy = (a, b) => {
    for (let i = 0; i < a.klucz.length; i++) if (a.klucz[i] !== b.klucz[i]) return a.klucz[i] < b.klucz[i];
    return false;
  };
  const z = lista.map((x) => Object.assign({}, x, { miejsce: 1 + lista.filter((y) => lepszy(y, x)).length }));
  z.sort((a, b) => a.miejsce - b.miejsce || (a.czasMs || 0) - (b.czasMs || 0) || a.i - b.i);
  return z;
}

/** Ułóż: ile elementów jest na swoim miejscu. kolejnosc = numery pokazanych elementów w wybranej kolejności. */
function trafioneUloz(kolejnosc, pokazane) {
  let n = 0;
  kolejnosc.forEach((nrPokazany, poz) => { if (pokazane[nrPokazany] === poz) n++; });
  return n;
}

/**
 * Rozstrzygnięcie konkurencji. akcje: Map id → { odp, czasMs, falstart, i }. Zwraca { podium, kandydaci, rozklad,
 * zwycieskie, trafione: Map }. pokazane (Ułóż) = dla każdego pokazanego elementu jego właściwa pozycja.
 */
function rozstrzygnij(rodzaj, akcje, o = {}) {
  const kandydaci = [];
  const trafione = new Map();
  let rozklad = null;
  let zwycieskie = null;
  if (rodzaj === 'refleks') {
    for (const [id, a] of akcje) if (!a.falstart && a.czasMs != null) kandydaci.push({ id, klucz: [a.czasMs], czasMs: a.czasMs, i: a.i });
  } else if (rodzaj === 'uloz') {
    for (const [id, a] of akcje) {
      const t = trafioneUloz(a.odp, o.pokazane);
      trafione.set(id, t);
      if (t > 0) kandydaci.push({ id, klucz: [-t, K.dziesiate(a.czasMs)], czasMs: a.czasMs, trafione: t, i: a.i });
    }
  } else if (rodzaj === 'wiekszosc') {
    rozklad = (o.opcje || []).map(() => 0);
    for (const a of akcje.values()) if (rozklad[a.odp] != null) rozklad[a.odp]++;
    const max = Math.max(0, ...rozklad);
    zwycieskie = max > 0 ? rozklad.map((n, i) => (n === max ? i : -1)).filter((i) => i >= 0) : [];
    for (const [id, a] of akcje) if (zwycieskie.includes(a.odp)) kandydaci.push({ id, klucz: [K.dziesiate(a.czasMs)], czasMs: a.czasMs, i: a.i });
  } else if (rodzaj === 'zapamietaj') {
    // (022) o.tury = [{ poprawna, akcje: Map id → {odp, czasMs, i} }]; miejsca: więcej trafień, potem suma czasu trafień (0,1 s)
    const czas = new Map();
    const kolej = new Map();
    for (const t of o.tury || []) {
      for (const [id, a] of t.akcje || []) {
        if (!kolej.has(id)) kolej.set(id, kolej.size);
        if (a.odp !== t.poprawna) { if (!trafione.has(id)) trafione.set(id, 0); continue; }
        trafione.set(id, (trafione.get(id) || 0) + 1);
        czas.set(id, (czas.get(id) || 0) + (a.czasMs || 0));
      }
    }
    for (const [id, t] of trafione) {
      if (t > 0) kandydaci.push({ id, klucz: [-t, K.dziesiate(czas.get(id))], czasMs: czas.get(id), trafione: t, i: kolej.get(id) });
    }
  } else if (rodzaj === 'kto') {
    return rozstrzygnijKto(o.karty || []);
  }
  const podium = miejsca(kandydaci).map((x) => {
    const p = { id: x.id, miejsce: x.miejsce, czasMs: x.czasMs, punkty: K.PUNKTY.konkurencja[x.miejsce - 1] || 0 };
    if (x.trafione != null) p.trafione = x.trafione;
    return p;
  });
  return { podium, rozklad, zwycieskie, trafione };
}

/**
 * (022) Kto to napisał?: karty = [{ autor, typy: Map id → akcja {odp: {na, udawane}} | null }]. Trafienie (na === autor) daje typującemu
 * PUNKTY.ktoTrafienie, a autorowi PUNKTY.ktoAutor (decyzja użytkownika: autor dostaje za każdego, kto go rozpoznał).
 * Zwraca { podium (tylko pokaz: najlepsi wg sumy, punkty = suma), trafione: Map id → liczba trafień,
 * rozpoznali: Map id → ilu rozpoznało mnie jako autora, rozbicia: Map id → {trafienia, autor} }.
 */
function rozstrzygnijKto(karty) {
  const trafione = new Map();
  const rozpoznali = new Map();
  const kolej = new Map();
  const dodaj = (m, id) => m.set(id, (m.get(id) || 0) + 1);
  karty.forEach((k) => {
    if (!kolej.has(k.autor)) kolej.set(k.autor, kolej.size);
    for (const [id, a] of k.typy || []) {
      const v = a.odp || a;
      if (!v || v.udawane || id === k.autor) continue; // autor „typował” dla niepoznaki
      if (!kolej.has(id)) kolej.set(id, kolej.size);
      if (v.na === k.autor) { dodaj(trafione, id); dodaj(rozpoznali, k.autor); }
    }
  });
  const rozbicia = new Map();
  for (const id of kolej.keys()) {
    const r = {};
    if (trafione.get(id)) r.trafienia = trafione.get(id) * K.PUNKTY.ktoTrafienie;
    if (rozpoznali.get(id)) r.autor = rozpoznali.get(id) * K.PUNKTY.ktoAutor;
    if (r.trafienia || r.autor) rozbicia.set(id, r);
  }
  const suma = (r) => (r.trafienia || 0) + (r.autor || 0);
  const kandydaci = [...rozbicia].map(([id, r]) => ({ id, klucz: [-suma(r)], i: kolej.get(id) }));
  const podium = miejsca(kandydaci).map((x) => ({
    id: x.id, miejsce: x.miejsce, czasMs: null, punkty: suma(rozbicia.get(x.id)),
    trafione: trafione.get(x.id) || 0, rozpoznali: rozpoznali.get(x.id) || 0,
  }));
  return { podium, rozklad: null, zwycieskie: null, trafione, rozpoznali, rozbicia };
}

module.exports = {
  ULOZ_ELEMENTOW, WIEKSZOSC_OPCJI, KATALOG, RODZAJE_TRESCI, MAX_ZDANIE,
  sprawdzKonkurencje, wczytajPlikKonkurencji, wczytajKatalog, normalizujTresci, dostepneRodzaje,
  miejsca, trafioneUloz, rozstrzygnij, rozstrzygnijKto,
};
