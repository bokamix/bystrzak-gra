// Bystrzak — dziennik gry (013): pełny przebieg gier do plików JSONL, jeden plik na dzień (`<katalog>/RRRR-MM-DD.jsonl`).
// Linia = zdarzenie `{ts, pokoj?, nr?, typ, …}`. Zapis asynchroniczny i kolejkowany: błąd dysku nie zatrzymuje gry
// (jedno ostrzeżenie na konsoli). Czytanie: `npm run logi -- <KOD>` (scripts/logi.js), opis w docs/HOSTING.md.
'use strict';

const fs = require('fs');
const path = require('path');

const DOBA = 24 * 60 * 60 * 1000;
const PLIK = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
// Tych pól nie zapisujemy nigdy, na żadnym poziomie (klucz TV, token gracza).
const SEKRETY = new Set(['klucz', 'token']);

// Data lokalna serwera: o północy zaczyna się nowy plik.
function dzien(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// JSON bez sekretów; nigdy nie rzuca (cykle, BigInt → null).
function doLinii(obj) {
  try {
    return JSON.stringify(obj, (k, v) => {
      if (SEKRETY.has(k)) return undefined;
      if (typeof v === 'bigint') return String(v);
      return v;
    });
  } catch (e) {
    try { return JSON.stringify({ ts: obj && obj.ts, typ: 'blad_logu', blad: String(e && e.message) }); } catch (e2) { return null; }
  }
}

/** Adres IP do logu: IPv4 bez ostatniego oktetu („192.168.1.x”), IPv6 i tak skrócone do /64 przez oczyscIp. */
function skrocIp(ip) {
  const s = String(ip || '');
  const m = s.match(/^(\d+\.\d+\.\d+)\.\d+$/);
  if (m) return m[1] + '.x';
  return s || null;
}

class Dziennik {
  /**
   * @param {object} o { katalog, dni (ile dni trzymać pliki, domyślnie 14), maxBajtow (na plik dzienny, domyślnie 200 MB),
   *   maxKolejki (linii w pamięci, domyślnie 20 000), teraz (zegar ścienny), ostrzez (fn tekst, domyślnie console.warn) }
   */
  constructor(o = {}) {
    this.katalog = path.resolve(o.katalog || 'logi');
    this.dni = o.dni > 0 ? o.dni : 14;
    this.maxBajtow = o.maxBajtow > 0 ? o.maxBajtow : 200 * 1024 * 1024;
    this.maxKolejki = o.maxKolejki > 0 ? o.maxKolejki : 20000;
    this.teraz = o.teraz || Date.now;
    this.ostrzez = o.ostrzez || ((t) => console.warn(t));
    this.kolejka = [];          // [{ plik, linia }]
    this.pisze = null;          // Promise bieżącego zapisu
    this.rozmiary = new Map();  // plik → bajtów (znane po pierwszym zapisie)
    this.ostrzezone = new Set();
    this.zamkniety = false;
    this.katalogGotowy = false;
    this.sprzatanie = setInterval(() => this.sprzataj(), DOBA);
    this.sprzatanie.unref();
    this.sprzataj();
  }

  _ostrzez(klucz, tekst) {
    if (this.ostrzezone.has(klucz)) return;
    this.ostrzezone.add(klucz);
    try { this.ostrzez(tekst); } catch (e) { /* nic */ }
  }

  /** Dopisuje zdarzenie (ts dokleja dziennik). Nigdy nie rzuca. */
  zapisz(zd) {
    try {
      if (this.zamkniety) return;
      const t = this.teraz();
      const linia = doLinii(Object.assign({ ts: new Date(t).toISOString() }, zd));
      if (linia == null) return;
      if (this.kolejka.length >= this.maxKolejki) return this._ostrzez('kolejka', `⚠️  Log gry: kolejka zapisu pełna (${this.maxKolejki} linii) — część zdarzeń pominięta.`);
      this.kolejka.push({ plik: path.join(this.katalog, dzien(t) + '.jsonl'), linia: linia + '\n' });
      if (!this.pisze) this.pisze = this._pisz();
    } catch (e) { /* log nie może zatrzymać gry */ }
  }

  /** Funkcja logu jednego pokoju: (typ, dane) → linia z `pokoj`. */
  dlaPokoju(kod) {
    return (typ, dane) => this.zapisz(Object.assign({ pokoj: kod }, dane, { typ }));
  }

  async _pisz() {
    // Oddajemy sterowanie: zdarzenia z tej samej chwili trafiają do jednego zapisu.
    await new Promise((r) => setImmediate(r));
    while (this.kolejka.length) {
      const porcja = this.kolejka.splice(0, this.kolejka.length);
      const naPlik = new Map();
      for (const { plik, linia } of porcja) naPlik.set(plik, (naPlik.get(plik) || '') + linia);
      for (const [plik, tekst] of naPlik) {
        try {
          if (!this.katalogGotowy) {
            await fs.promises.mkdir(this.katalog, { recursive: true });
            this.katalogGotowy = true;
          }
          if (!this.rozmiary.has(plik)) {
            const st = await fs.promises.stat(plik).catch(() => null);
            this.rozmiary.set(plik, st ? st.size : 0);
          }
          const dl = Buffer.byteLength(tekst);
          if (this.rozmiary.get(plik) + dl > this.maxBajtow) {
            this._ostrzez('rozmiar:' + plik, `⚠️  Log gry: ${plik} przekroczył ${Math.round(this.maxBajtow / 1048576)} MB — do końca dnia bez zapisu.`);
            continue;
          }
          await fs.promises.appendFile(plik, tekst);
          this.rozmiary.set(plik, this.rozmiary.get(plik) + dl);
        } catch (e) {
          this.katalogGotowy = false;
          this._ostrzez('zapis', `⚠️  Log gry: nie mogę pisać do ${plik} (${e && e.code || e && e.message}). Gra działa dalej bez logu.`);
        }
      }
    }
    this.pisze = null;
  }

  /** Usuwa pliki dzienne starsze niż `dni`. */
  sprzataj() {
    const granica = dzien(this.teraz() - this.dni * DOBA);
    fs.readdir(this.katalog, (err, pliki) => {
      if (err) return;
      for (const f of pliki) {
        const m = f.match(PLIK);
        if (m && m[1] < granica) fs.unlink(path.join(this.katalog, f), () => {});
      }
    });
  }

  /** Czeka, aż kolejka trafi na dysk. */
  async oproznij() {
    while (this.pisze) await this.pisze;
  }

  async zamknij() {
    clearInterval(this.sprzatanie);
    await this.oproznij();
    this.zamkniety = true;
  }
}

/** Dziennik, który nic nie zapisuje (LOGI=0, testy). */
const BEZ_LOGU = {
  zapisz() {},
  dlaPokoju() { return () => {}; },
  oproznij() { return Promise.resolve(); },
  zamknij() { return Promise.resolve(); },
  katalog: null,
};

module.exports = { Dziennik, BEZ_LOGU, skrocIp, dzien, doLinii };
