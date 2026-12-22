// Bystrzak — wczytanie, walidacja i normalizacja zestawu pytań (format: docs/PROTOKOL.md).
// Działa w Node; w przeglądarce (bez fs) dostępne jako window.BystrzakPytania (bez wczytajPlik).
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.BystrzakPytania = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const TYPY = ['wybor', 'prawda_falsz', 'liczba'];
  const PELNA_GRA = 3 * 4 + 1; // 3 rundy × 4 pytania + finał
  const MAX_CIEKAWOSTKA = 200;

  function czyTekst(x) { return typeof x === 'string' && x.trim().length > 0; }
  function klucz(t) { return String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }
  // Odpowiedzi porównujemy tylko bez wielkości liter i nadmiarowych spacji („-5” i „5”, „C++” i „C” to różne odpowiedzi).
  function kluczOdp(t) { return String(t).toLowerCase().replace(/\s+/g, ' ').trim(); }

  // Normalizacja jednego (już poprawnego) pytania. Idempotentna: znormalizowane pytanie daje to samo.
  function normalizujPytanie(q, nr) {
    const wynik = {
      nr: q.nr || nr,
      kategoria: q.kategoria.trim(),
      typ: q.typ,
      pf: !!q.pf,
      trudnosc: q.trudnosc == null ? 2 : q.trudnosc,
      pytanie: q.pytanie.trim(),
      odpowiedzi: null,
      poprawna: q.poprawna,
      jednostka: null,
      ciekawostka: czyTekst(q.ciekawostka) ? q.ciekawostka.trim() : null,
    };
    if (q.typ === 'prawda_falsz') {
      wynik.typ = 'wybor';
      wynik.pf = true;
      wynik.odpowiedzi = ['Prawda', 'Fałsz'];
      wynik.poprawna = q.poprawna ? 0 : 1;
    } else if (q.typ === 'wybor') {
      wynik.odpowiedzi = q.odpowiedzi.map((o) => String(o).trim());
    } else if (q.typ === 'liczba') {
      wynik.jednostka = czyTekst(q.jednostka) ? q.jednostka.trim() : null;
    }
    return wynik;
  }

  // Sprawdza obiekt zestawu. Zwraca { zestaw|null, bledy: [], ostrzezenia: [] }.
  function sprawdz(dane) {
    const bledy = [];
    const ostrzezenia = [];
    if (!dane || typeof dane !== 'object' || Array.isArray(dane)) {
      return { zestaw: null, bledy: ['Plik musi zawierać obiekt JSON { "tytul": …, "pytania": [ … ] }.'], ostrzezenia };
    }
    if (!czyTekst(dane.tytul)) bledy.push('Brak pola "tytul" (tekst).');
    if (!Array.isArray(dane.pytania)) {
      bledy.push('Brak tablicy "pytania".');
      return { zestaw: null, bledy, ostrzezenia };
    }
    if (dane.pytania.length === 0) bledy.push('Tablica "pytania" jest pusta.');

    const pytania = [];
    dane.pytania.forEach((q, i) => {
      const nr = i + 1;
      const p = (t) => bledy.push(`Pytanie ${nr}: ${t}`);
      const przed = bledy.length;
      if (!q || typeof q !== 'object' || Array.isArray(q)) { p('to nie jest obiekt.'); return; }
      if (!czyTekst(q.kategoria)) p('brak pola "kategoria".');
      if (!czyTekst(q.pytanie)) p('brak pola "pytanie" (treść).');
      if (!TYPY.includes(q.typ)) {
        p(`zły "typ": ${JSON.stringify(q.typ)} — dozwolone: wybor, prawda_falsz, liczba.`);
      } else if (q.typ === 'wybor') {
        if (!Array.isArray(q.odpowiedzi)) p('brak tablicy "odpowiedzi".');
        else {
          if (q.odpowiedzi.length < 2 || q.odpowiedzi.length > 6) p(`"odpowiedzi" musi mieć 2–6 pozycji (jest ${q.odpowiedzi.length}).`);
          if (q.odpowiedzi.some((o) => !czyTekst(o) && typeof o !== 'number')) p('każda odpowiedź musi być niepustym tekstem.');
          else {
            const k = q.odpowiedzi.map(kluczOdp);
            if (new Set(k).size !== k.length) p('odpowiedzi się powtarzają.');
          }
          if (!Number.isInteger(q.poprawna)) p('"poprawna" musi być indeksem odpowiedzi (liczba całkowita od 0).');
          else if (q.poprawna < 0 || q.poprawna >= q.odpowiedzi.length) p(`"poprawna" = ${q.poprawna} poza zakresem 0–${q.odpowiedzi.length - 1}.`);
        }
      } else if (q.typ === 'prawda_falsz') {
        if (typeof q.poprawna !== 'boolean') p('"poprawna" musi być true albo false.');
      } else if (q.typ === 'liczba') {
        if (typeof q.poprawna !== 'number' || !Number.isFinite(q.poprawna)) p('"poprawna" musi być liczbą.');
        if (q.jednostka != null && typeof q.jednostka !== 'string') p('"jednostka" musi być tekstem.');
      }
      if (q.trudnosc != null && ![1, 2, 3].includes(q.trudnosc)) p('"trudnosc" musi być 1, 2 albo 3.');
      if (q.ciekawostka != null && typeof q.ciekawostka !== 'string') p('"ciekawostka" musi być tekstem.');
      else if (typeof q.ciekawostka === 'string' && q.ciekawostka.trim().length > MAX_CIEKAWOSTKA) {
        ostrzezenia.push(`Pytanie ${nr}: ciekawostka ma ${q.ciekawostka.trim().length} znaków (zalecane ≤ ${MAX_CIEKAWOSTKA}).`);
      }
      if (bledy.length === przed) pytania.push(normalizujPytanie(q, nr));
    });

    // Ostrzeżenia (nie blokują).
    const widziane = new Map();
    for (const q of pytania) {
      const k = klucz(q.pytanie);
      if (widziane.has(k)) ostrzezenia.push(`Pytanie ${q.nr}: duplikat pytania ${widziane.get(k)}.`);
      else widziane.set(k, q.nr);
    }
    if (bledy.length === 0) {
      if (pytania.length < PELNA_GRA) ostrzezenia.push(`Za mało pytań na pełną grę: ${pytania.length} (potrzeba ${PELNA_GRA}: 3 rundy × 4 + finał) — gra będzie krótsza.`);
      const kategorie = new Set(pytania.map((q) => q.kategoria));
      if (kategorie.size < 3) ostrzezenia.push(`Za mało kategorii: ${kategorie.size} (zalecane co najmniej 3, najlepiej 6–8).`);
      if (!pytania.some((q) => q.typ === 'wybor')) ostrzezenia.push('Brak pytań typu "wybor" — finał użyje innego typu.');
    }
    // (023) Dawne pole "pierwszaKategoria" (016) jest ignorowane — nie ma już kategorii obowiązkowej.

    // (018) "konkurencje": false wyłącza mini-konkurencje między rundami
    if (dane.konkurencje != null && typeof dane.konkurencje !== 'boolean') bledy.push('"konkurencje" musi być true albo false.');
    if (bledy.length) return { zestaw: null, bledy, ostrzezenia };
    const zestaw = { tytul: dane.tytul.trim(), opis: czyTekst(dane.opis) ? dane.opis.trim() : null, pytania };
    if (dane.konkurencje === false) zestaw.konkurencje = false;
    return { zestaw, bledy, ostrzezenia };
  }

  // Tekst JSON → wynik sprawdz (z czytelnym błędem składni).
  function sprawdzTekst(tekst) {
    let dane;
    try {
      dane = JSON.parse(String(tekst).replace(/^﻿/, ''));
    } catch (e) {
      return { zestaw: null, bledy: [`Zły JSON: ${e.message}`], ostrzezenia: [] };
    }
    return sprawdz(dane);
  }

  // Tylko Node: wczytanie pliku.
  function wczytajPlik(sciezka) {
    const fs = require('fs');
    let tekst;
    try {
      tekst = fs.readFileSync(sciezka, 'utf8');
    } catch (e) {
      return { zestaw: null, bledy: [`Nie mogę odczytać pliku ${sciezka}: ${e.message}`], ostrzezenia: [] };
    }
    return sprawdzTekst(tekst);
  }

  // Normalizuje zestaw (surowy albo już znormalizowany) bez ponownej walidacji błędów — rzuca, gdy błędny.
  function normalizujZestaw(z) {
    if (z && Array.isArray(z.pytania) && z.pytania.every((q) => q && (q.typ === 'wybor' || q.typ === 'liczba') && 'pf' in q)) {
      const w = { tytul: z.tytul, opis: z.opis || null, pytania: z.pytania.map((q, i) => normalizujPytanie(q, i + 1)) };
      if (z.konkurencje === false) w.konkurencje = false;
      return w;
    }
    const w = sprawdz(z);
    if (!w.zestaw) throw new Error('Błędny zestaw pytań: ' + w.bledy.join(' | '));
    return w.zestaw;
  }

  return { sprawdz, sprawdzTekst, wczytajPlik, normalizujPytanie, normalizujZestaw, TYPY, PELNA_GRA };
});
