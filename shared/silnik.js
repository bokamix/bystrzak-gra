// Bystrzak — silnik gry: czysta maszyna stanów (bez I/O). Zegar (`teraz`) i losowanie (`losuj`) są wstrzykiwane.
// Kontrakt faz, punktacji i migawki: docs/PROTOKOL.md.
'use strict';

const K = require('./konfig');
const { normalizujZestaw, normalizujPytanie } = require('./pytania');
const LT = require('./lektor-teksty');
const KK = require('./konkurencje');

const FAZY_PYTANIA = ['pytanie', 'odpowiedz', 'odkrycie'];
// (006) Fazy, które nie kończą się wcześniej niż `lektor_koniec` + PAUZA_PO_LEKTORZE (gdy jest TV).
// (010) `przeszkadzajki` nie ma na liście: wybór trwa najwyżej 8 s i kończy się wcześniej po decyzjach wszystkich.
// (018) `konkurencja_gra` też nie: lektor czyta treść w trakcie gry, czas płynie.
const FAZY_PAUZY = ['zaczynamy', 'kategoria', 'ataki', 'pytanie', 'odkrycie', 'ranking', 'zaklad', 'konkurencja', 'konkurencja_wynik'];
// (018) mini-konkurencje między rundami: zapowiedź → gra (Refleks: czerwone, potem zielone — dwa wejścia w tę samą fazę) → wynik
const FAZY_KONKURENCJI = ['konkurencja', 'konkurencja_gra', 'konkurencja_wynik'];
// (022) etapy `konkurencja_gra`, w których gracze grają (okno odpowiedzi z uczciwym czasem 006); pozostałe: czekaj
// (Refleks na czerwonym), patrz (siatka Zapamiętaj na TV), odslona (Kto to napisał? / Zapamiętaj po turze)
const ETAPY_OKNA = ['teraz', 'gra', 'pisz', 'typuj', 'pytanie'];
const FAZY_PRZED_PYTANIEM = ['przeszkadzajki', 'ataki'];
// (019) Pauza działa w każdej fazie poza tymi (nowe fazy są pauzowalne bez zmian tutaj).
const FAZY_BEZ_PAUZY = ['lobby', 'koniec'];

function domyslnyToken(losuj) {
  let s = '';
  for (let i = 0; i < 32; i++) s += Math.floor(losuj() * 16).toString(16);
  return s;
}

class Gra {
  /**
   * @param {object} o
   * @param {object} o.zestaw   zestaw pytań (surowy z pliku albo znormalizowany)
   * @param {function} [o.teraz]  () => ms
   * @param {function} [o.losuj]  () => [0,1)
   * @param {boolean} [o.szybko]  czasy / 10
   * @param {string} [o.joinUrl]
   * @param {function} [o.generujToken] () => string
   */
  constructor(o = {}) {
    this.zestaw = normalizujZestaw(o.zestaw);
    if (!this.zestaw.pytania.length) throw new Error('Zestaw nie ma pytań.');
    this.teraz = o.teraz || Date.now;
    this.losuj = o.losuj || Math.random;
    this.skala = o.szybko ? 1 / K.SZYBKO_DZIELNIK : 1;
    this.joinUrl = o.joinUrl || '';
    this.generujToken = o.generujToken || (() => domyslnyToken(this.losuj));
    // (013) Obserwator przebiegu gry: (typ, dane) => void. Silnik nic nie zapisuje sam — serwer kieruje to do logu.
    this.naZdarzenie = typeof o.naZdarzenie === 'function' ? o.naZdarzenie : null;
    this.faza = null;
    this.poczatekFazy = this.teraz();

    this.gracze = []; // kolejność dołączenia
    this.licznikId = 0;
    this.vip = null;
    this.uzyte = new Set(); // nr pytań zadanych w poprzednich grach (nowa_gra)
    this.lektor = { seq: 0, kwestie: [] };
    this.lektorKoniec = null; // (006) kiedy TV skończył czytać bieżącą porcję (ms serwera) albo null
    this.ekrany = 0;          // (006) liczba podłączonych TV (ustawia serwer: ustawEkrany)
    // (019) { kto: 'tv'|id, od (ms serwera), wznowienie: null|ms (koniec odliczania 3-2-1), wznawia } albo null
    this.pauza = null;
    this.pauzaMs = 0;         // (019) suma pauz od utworzenia gry (ms) — telefony odejmują jej przyrost od swoich pomiarów
    // (018) treści konkurencji { uloz: [], wiekszosc: [] }; brak opcji = konkurencje wyłączone (serwer zawsze je podaje)
    this.konkTresci = KK.normalizujTresci(o.konkurencje);
    this.konkTresciUzyte = {}; // między grami w pokoju, jak `uzyte`
    for (const r of KK.RODZAJE_TRESCI) this.konkTresciUzyte[r] = new Set();
    // (021) Runda graczy: czy serwer ma działające AI (bez niego tematów nie zbieramy). Numer tematu rośnie przez
    // całe życie pokoju, więc spóźniony wynik z poprzedniej gry nie trafi w nowy temat.
    this.ai = !!o.ai;
    this.licznikTematow = 0;
    this._resetRozgrywki();
    this._ustawFaze('lobby', null);
    this._powiedz([this._wariant('powitanie')]);
  }

  // ───────────────────────── narzędzia ─────────────────────────

  _czas(ms) { return Math.round(ms * this.skala); }
  _los(n) { return Math.min(n - 1, Math.floor(this.losuj() * n)); }
  _wybierz(arr) { return arr[this._los(arr.length)]; }
  _tasuj(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = this._los(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  _wariant(klucz) { return this._wybierz(LT.STALE[klucz]); }
  // zywe = teksty spoza zbioru nagrań (imiona, przemowa) — serwer syntezuje je na żywo (008); `naZywo` równoległe do `kwestie`.
  _powiedz(kwestie, zywe) {
    const k = kwestie.filter(Boolean);
    const z = Array.isArray(zywe) ? zywe : [];
    this.lektor = { seq: this.lektor.seq + 1, kwestie: k, naZywo: k.map((t) => z.includes(t)) };
    this.lektorKoniec = null;
  }
  /** (013) Zdarzenie do logu. Błąd obserwatora nigdy nie psuje gry. `nr` = numer pytania w grze (gdy jest). */
  _zd(typ, dane) {
    if (!this.naZdarzenie) return;
    try {
      this.naZdarzenie(typ, Object.assign(this.nrWGrze ? { nr: this.nrWGrze } : {}, dane));
    } catch (e) { /* log nie może zatrzymać gry */ }
  }

  _ustawFaze(faza, dlugosc) {
    const t = this.teraz();
    const q = this.pytanieAkt;
    this._zd('faza', {
      z: this.faza, do: faza, trwala: this.faza == null ? 0 : t - this.poczatekFazy, dlugosc: dlugosc == null ? null : dlugosc,
      runda: this.rundaNr || null, pytanieNr: this.pytanieNr || null, pytanieId: q ? q.nr : null,
    });
    this.poczatekFazy = t;
    this.faza = faza;
    this.dlugoscFazy = dlugosc == null ? 0 : dlugosc;
    this.koniecFazy = dlugosc == null ? null : this.teraz() + dlugosc;
    this.koniecPlan = this.koniecFazy; // planowany koniec (szacunek) — od niego liczy się limit czekania na lektora
  }

  /** Serwer podaje liczbę podłączonych ekranów TV (bez TV fazy nie czekają na lektora). */
  ustawEkrany(n) { this.ekrany = Math.max(0, n | 0); }

  _limitLektora() {
    // (012) Plansza ataków jest przed każdym pytaniem — z lektorem też trwa najwyżej atakiMax.
    if (this.faza === 'ataki') return this.koniecPlan - this.dlugoscFazy + this._czas(K.CZASY.atakiMax);
    return this.koniecPlan + this._czas(K.LIMIT_CZEKANIA_NA_LEKTORA);
  }

  /** Czy faza ma jeszcze czekać na koniec czytania (TV jest, czyta, nie minął limit). */
  _czekaNaLektora(t) {
    return FAZY_PAUZY.includes(this.faza) && this.ekrany > 0 && this.koniecPlan != null &&
      this.lektorKoniec == null && this.lektor.kwestie.length > 0 && t < this._limitLektora();
  }

  /** (006) TV skończył czytać porcję `seq` → faza trwa jeszcze co najmniej PAUZA_PO_LEKTORZE (do limitu). */
  _lektorKoniecTv(seq) {
    if (seq !== this.lektor.seq || this.lektorKoniec != null) return false;
    const t = this._zegarGry(); // (019) w pauzie: chwila jej startu — po wznowieniu przesunie się razem z resztą
    this.lektorKoniec = t;
    if (this.faza === 'przeszkadzajki') return this._sprawdzDecyzje();
    if (!FAZY_PAUZY.includes(this.faza) || this.koniecFazy == null || this.koniecPlan == null) return false;
    const nowy = Math.min(this._limitLektora(), Math.max(this.koniecPlan, t + this._czas(K.PAUZA_PO_LEKTORZE)));
    if (nowy === this.koniecFazy) return false;
    // (012) Animacje planszy ataków liczą się od początku fazy (koniecFazy − dlugoscFazy), więc ten nie może się przesunąć.
    if (this.faza === 'ataki') this.dlugoscFazy += nowy - this.koniecFazy;
    this.koniecFazy = nowy;
    return true;
  }
  _gracz(id) { return this.gracze.find((g) => g.id === id) || null; }
  _online() { return this.gracze.filter((g) => g.online); }

  // ───────────────────────── pauza (019) ─────────────────────────

  /** Czas gry: w pauzie (i w odliczaniu po niej) stoi na chwili startu pauzy. */
  _zegarGry() { return this.pauza ? this.pauza.od : this.teraz(); }

  /** {t:'pauza'} od TV albo VIP-a, w każdej fazie poza lobby/koniec. W trakcie odliczania — z powrotem do pauzy. */
  _pauzuj(kto) {
    if (FAZY_BEZ_PAUZY.includes(this.faza) || this.faza == null) return false;
    if (this.pauza) {
      if (this.pauza.wznowienie == null) return false;
      this.pauza.wznowienie = null; // przerwane odliczanie: pauza trwa dalej od tego samego `od`
      this.pauza.wznawia = null;
      this.pauza.kto = kto;
      this._zd('pauza', { kto, faza: this.faza, wOdliczaniu: true });
      return true;
    }
    this.pauza = { kto, od: this.teraz(), wznowienie: null, wznawia: null };
    this._zd('pauza', { kto, faza: this.faza });
    return true;
  }

  /** {t:'wznow'} — startuje odliczanie 3-2-1; gra rusza dopiero po nim (tick → _zakonczPauze). */
  _wznow(kto) {
    if (!this.pauza || this.pauza.wznowienie != null) return false;
    this.pauza.wznowienie = this.teraz() + this._czas(K.CZASY.odliczaniePauzy);
    this.pauza.wznawia = kto;
    return true;
  }

  /** Koniec odliczania: wszystkie terminy przesuwają się o długość pauzy (razem z odliczaniem). */
  _zakonczPauze() {
    const p = this.pauza;
    const d = Math.max(0, this.teraz() - p.od);
    this.pauza = null;
    this.pauzaMs += d;
    this._przesunCzas(d);
    this._zd('wznow', { kto: p.wznawia, pauzowal: p.kto, dlugosc: d, faza: this.faza });
  }

  /** Jedyne miejsce, które zna wszystkie znaczniki czasu gry (ms serwera). Nowe pola czasowe dopisuj tutaj. */
  _przesunCzas(d) {
    if (!d) return;
    const o = (x) => (x == null ? x : x + d);
    this.poczatekFazy = o(this.poczatekFazy);
    this.koniecFazy = o(this.koniecFazy);
    this.koniecPlan = o(this.koniecPlan);
    this.startOdpowiedzi = o(this.startOdpowiedzi);
    this.lektorKoniec = o(this.lektorKoniec);
    for (const [id, t] of this.pokazano) this.pokazano.set(id, t + d);
  }

  _mozePauzowac(kto) {
    return kto === 'tv' || (kto != null && kto === this.vip);
  }

  _resetRozgrywki() {
    this.plan = null;          // { final, pula, rundy, naRunde }
    this.rundaNr = 0;
    this.pytanieNr = 0;
    this.pytaniaRundy = [];
    this.kategoriaStan = null; // { wybierajacy, opcje, wybrana }
    this.kategoriaAuto = false;
    this.wybieraliKat = new Set(); // (023) id graczy, którzy już wybierali kategorię w tej grze
    this.ostatniWybierajacy = null; // (023) nie wybiera dwa razy z rzędu (przy ≥2 graczach)
    this.pytanieAkt = null;    // znormalizowane pytanie (odpowiedzi potasowane) + final
    this.odpowiedzi = new Map(); // id → { odp, czasMs, podwojna }
    this.ukryte = new Map();     // id → [nr]
    this.polowaPara = null;      // [nr, nr] — wspólne dla wszystkich graczy w danym pytaniu
    this.podwojnaTeraz = new Set();
    this.zaklady = new Map();    // id → kwota
    this.startOdpowiedzi = 0;
    this.czasOdpowiedzi = 0;
    this.pokazano = new Map();   // id → startGracza (ms serwera) — od kiedy liczymy czas odpowiedzi temu graczowi
    this.nrWGrze = 0;            // numer bieżącego pytania w całej grze (1, 2, …; finał też)
    this.odkrycieStan = null;
    // (008) { autor, zwyciezcy, od, doKiedy, tekst, trwa, powiedziana } — tylko w fazie `koniec`
    this.przemowaStan = null;
    // (007) rzuty pułapek w bieżącym pytaniu: [{ od, cel, rodzaj, zablokowane }]; (012) w fazie wyboru ataki mają
    // rodzaj null — pułapkę losuje dopiero odsłonięcie (_wejdzAtaki)
    this.rzuty = [];
    this.nastepne = null;        // (010) pytanie, które przyjdzie po `przeszkadzajki`/`ataki` (treść jeszcze tajna)
    this.zapowiedzRundy = 0;     // (010) runda, w której lektor zapowiedział już wybór ofiary
    this.komentarzRundy = 0;     // (012) runda, w której lektor skomentował już planszę ataków
    this.krokAtaku = null;       // (010) co ile ms startuje kolejny wpis planszy ataków
    // (018) bieżąca konkurencja { nr, rodzaj, tresc, etap, akcje: Map id → {odp, czasMs, falstart, i, diag}, pokazane, wynik }
    this.konk = null;
    this.konkLicznik = 0;
    this.konkRodzajeUzyte = new Set(); // bez powtórzeń w grze; gdy zabraknie — od nowa
    this.konkOstatni = null;
    this.poKonkurencji = false;        // ranking po konkurencji prowadzi już do kategorii
    // (021) tematy graczy: id gracza → { nr, id, imie, awatar, tekst, stan, proby, pytanie }; stan: czeka | gotowe |
    // odrzucony | blad | spoznione | pominiety. `tematyNowe` — do wygenerowania (odbiera serwer: wezNoweTematy).
    this.tematy = new Map();
    this.tematyNowe = [];
    this.rundaGraczy = false;    // (021) bieżąca runda to „Runda graczy” (pytania z tematów)
    this.pytaniaGraczy = [];     // (021) pytania tej rundy (już przygotowane)
    this.dodatkoweGraczy = [];   // (021) < 2 gotowych: wchodzą do zwykłej rundy jako dodatkowe
  }

  // ───────────────────────── runda graczy (021) ─────────────────────────

  /** Numer rundy graczy (przedostatnia) albo null — przy 1–2 rundach jej nie ma. */
  _rundaGraczyNr() {
    return this.plan && this.plan.rundy >= 3 ? this.plan.rundy - 1 : null;
  }

  /** Czy telefony mogą teraz wysłać temat: AI działa, gra trwa, nie skończył się jeszcze ranking rundy przed rundą graczy. */
  zbieranieTematow() {
    const r = this._rundaGraczyNr();
    if (!this.ai || r == null || this.pauza) return false;
    if (this.faza === 'zaczynamy') return true;
    return this.rundaNr >= 1 && this.rundaNr < r && !['lobby', 'zaklad', 'koniec'].includes(this.faza);
  }

  /** Zwraca tekst błędu albo null (przyjęty). */
  _temat(g, tekst) {
    if (!this.zbieranieTematow()) return 'Tematy zbieramy tylko na początku gry.';
    const t = Gra.oczyscTemat(tekst);
    if (!t) return 'Wpisz temat.';
    const stary = this.tematy.get(g.id);
    if (stary && !['odrzucony', 'blad'].includes(stary.stan)) return 'Twój temat już jest.';
    const proby = stary ? stary.proby : 0;
    if (proby >= K.TEMATY_PROB_NA_GRACZA) return 'Wykorzystałeś już wszystkie próby.';
    const r = { nr: ++this.licznikTematow, id: g.id, imie: g.imie, awatar: g.awatar, tekst: t, stan: 'czeka', proby: proby + 1, pytanie: null, powod: null };
    this.tematy.set(g.id, r);
    this.tematyNowe.push({ nr: r.nr, id: g.id, tekst: t });
    this._zd('temat', { id: g.id, tekst: t, proba: r.proby, temat: r.nr });
    return null;
  }

  /** Serwer odbiera tematy do wygenerowania: [{ nr, id, tekst }]. */
  wezNoweTematy() {
    const n = this.tematyNowe;
    this.tematyNowe = [];
    return n;
  }

  /**
   * Wynik generowania dla tematu `nr`: { stan: 'gotowe', pytanie } | { stan: 'odrzucony'|'blad', powod }.
   * `pytanie` w formacie zestawu (typ wybor/prawda_falsz). Zwraca true, gdy stan się zmienił.
   */
  wynikTematu(nr, w) {
    const r = [...this.tematy.values()].find((x) => x.nr === nr);
    if (!r || r.stan !== 'czeka' || !w) return false;
    if (w.stan === 'gotowe' && w.pytanie) {
      try {
        r.pytanie = normalizujPytanie(Object.assign({}, w.pytanie, { kategoria: r.tekst }), 'ai-' + nr);
        r.stan = 'gotowe';
      } catch (e) {
        r.stan = 'blad';
        r.powod = 'zle pytanie';
      }
    } else {
      r.stan = w.stan === 'blad' ? 'blad' : 'odrzucony';
      r.powod = w.powod || null;
    }
    this._zd('temat_wynik', { id: r.id, temat: nr, stan: r.stan, powod: r.powod });
    return true;
  }

  /** AI na serwerze przestało działać (np. zły klucz): nowe tematy nie są przyjmowane, gotowe zostają. */
  ustawAI(wl) {
    const n = !!wl;
    if (n === this.ai) return false;
    this.ai = n;
    return true;
  }

  _pytanieTematu(r) {
    const q = this._przygotujPytanie(r.pytanie);
    const g = this._gracz(r.id);
    q.ai = true;
    q.temat = { id: r.id, imie: g ? g.imie : r.imie, awatar: g ? g.awatar : r.awatar, tekst: r.tekst };
    return q;
  }

  /**
   * Wejście w rundę graczy (wołane z _wejdzKategoria). ≥ 2 gotowe pytania → plansza bez wyboru i true;
   * mniej → gotowe dołączają do zwykłej rundy (false). Tematy, które nie zdążyły, przepadają.
   */
  _wejdzRundeGraczy() {
    const gotowe = [...this.tematy.values()].filter((r) => r.stan === 'gotowe');
    for (const r of this.tematy.values()) if (r.stan === 'czeka') r.stan = 'spoznione';
    if (gotowe.length < 2) {
      this.dodatkoweGraczy = gotowe.map((r) => this._pytanieTematu(r));
      return false;
    }
    const wybrane = this._tasuj(gotowe).slice(0, this.plan.naRunde + K.RUNDA_GRACZY_NADMIAR);
    for (const r of gotowe) if (!wybrane.includes(r)) r.stan = 'pominiety';
    this.pytaniaGraczy = wybrane.map((r) => this._pytanieTematu(r));
    this.rundaGraczy = true;
    this.kategoriaStan = { wybierajacy: null, opcje: [Gra.NAZWA_RUNDY_GRACZY], wybrana: 0 };
    this.kategoriaAuto = false;
    const zapowiedz = this._wybierz(LT.RUNDA_GRACZY);
    this._powiedz([zapowiedz], [zapowiedz]);
    this._ustawFaze('kategoria', this._czas(K.CZASY.poWyborzeKategorii));
    return true;
  }

  _resetGraczy() {
    for (const g of this.gracze) {
      g.punkty = 0; g.zmiana = 0; g.seria = 0;
      g.jokery = { podwojna: true, polowa: true };
      g.tarcza = true;
      g.ostatniaPulapka = null;
    }
  }

  // ───────────────────────── przeszkadzajki, w interfejsie „pułapki” (007, 010, 012) ─────────────────────────

  /**
   * (012) Pułapka dla jednego rzutu, wg wag z konfigu: bez tej, która już leci na tę ofiarę, i bez ostatniej
   * wylosowanej przez rzucającego. Przy 5 rodzajach (020: Trzęsienie) i limicie 2 na ofiarę zawsze zostają co najmniej 3.
   */
  _losujPulapke(od, cel) {
    const g = this._gracz(od);
    const zajete = new Set(this.rzuty.filter((r) => r.cel === cel).map((r) => r.rodzaj));
    if (g) zajete.add(g.ostatniaPulapka);
    const rodzaje = Object.keys(K.PRZESZKADZAJKI).filter((r) => !K.PRZESZKADZAJKI[r].obronna && !zajete.has(r));
    const suma = rodzaje.reduce((s, r) => s + K.PRZESZKADZAJKI[r].waga, 0);
    let x = this.losuj() * suma;
    for (const r of rodzaje) {
      x -= K.PRZESZKADZAJKI[r].waga;
      if (x < 0) return r;
    }
    return rodzaje[rodzaje.length - 1];
  }

  _mojRzut(id) {
    const r = this.rzuty.find((x) => x.od === id && x.rodzaj !== 'tarcza');
    return r ? { cel: r.cel } : null;
  }

  _tarczaNa(id) {
    return this.rzuty.some((r) => r.rodzaj === 'tarcza' && r.cel === id);
  }

  /**
   * {t:'rzut', cel} — tylko w fazie `przeszkadzajki`, jedna decyzja gracza na pytanie, najwyżej
   * MAX_PRZESZKADZAJEK_NA_CEL pułapek na jednego gracza. Co poleciało, losuje dopiero _wejdzAtaki.
   */
  _rzut(g, cel) {
    if (this.faza !== 'przeszkadzajki' || this._zdecydowal(g.id)) return false;
    const ofiara = this._gracz(cel);
    if (!ofiara || ofiara.id === g.id || this._celPelny(ofiara.id)) return false;
    this.rzuty.push({ od: g.id, cel: ofiara.id, rodzaj: null, zablokowane: false });
    this._sprawdzDecyzje();
    return true;
  }

  /** (012) {t:'tarcza'} — zamiast rzutu, raz na grę; blokuje wszystkie pułapki na tego gracza w tym pytaniu. */
  _tarcza(g) {
    if (this.faza !== 'przeszkadzajki' || this._zdecydowal(g.id) || !g.tarcza) return false;
    g.tarcza = false;
    this.rzuty.push({ od: g.id, cel: g.id, rodzaj: 'tarcza', zablokowane: false });
    this._sprawdzDecyzje();
    return true;
  }

  _celPelny(id) {
    return this.rzuty.filter((r) => r.cel === id && r.rodzaj !== 'tarcza').length >= K.MAX_PRZESZKADZAJEK_NA_CEL;
  }

  _zdecydowal(id) {
    return this.rzuty.some((r) => r.od === id);
  }

  /**
   * (010) Każdy gracz online zdecydował → wybór kończy się za `poDecyzjach`. Zapowiedzi lektora nie
   * ucinamy: gdy TV jeszcze czyta, sprawdzimy ponownie przy `lektor_koniec` (najdłużej do planowego końca fazy).
   */
  _sprawdzDecyzje() {
    if (this.faza !== 'przeszkadzajki' || this.koniecFazy == null || this.pauza) return false;
    const online = this._online();
    if (!online.length || !online.every((g) => this._zdecydowal(g.id))) return false;
    if (this.ekrany > 0 && this.lektor.kwestie.length && this.lektorKoniec == null) return false;
    const koniec = this.teraz() + this._czas(K.CZASY.poDecyzjach);
    if (koniec >= this.koniecFazy) return false;
    this.koniecFazy = koniec;
    this.koniecPlan = koniec;
    return true;
  }

  /** (010) Przed każdym pytaniem rundy: wybór ofiary → plansza ataków → pytanie. Zbędne fazy się pomija. */
  _przedPytaniem(q) {
    this.nastepne = q;
    this.pytanieNr++;
    this.pytanieAkt = null;
    this.odkrycieStan = null;
    this.rzuty = [];
    if (this._online().length < 2) return this._wejdzPytanie(q);
    const pierwszyRaz = this.zapowiedzRundy !== this.rundaNr;
    this.zapowiedzRundy = this.rundaNr;
    // Bez zapowiedzi idzie pusta porcja — poprzednia (np. ciekawostka po `dalej`) ma ucichnąć i nie liczyć się tutaj.
    this._powiedz(pierwszyRaz ? [this._wariant('wyborPrzeszkadzajek')] : []);
    this._ustawFaze('przeszkadzajki', this._czas(K.CZASY.przeszkadzajki));
  }

  _wejdzAtaki() {
    const c = K.CZASY;
    const ataki = this.rzuty.filter((r) => r.rodzaj !== 'tarcza');
    for (const r of ataki) {
      r.rodzaj = this._losujPulapke(r.od, r.cel);
      r.zablokowane = this._tarczaNa(r.cel);
      const g = this._gracz(r.od);
      if (g) g.ostatniaPulapka = r.rodzaj;
    }
    this._zd('ataki', { rzuty: this.rzuty.map((r) => ({ od: r.od, cel: r.cel, rodzaj: r.rodzaj, zablokowane: r.zablokowane })) });
    // (012) Plansza jest przed każdym pytaniem, więc lektor mówi najwyżej jedno zdanie: zawsze, gdy zadziałała
    // Tarcza, a zwykły komentarz raz na rundę.
    const kw = [];
    if (ataki.some((r) => r.zablokowane)) kw.push(this._wariant('tarcza'));
    else if (ataki.length && this.komentarzRundy !== this.rundaNr) {
      this.komentarzRundy = this.rundaNr;
      kw.push(this._wariant('przeszkadzajki'));
    }
    this._powiedz(kw);
    const przerwy = K.wpisyAtakow(this.rzuty).length - 1;
    const stale = c.animacjaAtaku + c.atakiCzytanie;
    const krok = przerwy ? Math.min(c.naAtak, (c.atakiMax - stale) / przerwy) : c.naAtak;
    this.krokAtaku = this._czas(krok);
    this._ustawFaze('ataki', this._czas(krok * przerwy + stale));
  }

  /** Pułapki działające na gracza w bieżącym pytaniu (bez zablokowanych i bez tarczy). */
  _przeszkadzajkiNa(id) {
    const ms = { mgla: K.CZASY.mgla, karuzela: K.CZASY.karuzela, slimak: K.CZASY.slimak, trzesienie: K.CZASY.trzesienie };
    return this.rzuty
      .filter((r) => r.cel === id && !r.zablokowane && r.rodzaj !== 'tarcza')
      .map((r) => ({ rodzaj: r.rodzaj, od: r.od, ms: ms[r.rodzaj] != null ? this._czas(ms[r.rodzaj]) : null }));
  }

  _czasCzytania(kwestie) {
    const dl = kwestie.filter(Boolean).join(' ').length;
    return K.CZASY.czytanieBaza + K.CZASY.czytanieNaZnak * dl;
  }

  // ───────────────────────── gracze ─────────────────────────

  /** Dołączenie / powrót z tokenem. Zwraca { id, token, nowy } albo { blad }. */
  dolacz(dane) {
    dane = dane && typeof dane === 'object' ? dane : {};
    if (typeof dane.token === 'string' && dane.token) {
      const g = this.gracze.find((x) => x.token === dane.token);
      if (g) {
        g.polaczenia++;
        g.online = true;
        g.porzucony = false;
        const imie = this._imie(dane.imie);
        if (imie) g.imie = imie;
        if (K.AWATARY.includes(dane.awatar)) g.awatar = dane.awatar;
        this._poprawVip();
        return { id: g.id, token: g.token, nowy: false };
      }
    }
    const imie = this._imie(dane.imie);
    if (!imie) return { blad: 'Wpisz imię (1–16 znaków).' };
    if (this.gracze.length >= K.MAX_GRACZY) return { blad: 'Gra jest pełna.' };
    const uzyteKolory = new Set(this.gracze.map((g) => g.kolor));
    const kolor = K.KOLORY.find((k) => !uzyteKolory.has(k)) || K.KOLORY[this.gracze.length % K.KOLORY.length];
    const g = {
      id: 'g' + (++this.licznikId),
      token: this.generujToken(),
      imie,
      awatar: K.AWATARY.includes(dane.awatar) ? dane.awatar : this._wybierz(K.AWATARY),
      kolor,
      punkty: 0, zmiana: 0, seria: 0,
      jokery: { podwojna: true, polowa: true },
      tarcza: true,          // (012) jedna na całą grę
      ostatniaPulapka: null, // (012) co ostatnio wylosował — nie wypadnie dwa razy z rzędu
      online: true,
      polaczenia: 1,
    };
    this.gracze.push(g);
    this._poprawVip();
    return { id: g.id, token: g.token, nowy: true };
  }

  /**
   * (017) Zmiana nicku i/lub awatara — tylko w lobby. Zwraca tekst błędu albo null (zmieniono).
   * Imię: te same zasady co w `dolacz` (przycięte do MAX_IMIE), ale nie może być zajęte przez innego gracza
   * (bez względu na wielkość liter). Najpierw walidacja całości, potem zmiana — nic się nie zmienia częściowo.
   */
  _profil(g, msg) {
    if (this.faza !== 'lobby') return 'Nick i awatar zmienisz tylko przed startem gry.';
    const jestImie = msg.imie !== undefined, jestAwatar = msg.awatar !== undefined;
    if (!jestImie && !jestAwatar) return 'Zła wiadomość.';
    let imie = g.imie;
    if (jestImie) {
      imie = this._imie(msg.imie);
      if (!imie) return 'Wpisz imię (1–16 znaków).';
      const male = imie.toLocaleLowerCase('pl');
      if (this.gracze.some((x) => x !== g && x.imie.toLocaleLowerCase('pl') === male)) return 'To imię jest już zajęte.';
    }
    if (jestAwatar && !K.AWATARY.includes(msg.awatar)) return 'Nieznany awatar.';
    const przed = { imie: g.imie, awatar: g.awatar };
    g.imie = imie;
    if (jestAwatar) g.awatar = msg.awatar;
    this._zd('profil', { id: g.id, przed, imie: g.imie, awatar: g.awatar });
    return null;
  }

  _imie(x) {
    if (typeof x !== 'string') return null;
    const s = Array.from(x.replace(/\s+/g, ' ').trim()).slice(0, K.MAX_IMIE).join('').trim();
    return s || null;
  }

  _poprawVip() {
    const vip = this._gracz(this.vip);
    if (!vip) { this.vip = this.gracze.length ? (this._online()[0] || this.gracze[0]).id : null; return; }
    if (!vip.online && this.faza === 'lobby') {
      const o = this._online()[0];
      if (o) this.vip = o.id;
    }
  }

  /**
   * Zamknięcie jednego połączenia gracza. Gracz zostaje, tylko online:false, gdy nie ma innych połączeń.
   * porzucony = to samo gniazdo dołączyło ponownie jako nowy gracz (podwójne „Dołącz”) — taki gracz-duch
   * znika po DUCH_MS, jeśli się nie wróci i nie ma punktów.
   */
  rozlacz(id, porzucony) {
    const g = this._gracz(id);
    if (!g) return false;
    g.polaczenia = Math.max(0, g.polaczenia - 1);
    const by = g.online;
    g.online = g.polaczenia > 0;
    if (!g.online) g.offlineOd = this.teraz();
    if (porzucony) g.porzucony = true;
    this._poprawVip();
    if (this.faza === 'odpowiedz') this._sprawdzWszyscy(); // (019) w pauzie nic nie kończy (strażnik w środku)
    this._sprawdzDecyzje();
    this._sprawdzKonkurencje();
    return by !== g.online;
  }

  // ───────────────────────── akcje ─────────────────────────

  /**
   * Wiadomość od klienta. kto = 'tv' albo id gracza. Nigdy nie rzuca.
   * @returns {{ zmiana: boolean, blad: string|null }}
   */
  akcja(kto, msg) {
    try {
      return this._akcja(kto, msg);
    } catch (e) {
      return { zmiana: false, blad: 'Błąd: ' + (e && e.message) };
    }
  }

  _akcja(kto, msg) {
    const nie = (blad) => ({ zmiana: false, blad: blad || null });
    const tak = { zmiana: true, blad: null };
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return nie('Zła wiadomość.');

    // (019) Pauza: TV albo VIP. W pauzie (i w odliczaniu) gra przyjmuje tylko pauza/wznow, `pokazano` i
    // `lektor_koniec` (oba z czasem startu pauzy — wysłane tuż przed nią nie mogą przepaść).
    if (msg.t === 'pauza' || msg.t === 'wznow') {
      if (kto !== 'tv' && !this._gracz(kto)) return nie('Nieznany gracz.');
      if (!this._mozePauzowac(kto)) return nie('Pauzę może włączyć tylko ekran albo pierwszy gracz.');
      if (msg.t === 'pauza') return this._pauzuj(kto) ? tak : nie(this.pauza ? null : 'Teraz nie można zatrzymać gry.');
      return this._wznow(kto) ? tak : nie();
    }
    if (this.pauza && msg.t !== 'pokazano' && msg.t !== 'lektor_koniec' && !(msg.t === 'konkurencja' && msg.pokazano === true)) {
      if (kto !== 'tv' && msg.t === 'odpowiedz') this._zd('odpowiedz', { id: kto, przyjeta: false, powod: 'pauza' });
      return nie(kto === 'tv' ? null : 'Gra jest zatrzymana.');
    }

    if (kto === 'tv') {
      if (msg.t === 'start') return this._start() ? tak : nie('Nie można teraz zacząć.');
      if (msg.t === 'dalej') return this._dalej() ? tak : nie();
      if (msg.t === 'nowa_gra') return this._nowaGra() ? tak : nie('Nowa gra dopiero po zakończeniu.');
      if (msg.t === 'lektor_koniec') return this._lektorKoniecTv(msg.seq) ? tak : nie();
      return nie('Nieznana wiadomość.');
    }

    const g = this._gracz(kto);
    if (!g) return nie('Nieznany gracz.');
    switch (msg.t) {
      case 'start':
        if (this.vip !== g.id) return nie('Tylko pierwszy gracz może zacząć.');
        return this._start() ? tak : nie('Nie można teraz zacząć.');
      case 'kategoria': return this._kategoria(g, msg.nr) ? tak : nie('Nie możesz teraz wybrać kategorii.');
      case 'odpowiedz': return this._odpowiedz(g, msg) ? tak : nie('Nie możesz teraz odpowiedzieć.');
      // Odrzucone `pokazano` (duplikat, stare pytanie, zła faza) bez tekstu błędu — telefon nic nie cofa.
      case 'pokazano': return this._pokazano(g, msg.nr) ? tak : nie();
      case 'joker': return this._joker(g, msg.rodzaj) ? tak : nie('Nie możesz teraz użyć jokera.');
      case 'zaklad': return this._zaklad(g, msg.kwota) ? tak : nie('Nie możesz teraz obstawić.');
      case 'przemowa': return this._przemowa(g, msg.tekst) ? tak : nie('Nie możesz teraz wysłać przemowy.');
      case 'rzut':
        if (this._rzut(g, msg.cel)) return tak;
        return nie(this.faza === 'przeszkadzajki' && !this._zdecydowal(g.id) && this._celPelny(msg.cel)
          ? 'Ten gracz ma już komplet. Wybierz kogoś innego.' : 'Nie możesz teraz rzucić pułapki.');
      case 'tarcza': return this._tarcza(g) ? tak : nie('Nie możesz teraz podnieść Tarczy.');
      case 'profil': { const b = this._profil(g, msg); return b ? nie(b) : tak; }
      // (018) jak `pokazano`: odrzucone pokazanie bez tekstu błędu
      case 'konkurencja':
        if (msg.pokazano === true) return this._konkPokazano(g, msg.k, msg.krok) ? tak : nie();
        return this._konkAkcja(g, msg) ? tak : nie('Nie możesz teraz zagrać.');
      case 'temat': { const b = this._temat(g, msg.tekst); return b ? nie(b) : tak; } // (021)
      default: return nie('Nieznana wiadomość.');
    }
  }

  _start() {
    if (this.faza !== 'lobby' || this.gracze.length === 0) return false;
    this.pauza = null;
    this._resetRozgrywki();
    this._resetGraczy();
    this.plan = this._zbudujPlan();
    // (006) Krótka plansza „Zaczynamy!” zanim przyjdzie wybór kategorii.
    this._powiedz([this._wariant('startGry')]);
    this._ustawFaze('zaczynamy', this._czas(K.CZASY.zaczynamy));
    return true;
  }

  _nowaGra() {
    if (this.faza !== 'koniec') return false;
    this._resetRozgrywki();
    this._resetGraczy();
    this._ustawFaze('lobby', null);
    this._poprawVip();
    this._powiedz([this._wariant('powitanie')]);
    return true;
  }

  _dalej() {
    if (this.faza === 'lobby') return this._start();
    if (this.faza === 'koniec') { // (008) host pomija czekanie na przemowę
      const p = this.przemowaStan;
      // najwcześniej 3 s po otwarciu okna — podwójna Spacja hosta z finałowego odkrycia nie odbiera przemowy
      if (!p || !p.trwa || this.teraz() < p.od + this._czas(3000)) return false;
      p.trwa = false;
      this._sprawdzPrzemowe();
      return true;
    }
    if (this.koniecFazy == null) return false;
    this._zakonczFaze('dalej');
    return true;
  }

  /** Przejścia faz po czasie. Zwraca true, gdy stan się zmienił. */
  tick() {
    let zmiana = this._usunDuchy();
    // (019) W pauzie i w odliczaniu czas gry stoi; po odliczaniu przesuwamy terminy i gramy dalej.
    if (this.pauza) {
      if (this.pauza.wznowienie == null || this.teraz() < this.pauza.wznowienie) return zmiana;
      this._zakonczPauze();
      zmiana = true;
    }
    for (let i = 0; i < 50 && this.koniecFazy != null && this.teraz() >= this.koniecFazy; i++) {
      if (this._czekaNaLektora(this.teraz())) break; // TV jeszcze czyta — koniec po `lektor_koniec` + pauza
      this._zakonczFaze('czas');
      zmiana = true;
    }
    if (this._sprawdzDecyzje()) zmiana = true;
    if (this.faza === 'odpowiedz' && this._sprawdzWszyscy()) zmiana = true;
    if (this._sprawdzKonkurencje()) zmiana = true;
    if (this.faza === 'koniec' && this._sprawdzPrzemowe()) zmiana = true;
    return zmiana;
  }

  /** Usuwa graczy-duchów (porzuceni, offline ≥ DUCH_MS, 0 pkt). Zwraca true, gdy kogoś usunięto. */
  _usunDuchy() {
    const t = this.teraz();
    const przed = this.gracze.length;
    this.gracze = this.gracze.filter((g) => !(g.porzucony && !g.online && g.punkty === 0 && t - (g.offlineOd || t) >= K.DUCH_MS));
    if (this.gracze.length === przed) return false;
    this._poprawVip();
    return true;
  }

  // ───────────────────────── plan gry ─────────────────────────

  _przygotujPytanie(q) {
    const p = Object.assign({}, q);
    if (p.typ === 'wybor' && !p.pf && p.odpowiedzi.length >= 3) {
      const kolej = this._tasuj(p.odpowiedzi.map((_, i) => i));
      p.odpowiedzi = kolej.map((i) => q.odpowiedzi[i]);
      p.poprawna = kolej.indexOf(q.poprawna);
    } else if (p.odpowiedzi) {
      p.odpowiedzi = p.odpowiedzi.slice();
    }
    p.final = false;
    return p;
  }

  _zbudujPlan() {
    // Kolejne gry (nowa_gra) najpierw biorą pytania jeszcze niezadane; gdy ich za mało na pełną grę — od nowa.
    const wszystkie = this.zestaw.pytania;
    let zrodlo = wszystkie.filter((q) => !this.uzyte.has(q.nr));
    if (zrodlo.length < Math.min(K.RUNDY * K.PYTAN_W_RUNDZIE + 1, wszystkie.length)) {
      this.uzyte.clear();
      zrodlo = wszystkie;
    }
    let pula = zrodlo.map((q) => this._przygotujPytanie(q));
    let final = null;
    if (pula.length >= 2) {
      const wybor = pula.filter((q) => q.typ === 'wybor');
      const kandydaci = wybor.length ? wybor : pula;
      const maxT = Math.max(...kandydaci.map((q) => q.trudnosc));
      let najtrudniejsze = kandydaci.filter((q) => q.trudnosc === maxT);
      const bezPf = najtrudniejsze.filter((q) => !q.pf);
      if (bezPf.length) najtrudniejsze = bezPf;
      final = this._wybierz(najtrudniejsze);
      final.final = true;
      pula = pula.filter((q) => q !== final);
    }
    let naRunde = K.PYTAN_W_RUNDZIE;
    let rundy = Math.min(K.RUNDY, Math.floor(pula.length / naRunde));
    if (rundy === 0) { rundy = 1; naRunde = pula.length; }
    return { final, pula, rundy, naRunde };
  }

  // ───────────────────────── fazy ─────────────────────────

  _wejdzKategoria() {
    this.poKonkurencji = false;
    this.konk = null;
    this.rundaNr++;
    this.pytanieNr = 0;
    this.pytaniaRundy = [];
    this.pytanieAkt = null;
    this.odkrycieStan = null;
    // (021) Przedostatnia runda: pytania z tematów graczy (gdy są co najmniej 2 gotowe).
    this.rundaGraczy = false;
    this.pytaniaGraczy = [];
    this.dodatkoweGraczy = [];
    if (this.rundaNr === this._rundaGraczyNr() && this._wejdzRundeGraczy()) return;
    const pula = this.plan.pula;
    const licz = new Map();
    for (const q of pula) licz.set(q.kategoria, (licz.get(q.kategoria) || 0) + 1);
    let kat = [...licz.keys()].filter((k) => licz.get(k) >= this.plan.naRunde);
    if (!kat.length) kat = [...licz.keys()];
    const opcje = this._tasuj(kat).slice(0, K.OPCJI_KATEGORII);

    // (023) Wybierający = losowy gracz online, niezależnie od punktów. Najpierw ci, którzy w tej grze jeszcze nie
    // wybierali; gdy wybierali już wszyscy — od nowa, ale bez ostatniego wybierającego (przy ≥2 kandydatach).
    let kandydaci = this._online();
    if (!kandydaci.length) kandydaci = this.gracze.slice();
    let wybierajacy = null;
    if (kandydaci.length) {
      let nowi = kandydaci.filter((g) => !this.wybieraliKat.has(g.id));
      if (!nowi.length) {
        this.wybieraliKat.clear();
        nowi = kandydaci.length > 1 ? kandydaci.filter((g) => g.id !== this.ostatniWybierajacy) : kandydaci;
      }
      wybierajacy = this._wybierz(nowi).id;
      this.wybieraliKat.add(wybierajacy);
      this.ostatniWybierajacy = wybierajacy;
    }
    this.kategoriaStan = { wybierajacy, opcje, wybrana: null };
    this.kategoriaAuto = false;

    const nr = this.rundaNr;
    const kluczRundy = nr >= K.RUNDA_PODWOJNA ? 'runda3' : nr === 2 ? 'runda2' : 'runda1';
    const kw = [];
    kw.push(this._wariant(kluczRundy));
    if (opcje.length > 1) kw.push(this._wariant(nr === 1 ? 'wyborKategoriiLos' : 'wyborKategorii'));
    this._powiedz(kw);
    this._ustawFaze('kategoria', this._czas(K.CZASY.kategoria));
  }

  _kategoria(g, nr) {
    const k = this.kategoriaStan;
    if (this.faza !== 'kategoria' || !k || k.wybrana != null || k.wybierajacy !== g.id) return false;
    if (!Number.isInteger(nr) || nr < 0 || nr >= k.opcje.length) return false;
    k.wybrana = nr;
    this._powiedz([LT.kwestiaKategorii(k.opcje[nr])]);
    const dl = this._czas(K.CZASY.poWyborzeKategorii);
    if (this.koniecFazy - this.teraz() > dl) {
      this.dlugoscFazy = dl;
      this.koniecFazy = this.teraz() + dl;
      this.koniecPlan = this.koniecFazy;
    }
    return true;
  }

  _zakonczKategoria() {
    const k = this.kategoriaStan;
    if (this.rundaGraczy) { // (021) kolejność losowa (ustalona przy wejściu), pula zestawu nietknięta
      this.pytaniaRundy = this.pytaniaGraczy.slice();
      this._zd('kategoria', {
        runda: this.rundaNr, wybierajacy: null, opcje: k.opcje.slice(), wybrana: k.opcje[0], auto: false,
        graczy: true, pytania: this.pytaniaRundy.map((q) => q.nr),
      });
      return this._przedPytaniem(this.pytaniaRundy[0]);
    }
    if (k.wybrana == null) {
      k.wybrana = this._los(k.opcje.length);
      this.kategoriaAuto = true;
    }
    const nazwa = k.opcje[k.wybrana];
    const pula = this.plan.pula;
    const zKat = this._tasuj(pula.filter((q) => q.kategoria === nazwa));
    let wybrane = zKat.slice(0, this.plan.naRunde);
    if (wybrane.length < this.plan.naRunde) {
      const reszta = this._tasuj(pula.filter((q) => !wybrane.includes(q)));
      wybrane = wybrane.concat(reszta.slice(0, this.plan.naRunde - wybrane.length));
    }
    wybrane.sort((a, b) => a.trudnosc - b.trudnosc);
    this.plan.pula = pula.filter((q) => !wybrane.includes(q));
    // (021) za mało gotowych na rundę graczy — te, które są, i tak wchodzą (na koniec rundy)
    if (this.dodatkoweGraczy.length) {
      wybrane = wybrane.concat(this.dodatkoweGraczy);
      this.dodatkoweGraczy = [];
    }
    this.pytaniaRundy = wybrane;
    this._zd('kategoria', {
      runda: this.rundaNr, wybierajacy: k.wybierajacy, opcje: k.opcje.slice(), wybrana: nazwa, auto: this.kategoriaAuto,
      pytania: wybrane.map((q) => q.nr),
    });
    this._przedPytaniem(wybrane[0]);
  }

  _wejdzPytanie(q) {
    this.pytanieAkt = q;
    this.uzyte.add(q.nr);
    this.nrWGrze++;
    this.pokazano = new Map();
    this.odpowiedzi = new Map();
    this.ukryte = new Map();
    this.polowaPara = null;
    this.podwojnaTeraz = new Set();
    this.odkrycieStan = null;
    this.nastepne = null;
    if (q.final) this.rzuty = [];
    this._zd('pytanie', {
      pytanieId: q.nr, typPytania: q.typ, kategoria: q.kategoria, tresc: q.pytanie, odpowiedzi: q.odpowiedzi || null,
      poprawna: q.poprawna, jednostka: q.jednostka || null, final: !!q.final, trudnosc: q.trudnosc,
      runda: q.final ? null : this.rundaNr, pytanieNr: q.final ? null : this.pytanieNr, mnoznik: q.final ? 1 : this._mnoznik(),
      ai: !!q.ai, temat: q.temat ? { id: q.temat.id, tekst: q.temat.tekst } : null,
    });
    const kw = [];
    if (q.final) kw.push(this._wariant('pytanieFinalowe'));
    else if (this.pytanieNr === 1 && this.kategoriaAuto) kw.push(LT.kwestiaKategorii(this.kategoriaStan.opcje[this.kategoriaStan.wybrana]));
    kw.push(LT.kwestiaPytania(q));
    // (021) pytanie z AI nie ma nagrania z góry — serwer syntezuje je na żywo (zwykle już w tle, zaraz po wygenerowaniu)
    this._powiedz(kw, q.ai ? [LT.kwestiaPytania(q)] : []);
    const c = K.CZASY;
    const czyt = Math.min(c.czytanieMax, Math.max(c.czytanieMin, this._czasCzytania(kw)));
    this.kategoriaStan = q.final ? null : this.kategoriaStan;
    this._ustawFaze('pytanie', this._czas(czyt));
  }

  _wejdzOdpowiedz() {
    const q = this.pytanieAkt;
    const c = K.CZASY;
    const czas = this._czas(q.final ? c.odpowiedzFinal : q.typ === 'liczba' ? c.odpowiedzLiczba : c.odpowiedz);
    this.startOdpowiedzi = this.teraz();
    this.czasOdpowiedzi = czas;
    this.pokazano = new Map();
    this._ustawFaze('odpowiedz', czas);
  }

  /** Od kiedy liczymy czas odpowiedzi graczowi: własne `pokazano` albo start fazy. */
  _startGracza(id) {
    return this.pokazano.has(id) ? this.pokazano.get(id) : this.startOdpowiedzi;
  }

  /** Własny termin odpowiedzi gracza (ms serwera). */
  _terminGracza(id) {
    return this._startGracza(id) + this.czasOdpowiedzi;
  }

  /**
   * (006) Telefon narysował przyciski odpowiedzi. startGracza = max(start fazy, odebranie), najwyżej start + 3 s.
   * Faza trwa do max(startGracza) + czasOdpowiedzi. Zwraca true tylko, gdy koniec fazy się przesunął.
   */
  _pokazano(g, nr) {
    const t = this._zegarGry(); // (019) w pauzie: chwila jej startu
    const odmowa = (powod) => { this._zd('pokazano', { id: g.id, przyjete: false, powod, nrTelefonu: nr }); return false; };
    if (this.faza !== 'odpowiedz') return odmowa('faza ' + this.faza);
    if (nr !== this.nrWGrze) return odmowa('inne pytanie');
    if (this.pokazano.has(g.id)) return odmowa('duplikat');
    if (this.odpowiedzi.has(g.id)) return odmowa('już odpowiedział');
    if (this.koniecFazy != null && t >= this.koniecFazy) return odmowa('po końcu fazy');
    const start = Math.min(this.startOdpowiedzi + this._czas(K.CZASY.pokazanoMax), Math.max(this.startOdpowiedzi, t));
    this.pokazano.set(g.id, start);
    const termin = start + this.czasOdpowiedzi;
    const przesun = this.koniecFazy != null && termin > this.koniecFazy;
    // (013) czasy względem startu fazy `odpowiedz`: odebrano, przyjęty start gracza (przycięty do pokazanoMax)
    this._zd('pokazano', {
      id: g.id, przyjete: true, odebrano: t - this.startOdpowiedzi, startGracza: start - this.startOdpowiedzi,
      przedluzaFaze: przesun,
    });
    if (przesun) {
      this.koniecFazy = termin; // dlugoscFazy bez zmian: TV i tak przycina pasek do 100%
      return true;
    }
    return false;
  }

  _odpowiedz(g, msg) {
    const t = this.teraz();
    const odmowa = (powod) => { this._zd('odpowiedz', { id: g.id, przyjeta: false, powod, odebrano: t - this.startOdpowiedzi }); return false; };
    if (this.faza !== 'odpowiedz') return odmowa('faza ' + this.faza);
    if (this.odpowiedzi.has(g.id)) return odmowa('duplikat');
    if (this.koniecFazy != null && t >= this.koniecFazy) return odmowa('po końcu fazy'); // spóźniona (przed tickiem)
    if (t >= this._terminGracza(g.id)) return odmowa('po terminie gracza'); // minął własny czas (faza trwa dla spóźnionych telefonów)
    const q = this.pytanieAkt;
    let odp;
    if (q.typ === 'liczba') {
      const n = Gra.parsujLiczbe(msg.liczba);
      if (n == null) return odmowa('zła liczba');
      odp = n;
    } else {
      const nr = msg.nr;
      if (!Number.isInteger(nr) || nr < 0 || nr >= q.odpowiedzi.length) return odmowa('zły numer');
      if ((this.ukryte.get(g.id) || []).includes(nr)) return odmowa('ukryta odpowiedź');
      odp = nr;
    }
    // Czas serwera od własnego startu gracza; czas z telefonu przyjmujemy, gdy jest krótszy najwyżej
    // o opóźnienie sieci (tolerancjaKlienta) — inaczej (oszustwo, zły zegar) czas serwera.
    const startGracza = this._startGracza(g.id);
    const czasSerwera = Math.max(0, t - startGracza);
    const kl = msg.czasMs;
    const klientPrzyjety = typeof kl === 'number' && Number.isFinite(kl) &&
      kl <= czasSerwera && kl >= czasSerwera - K.CZASY.tolerancjaKlienta;
    let czasMs = klientPrzyjety ? Math.max(0, Math.round(kl)) : czasSerwera;
    const przedSlimakiem = czasMs;
    // (007) Ślimak: przyciski ofiary budzą się po CZASY.slimak — tyle co najmniej wynosi jej czas (zabiera bonus).
    const slimak = this._przeszkadzajkiNa(g.id).some((p) => p.rodzaj === 'slimak');
    if (slimak) czasMs = Math.max(czasMs, this._czas(K.CZASY.slimak));
    // (013) diagnostyka do logu: czasy względem startu fazy `odpowiedz` (ms serwera)
    const diag = {
      odebrano: t - this.startOdpowiedzi,
      startGracza: startGracza - this.startOdpowiedzi,
      pokazano: this.pokazano.has(g.id),
      czasSerwera,
      czasKlienta: typeof kl === 'number' ? kl : null,
      klientPrzyjety,
      slimak,
      slimakPodbil: czasMs !== przedSlimakiem,
    };
    this.odpowiedzi.set(g.id, {
      odp,
      czasMs,
      podwojna: this.podwojnaTeraz.has(g.id),
      diag,
    });
    this._zd('odpowiedz', Object.assign({ id: g.id, przyjeta: true, odp, czasMs, podwojna: this.podwojnaTeraz.has(g.id) }, diag));
    this._sprawdzWszyscy();
    return true;
  }

  _sprawdzWszyscy() {
    if (this.faza !== 'odpowiedz' || this.pauza) return false;
    const online = this._online();
    if (!online.length) return false;
    if (online.every((g) => this.odpowiedzi.has(g.id))) { this._zakonczOdpowiedz('wszyscy'); return true; }
    // (006) Faza trwa dla spóźnionych telefonów; gdy pozostali mają już tylko przeterminowanych — koniec.
    const t = this.teraz();
    if (online.every((g) => this.odpowiedzi.has(g.id) || t >= this._terminGracza(g.id))) {
      this._zakonczOdpowiedz('czas');
      return true;
    }
    return false;
  }

  _joker(g, rodzaj) {
    const q = this.pytanieAkt;
    if (!q || q.final) return false;
    if (rodzaj !== 'podwojna' && rodzaj !== 'polowa') return false;
    if (!g.jokery[rodzaj] || this.odpowiedzi.has(g.id)) return false;
    if (rodzaj === 'podwojna') {
      if (this.faza !== 'pytanie' && this.faza !== 'odpowiedz') return false;
      this.podwojnaTeraz.add(g.id);
    } else {
      if (this.faza !== 'odpowiedz' || q.typ !== 'wybor' || q.odpowiedzi.length < 4) return false;
      // Para ukrytych błędnych odpowiedzi losowana RAZ na pytanie i wspólna dla wszystkich graczy — inaczej
      // dwaj gracze z jokerem porównaliby telefony i wykluczyli wszystkie błędne.
      if (!this.polowaPara) {
        const zle = this._tasuj(q.odpowiedzi.map((_, i) => i).filter((i) => i !== q.poprawna));
        this.polowaPara = zle.slice(0, 2).sort((a, b) => a - b);
      }
      this.ukryte.set(g.id, this.polowaPara.slice());
    }
    g.jokery[rodzaj] = false;
    this._zd('joker', { id: g.id, rodzaj, faza: this.faza, ukryte: rodzaj === 'polowa' ? this.polowaPara.slice() : null });
    return true;
  }

  _mnoznik() {
    return this.rundaNr >= K.RUNDA_PODWOJNA ? K.PUNKTY.mnoznikOstatniejRundy : 1;
  }

  _bonusSerii(seria) {
    return seria >= 2 ? Math.min(K.PUNKTY.seriaMax, K.PUNKTY.seriaZaKrok * (seria - 1)) : 0;
  }

  _zakonczOdpowiedz(powod) {
    const q = this.pytanieAkt;
    const P = K.PUNKTY;
    const wyniki = [];
    const mnoznik = q.final ? 1 : this._mnoznik();

    // Miejsca dla pytań liczbowych.
    // Miejsca dostają tylko odpowiedzi w tolerancji (Gra.rozsadnie) — zły strzał nie wygrywa walkowerem.
    const miejsca = new Map();
    if (q.typ === 'liczba') {
      const odl = [...this.odpowiedzi.entries()]
        .filter(([, o]) => Gra.rozsadnie(o.odp, q.poprawna, q.jednostka))
        .map(([id, o]) => [id, Math.abs(o.odp - q.poprawna)]);
      for (const [id, d] of odl) miejsca.set(id, 1 + odl.filter(([, d2]) => d2 < d).length);
    }

    const log = [];
    for (const g of this.gracze) {
      const o = this.odpowiedzi.get(g.id) || null;
      let poprawnie = false;
      let punkty = 0;
      // (013) rozbicie punktów: tylko składniki, które dotyczą; suma — Gra.sumaRozbicia (=== punkty)
      const rozbicie = {};
      if (o) {
        if (q.typ === 'liczba') {
          const m = miejsca.get(g.id); // undefined = poza tolerancją
          poprawnie = m === 1;
          if (!q.final && m) {
            rozbicie.miejsce = P.liczbaMiejsca[m - 1] || 0;
            if (o.odp === q.poprawna) rozbicie.dokladnie = P.liczbaDokladnie;
            punkty = rozbicie.miejsce + (rozbicie.dokladnie || 0);
          }
        } else {
          poprawnie = o.odp === q.poprawna;
          if (poprawnie && !q.final) {
            const zostalo = Math.max(0, this.czasOdpowiedzi - o.czasMs);
            punkty = Math.round(P.wyborBaza + P.wyborSzybkosc * zostalo / (this.czasOdpowiedzi || 1));
            rozbicie.baza = P.wyborBaza;
            rozbicie.szybkosc = punkty - P.wyborBaza;
          }
        }
      }
      if (q.final) {
        const stawka = this.zaklady.get(g.id) || 0;
        punkty = poprawnie ? stawka : -stawka;
        rozbicie.stawka = punkty;
      } else {
        if (poprawnie) {
          g.seria++;
          const bonus = this._bonusSerii(g.seria);
          if (bonus) rozbicie.seria = bonus;
          punkty += bonus;
        } else {
          g.seria = 0;
        }
        if (mnoznik !== 1) rozbicie.mnoznik = mnoznik;
        if (o && o.podwojna) rozbicie.podwojna = 2;
        punkty *= mnoznik * (o && o.podwojna ? 2 : 1);
      }
      g.punkty += punkty;
      g.zmiana = punkty;
      const w = { id: g.id, odp: o ? o.odp : null, poprawnie, punkty, czasMs: o ? o.czasMs : null, rozbicie };
      log.push(Object.assign({ id: g.id, imie: g.imie, odp: w.odp, poprawnie, punkty, czasMs: w.czasMs, rozbicie, seria: g.seria, suma: g.punkty, online: g.online },
        o ? o.diag : {}, q.final ? { zaklad: this.zaklady.has(g.id) ? this.zaklady.get(g.id) : null } : {}));
      // (010) powód wyniku pytania liczbowego: różnica, czy w tolerancji, miejsce wśród odpowiedzi w tolerancji
      if (q.typ === 'liczba') {
        w.roznica = o ? Math.abs(o.odp - q.poprawna) : null;
        w.wTolerancji = miejsca.has(g.id);
        w.miejsce = miejsca.get(g.id) || null;
      }
      wyniki.push(w);
    }

    let rozklad = null;
    if (q.typ === 'wybor') {
      rozklad = q.odpowiedzi.map(() => 0);
      for (const o of this.odpowiedzi.values()) rozklad[o.odp]++;
    }
    const podium = q.final ? null : this._podium(q, miejsca);
    this.odkrycieStan = {
      poprawna: q.poprawna,
      tekstPoprawnej: LT.tekstPoprawnej(q),
      ciekawostka: q.ciekawostka || null,
      rozklad,
      wyniki,
      podium,
    };
    for (const l of log) {
      const w = wyniki.find((x) => x.id === l.id);
      if (q.typ === 'liczba') Object.assign(l, { roznica: w.roznica, wTolerancji: w.wTolerancji, miejsce: w.miejsce });
    }
    this._zd('wyniki', {
      pytanieId: q.nr, typPytania: q.typ, tresc: q.pytanie, odpowiedzi: q.odpowiedzi || null, poprawna: q.poprawna,
      jednostka: q.jednostka || null, final: !!q.final, runda: q.final ? null : this.rundaNr, pytanieNr: q.final ? null : this.pytanieNr,
      mnoznik, czasOdpowiedzi: this.czasOdpowiedzi, powod, trwala: this.teraz() - this.startOdpowiedzi,
      pulapki: this.rzuty.map((r) => ({ od: r.od, cel: r.cel, rodzaj: r.rodzaj, zablokowane: r.zablokowane })),
      wyniki: log,
      podium,
    });
    const kw = [
      this._wariant(powod === 'wszyscy' ? 'wszyscyOdpowiedzieli' : 'czasMinal'),
      LT.kwestiaOdkrycia(q),
      LT.kwestiaCiekawostki(q),
    ].filter(Boolean);
    this._powiedz(kw, q.ai ? [LT.kwestiaOdkrycia(q), LT.kwestiaCiekawostki(q)] : []);
    const c = K.CZASY;
    this._ustawFaze('odkrycie', this._czas(Math.max(c.odkrycieMin, this._czasCzytania(kw) + c.odkrycieZapas)));
  }

  /**
   * (015) Podium po pytaniu: wszystkie poprawne odpowiedzi od najlepszej. `wybor`: według `czasMs` (tego samego, który
   * liczy punkty, ze Ślimakiem); miejsce z dokładnością do 0,1 s, remis = to samo miejsce. `liczba`: tylko w tolerancji,
   * miejsce = miejsce punktowe (bliżej = wyżej), przy równej odległości szybszy stoi wyżej, ale z tym samym miejscem.
   * Kolejność w obrębie remisu: dokładny czas, potem kto pierwszy odpowiedział.
   */
  _podium(q, miejsca) {
    const lista = [];
    let i = 0;
    for (const [id, o] of this.odpowiedzi) {
      i++;
      if (q.typ === 'liczba') {
        if (!miejsca.has(id)) continue;
        lista.push({ id, miejsce: miejsca.get(id), czasMs: o.czasMs, odp: o.odp, roznica: Math.abs(o.odp - q.poprawna), i });
      } else if (o.odp === q.poprawna) {
        lista.push({ id, miejsce: 0, czasMs: o.czasMs, i });
      }
    }
    if (q.typ !== 'liczba') {
      for (const x of lista) x.miejsce = 1 + lista.filter((y) => K.dziesiate(y.czasMs) < K.dziesiate(x.czasMs)).length;
    }
    lista.sort((a, b) => a.miejsce - b.miejsce || a.czasMs - b.czasMs || a.i - b.i);
    return lista.map((x) => { const p = Object.assign({}, x); delete p.i; return p; });
  }

  _wejdzRanking(poKonkurencji) {
    this.pytanieAkt = null;
    this.odkrycieStan = null;
    // (018) Ranking po konkurencji: krótszy, bez lektora; potem już kategoria następnej rundy.
    this.poKonkurencji = !!poKonkurencji;
    if (poKonkurencji) {
      this.konk = null;
      this._powiedz([]);
      this._ustawFaze('ranking', this._czas(K.CZASY.rankingPoKonkurencji));
      return;
    }
    this._powiedz([this._wariant('ranking')]);
    this._ustawFaze('ranking', this._czas(K.CZASY.ranking));
  }

  // ───────────────────────── (018) mini-konkurencje między rundami ─────────────────────────

  /** Czy po tym rankingu gramy konkurencję: włączone (opcja silnika, konfig, zestaw) i online ≥ 2. */
  _konkurencjaTeraz() {
    if (!this.konkTresci || K.KONKURENCJE_WLACZONE === false || this.zestaw.konkurencje === false) return false;
    const online = this._online().length;
    return online >= 2 && KK.dostepneRodzaje(this.konkTresci, online).length > 0;
  }

  /**
   * Rodzaj bez powtórzeń w grze (gdy zabraknie — od nowa, ale nie ten sam co ostatnio) i treść bez powtórzeń w pokoju.
   * (022) Rodzaj z `minGraczy` (Kto to napisał?) tylko przy tylu graczach online.
   */
  _losujKonkurencje() {
    const dostepne = KK.dostepneRodzaje(this.konkTresci, this._online().length);
    let wolne = dostepne.filter((r) => !this.konkRodzajeUzyte.has(r));
    if (!wolne.length) {
      this.konkRodzajeUzyte.clear();
      wolne = dostepne.length > 1 ? dostepne.filter((r) => r !== this.konkOstatni) : dostepne;
    }
    const rodzaj = this._wybierz(wolne);
    this.konkRodzajeUzyte.add(rodzaj);
    this.konkOstatni = rodzaj;
    let tresc = null;
    if (!K.KONKURENCJE[rodzaj].bezTresci) {
      const wszystkie = this.konkTresci[rodzaj];
      const uzyte = this.konkTresciUzyte[rodzaj];
      let nry = wszystkie.map((_, i) => i).filter((i) => !uzyte.has(i));
      if (!nry.length) { uzyte.clear(); nry = wszystkie.map((_, i) => i); }
      const nr = this._wybierz(nry);
      uzyte.add(nr);
      tresc = wszystkie[nr];
    }
    return { rodzaj, tresc };
  }

  _wejdzKonkurencja() {
    const { rodzaj, tresc } = this._losujKonkurencje();
    // krok (022): numer okna odpowiedzi w tej konkurencji (karta, tura) — telefon dokleja go do wiadomości
    const k = { nr: ++this.konkLicznik, rodzaj, tresc, etap: 'zapowiedz', akcje: new Map(), licznik: 0, pokazane: null, wynik: null, krok: 0 };
    if (rodzaj === 'kto') {
      k.pisanie = k.akcje; // id → { odp: tekst | null }
      k.karty = [];        // [{ autor, tekst, typy: Map id → { na, udawane } }]
      k.karta = -1;
      k.uczestnicy = [];   // kogo można typować (gracze z chwili końca pisania)
    } else if (rodzaj === 'zapamietaj') {
      k.tury = [];         // [{ siatka, typ: 'nie'|'pozycja', pozycja, opcje, poprawna, akcje }]
    }
    if (rodzaj === 'uloz') {
      // pokazane[i] = właściwa pozycja i-tego pokazanego elementu; nigdy już ułożone
      let p = [0, 1, 2, 3];
      for (let n = 0; n < 20 && p.every((x, i) => x === i); n++) p = this._tasuj([0, 1, 2, 3]);
      if (p.every((x, i) => x === i)) p = [1, 0, 3, 2];
      k.pokazane = p;
    }
    this.konk = k;
    this.pytanieAkt = null;
    this.odkrycieStan = null;
    this.kategoriaStan = null;
    this._zd('konkurencja', { konkurencja: k.nr, rodzaj, runda: this.rundaNr, tresc, pokazane: k.pokazane });
    const klucz = { refleks: 'konkurencjaRefleks', uloz: 'konkurencjaUloz', wiekszosc: 'konkurencjaWiekszosc', kto: 'konkurencjaKto', zapamietaj: 'konkurencjaZapamietaj' }[rodzaj];
    this._powiedz(klucz ? [this._wariant(klucz)] : []);
    this._ustawFaze('konkurencja', this._czas(K.CZASY.konkurencjaZapowiedz));
  }

  /** Start gry. Refleks: najpierw czerwone na losowy czas (koniec fazy tajny), dopiero potem zielone (_grajKonkurencje). */
  _wejdzKonkurencjaGra() {
    const k = this.konk;
    const c = K.CZASY;
    if (k.rodzaj === 'refleks') {
      k.etap = 'czekaj';
      this._konkBezOkna();
      this._ustawFaze('konkurencja_gra', this._czas(c.refleksCzekajMin + this.losuj() * (c.refleksCzekajMax - c.refleksCzekajMin)));
      return;
    }
    if (k.rodzaj === 'kto') return this._grajKonkurencje(c.ktoPisz, [LT.kwestiaKonkurencji('kto', k.tresc)], 'pisz');
    if (k.rodzaj === 'zapamietaj') return this._zapNowaTura();
    this._grajKonkurencje(k.rodzaj === 'uloz' ? c.uloz : c.wiekszosc, [LT.kwestiaKonkurencji(k.rodzaj, k.tresc)]);
  }

  /** Okno odpowiedzi: te same pola co faza `odpowiedz` (startOdpowiedzi, czasOdpowiedzi, pokazano), więc ten sam uczciwy czas. */
  _grajKonkurencje(ms, kwestie, etap) {
    const k = this.konk;
    k.etap = etap || (k.rodzaj === 'refleks' ? 'teraz' : 'gra');
    const czas = this._czas(ms);
    this.startOdpowiedzi = this.teraz();
    this.czasOdpowiedzi = czas;
    this.pokazano = new Map();
    this._powiedz(kwestie);
    this._ustawFaze('konkurencja_gra', czas);
  }

  /** (022) Etap bez okna odpowiedzi (czerwone Refleksu, siatka, odsłona): żadnych terminów graczy. */
  _konkBezOkna(kwestie) {
    this.startOdpowiedzi = 0;
    this.czasOdpowiedzi = 0;
    this.pokazano = new Map();
    this._powiedz(kwestie || []);
  }

  /** (022) Nowe okno odpowiedzi w tej samej konkurencji (karta, tura): własna mapa akcji i kolejny `krok`. */
  _konkNowyKrok(akcje) {
    const k = this.konk;
    k.akcje = akcje;
    k.licznik = 0;
    k.krok++;
  }

  /** (022) Koniec etapu `konkurencja_gra` (czas, `dalej` albo wszyscy zagrali) → następny etap albo wynik. */
  _konkKoniecEtapu() {
    const k = this.konk;
    const c = K.CZASY;
    switch (k.etap) {
      case 'czekaj': return this._grajKonkurencje(c.refleksOkno, []);
      case 'pisz': return this._ktoKarty();
      case 'typuj': return this._konkOdslona(c.ktoOdslona);
      case 'patrz': {
        const t = k.tury[k.tury.length - 1];
        return this._grajKonkurencje(c.zapamietajPytanie, [LT.kwestiaZapamietaj(t.typ, t.pozycja)], 'pytanie');
      }
      case 'pytanie': return this._konkOdslona(c.zapamietajOdslona);
      case 'odslona':
        if (k.rodzaj === 'kto') return this._ktoNastepnaKarta();
        if (k.tury.length < K.ZAPAMIETAJ.tur) return this._zapNowaTura();
        return this._zakonczKonkurencje();
      default: return this._zakonczKonkurencje();
    }
  }

  _konkOdslona(ms) {
    this.konk.etap = 'odslona';
    this._konkBezOkna();
    this._ustawFaze('konkurencja_gra', this._czas(ms));
  }

  /** (022) Kto to napisał?: po pisaniu losowo najwyżej KTO_KART wpisów; bez wpisów od razu wynik. */
  _ktoKarty() {
    const k = this.konk;
    const wpisy = [];
    for (const [id, a] of k.pisanie) if (a.odp) wpisy.push({ autor: id, tekst: a.odp, typy: null });
    k.uczestnicy = this.gracze.map((g) => g.id);
    k.karty = this._tasuj(wpisy).slice(0, K.KTO_KART);
    k.karta = -1;
    this._zd('kto_karty', { konkurencja: k.nr, wpisow: wpisy.length, karty: k.karty.map((x) => ({ autor: x.autor, tekst: x.tekst })) });
    if (!k.karty.length) return this._zakonczKonkurencje();
    return this._ktoNastepnaKarta();
  }

  _ktoNastepnaKarta() {
    const k = this.konk;
    k.karta++;
    if (k.karta >= k.karty.length) return this._zakonczKonkurencje();
    const karta = k.karty[k.karta];
    karta.typy = new Map();
    this._konkNowyKrok(karta.typy);
    this._grajKonkurencje(K.CZASY.ktoTypuj, k.karta === 0 ? [this._wariant('ktoTypuj')] : [], 'typuj');
  }

  /** (022) Zapamiętaj: nowa siatka (6 z puli) i pytanie; 1. tura losuje typ, 2. ma drugi. Najpierw siatka na TV (patrz). */
  _zapNowaTura() {
    const k = this.konk;
    const Z = K.ZAPAMIETAJ;
    const pula = this._tasuj(Z.emoji);
    const siatka = pula.slice(0, Z.siatka);
    const typ = !k.tury.length ? (this.losuj() < 0.5 ? 'nie' : 'pozycja') : (k.tury[0].typ === 'nie' ? 'pozycja' : 'nie');
    let dobry;
    let pozycja = null;
    let reszta;
    if (typ === 'nie') {
      dobry = pula[Z.siatka];
      reszta = siatka;
    } else {
      pozycja = this._los(Z.siatka);
      dobry = siatka[pozycja];
      reszta = siatka.filter((_, i) => i !== pozycja);
    }
    const opcje = this._tasuj([dobry].concat(this._tasuj(reszta).slice(0, Z.opcji - 1)));
    const t = { siatka, typ, pozycja, opcje, poprawna: opcje.indexOf(dobry), akcje: new Map() };
    k.tury.push(t);
    this._konkNowyKrok(t.akcje);
    k.etap = 'patrz';
    this._zd('zapamietaj_tura', { konkurencja: k.nr, tura: k.tury.length, siatka, typ, pozycja, opcje, poprawna: t.poprawna });
    this._konkBezOkna(k.tury.length === 1 ? [this._wariant('zapamietajPatrz')] : []);
    this._ustawFaze('konkurencja_gra', this._czas(K.CZASY.zapamietajPatrz));
  }

  _oknoKonkurencji() {
    return this.faza === 'konkurencja_gra' && !!this.konk && ETAPY_OKNA.includes(this.konk.etap);
  }

  /** {t:'konkurencja', k, pokazano:true} — telefon narysował zielone / elementy. Jak `_pokazano` (006). */
  _konkPokazano(g, nr, krok) {
    const t = this._zegarGry(); // (019) w pauzie: chwila jej startu
    const k = this.konk;
    const odmowa = (powod) => { this._zd('konkurencja_pokazano', { id: g.id, przyjete: false, powod }); return false; };
    if (!this._oknoKonkurencji()) return odmowa('faza ' + this.faza + (k ? '/' + k.etap : ''));
    if (nr !== k.nr) return odmowa('inna konkurencja');
    if (krok != null && krok !== k.krok) return odmowa('inny krok'); // (022)
    if (this.pokazano.has(g.id)) return odmowa('duplikat');
    if (k.akcje.has(g.id)) return odmowa('już zagrał');
    if (this.koniecFazy != null && t >= this.koniecFazy) return odmowa('po końcu fazy');
    const start = Math.min(this.startOdpowiedzi + this._czas(K.CZASY.pokazanoMax), Math.max(this.startOdpowiedzi, t));
    this.pokazano.set(g.id, start);
    const termin = start + this.czasOdpowiedzi;
    this._zd('konkurencja_pokazano', { id: g.id, przyjete: true, odebrano: t - this.startOdpowiedzi, startGracza: start - this.startOdpowiedzi });
    if (this.koniecFazy != null && termin > this.koniecFazy) this.koniecFazy = termin;
    return true;
  }

  /**
   * {t:'konkurencja', k, …}: Refleks `{tap:true, zielone}` (zielone:false albo tapnięcie przed zielonym = falstart),
   * Ułóż `{kolejnosc:[4 numery pokazanych elementów]}`, Jak większość `{nr}`; zawsze opcjonalnie `czasMs` (006).
   */
  _konkAkcja(g, msg) {
    const t = this.teraz();
    const k = this.konk;
    const odmowa = (powod) => { this._zd('konkurencja_akcja', { id: g.id, przyjeta: false, powod }); return false; };
    if (this.faza !== 'konkurencja_gra' || !k) return odmowa('faza ' + this.faza);
    if (msg.k !== k.nr) return odmowa('inna konkurencja');
    if (msg.krok != null && msg.krok !== k.krok) return odmowa('inny krok'); // (022) spóźnione z poprzedniej karty / tury
    if (!this._oknoKonkurencji() && k.etap !== 'czekaj') return odmowa('etap ' + k.etap);
    if (k.akcje.has(g.id)) return odmowa('duplikat');
    if (k.rodzaj === 'refleks') {
      if (msg.tap !== true) return odmowa('brak tapnięcia');
      // Falstart rozstrzyga to, co widział telefon: tapnięcie na czerwonym może dojść, gdy serwer ma już zielone.
      if (k.etap === 'czekaj' || msg.zielone === false) {
        k.akcje.set(g.id, { odp: null, czasMs: null, falstart: true, i: ++k.licznik, diag: { etap: k.etap } });
        this._zd('konkurencja_akcja', { id: g.id, przyjeta: true, falstart: true, etap: k.etap });
        this._sprawdzKonkurencje();
        return true;
      }
    }
    if (this.koniecFazy != null && t >= this.koniecFazy) return odmowa('po końcu fazy');
    if (t >= this._terminGracza(g.id)) return odmowa('po terminie gracza');
    let odp = true;
    if (k.rodzaj === 'uloz') {
      const x = msg.kolejnosc;
      const n = KK.ULOZ_ELEMENTOW;
      if (!Array.isArray(x) || x.length !== n || !x.every((v) => Number.isInteger(v) && v >= 0 && v < n) || new Set(x).size !== n) {
        return odmowa('zła kolejność');
      }
      odp = x.slice();
    } else if (k.rodzaj === 'wiekszosc') {
      if (!Number.isInteger(msg.nr) || msg.nr < 0 || msg.nr >= k.tresc.opcje.length) return odmowa('zły numer');
      odp = msg.nr;
    } else if (k.rodzaj === 'zapamietaj') {
      const t = k.tury[k.tury.length - 1];
      if (!Number.isInteger(msg.nr) || msg.nr < 0 || msg.nr >= t.opcje.length) return odmowa('zły numer');
      odp = msg.nr;
    } else if (k.rodzaj === 'kto' && k.etap === 'pisz') {
      // (022) koniec zdania: oczyszczony jak przemowa, ≤ MAX_KTO; pusty albo {pomin:true} = pominięcie
      if (msg.tekst != null && typeof msg.tekst !== 'string') return odmowa('zły tekst');
      odp = msg.pomin === true ? null : Gra.oczyscTekst(typeof msg.tekst === 'string' ? msg.tekst.replace(/[<>]/g, ' ') : null, K.MAX_KTO);
    } else if (k.rodzaj === 'kto') {
      // (022) typ autora: ktoś z uczestników, nie ja. Autor karty też „typuje” (dla niepoznaki) — bez punktów.
      const karta = k.karty[k.karta];
      if (typeof msg.na !== 'string' || msg.na === g.id || !k.uczestnicy.includes(msg.na)) return odmowa('zły typ');
      odp = { na: msg.na, udawane: karta.autor === g.id };
    }
    const startGracza = this._startGracza(g.id);
    const czasSerwera = Math.max(0, t - startGracza);
    const kl = msg.czasMs;
    const klientPrzyjety = typeof kl === 'number' && Number.isFinite(kl) && kl <= czasSerwera && kl >= czasSerwera - K.CZASY.tolerancjaKlienta;
    const czasMs = klientPrzyjety ? Math.max(0, Math.round(kl)) : czasSerwera;
    const diag = { odebrano: t - this.startOdpowiedzi, startGracza: startGracza - this.startOdpowiedzi, pokazano: this.pokazano.has(g.id),
      czasSerwera, czasKlienta: typeof kl === 'number' ? kl : null, klientPrzyjety };
    k.akcje.set(g.id, { odp, czasMs, falstart: false, i: ++k.licznik, diag });
    this._zd('konkurencja_akcja', Object.assign({ id: g.id, przyjeta: true, odp, czasMs }, diag));
    this._sprawdzKonkurencje();
    return true;
  }

  /**
   * Wszyscy online zagrali (albo minął im własny czas) → koniec etapu (następna karta / tura albo wynik). Refleks na
   * czerwonym: tylko gdy wszyscy zrobili falstart. Etapy bez okna (siatka, odsłona) trwają swój czas.
   */
  _sprawdzKonkurencje() {
    if (this.faza !== 'konkurencja_gra' || !this.konk || this.pauza) return false;
    const k = this.konk;
    if (k.etap !== 'czekaj' && !this._oknoKonkurencji()) return false;
    const online = this._online();
    if (!online.length) return false;
    const t = this.teraz();
    const okno = k.etap !== 'czekaj';
    if (!online.every((g) => k.akcje.has(g.id) || (okno && t >= this._terminGracza(g.id)))) return false;
    if (k.etap === 'czekaj') this._zakonczKonkurencje();
    else this._konkKoniecEtapu();
    return true;
  }

  _zakonczKonkurencje() {
    const k = this.konk;
    k.etap = 'wynik';
    const r = KK.rozstrzygnij(k.rodzaj, k.akcje, { pokazane: k.pokazane, opcje: k.tresc && k.tresc.opcje, tury: k.tury, karty: k.karty });
    const naPodium = new Map(r.podium.map((p) => [p.id, p]));
    const wyniki = [];
    const log = [];
    const zaMiejsca = !!K.KONKURENCJE[k.rodzaj].punktyZaMiejsca;
    for (const g of this.gracze) {
      // (022) odp: Kto — mój koniec zdania; Zapamiętaj — numery odpowiedzi w turach (null = brak)
      const a = k.rodzaj === 'kto' ? k.pisanie.get(g.id) || null : k.rodzaj === 'zapamietaj' ? null : k.akcje.get(g.id) || null;
      const p = naPodium.get(g.id) || null;
      let rozbicie = {};
      if (a && a.falstart) rozbicie.falstart = K.PUNKTY.falstart;
      else if (zaMiejsca && p && p.punkty) rozbicie.konkurencja = p.punkty;
      else if (k.rodzaj === 'kto' && r.rozbicia.has(g.id)) rozbicie = Object.assign({}, r.rozbicia.get(g.id));
      const punkty = Gra.sumaRozbicia(rozbicie);
      g.punkty += punkty;
      g.zmiana = punkty;
      const w = { id: g.id, odp: a ? a.odp : null, czasMs: a ? a.czasMs : null, falstart: !!(a && a.falstart),
        miejsce: p ? p.miejsce : null, punkty, rozbicie };
      if (k.rodzaj === 'uloz') w.trafione = a ? r.trafione.get(g.id) : null;
      if (k.rodzaj === 'zapamietaj') {
        w.odp = k.tury.map((t) => (t.akcje.has(g.id) ? t.akcje.get(g.id).odp : null));
        w.trafione = r.trafione.has(g.id) ? r.trafione.get(g.id) : null;
        w.czasMs = p ? p.czasMs : null;
      }
      if (k.rodzaj === 'kto') {
        w.czasMs = null;
        w.trafione = r.trafione.get(g.id) || 0;
        w.rozpoznali = r.rozpoznali.get(g.id) || 0;
      }
      wyniki.push(w);
      log.push(Object.assign({ imie: g.imie }, w, { suma: g.punkty, online: g.online }, a ? a.diag : {}));
    }
    k.wynik = { podium: r.podium, wyniki, rozklad: r.rozklad, zwycieskie: r.zwycieskie };
    this._zd('konkurencja_wyniki', {
      konkurencja: k.nr, rodzaj: k.rodzaj, runda: this.rundaNr, tresc: k.tresc, pokazane: k.pokazane,
      czasOdpowiedzi: this.czasOdpowiedzi, rozklad: r.rozklad, zwycieskie: r.zwycieskie, podium: r.podium, wyniki: log,
      karty: k.karty ? this._kartyKto(true) : undefined, tury: k.tury ? this._turyZapamietaj() : undefined,
    });
    this._powiedz([this._wariant('konkurencjaWynik')]);
    this._ustawFaze('konkurencja_wynik', this._czas(K.CZASY.konkurencjaWynik));
  }

  _jaKonkurencja(id) {
    const k = this.konk;
    const a = k.akcje.get(id) || null;
    const okno = this._oknoKonkurencji();
    const kopia = (x) => (Array.isArray(x) ? x.slice() : x && typeof x === 'object' ? Object.assign({}, x) : x);
    const out = {
      zagrane: !!a, falstart: !!(a && a.falstart), odp: a ? kopia(a.odp) : null,
      czasMs: a ? a.czasMs : null, pokazano: okno && this.pokazano.has(id), koniec: okno ? this._terminGracza(id) : null,
    };
    if (k.rodzaj === 'kto') {
      // (022) moja karta (w typowaniu i odsłonie) — tylko ja to wiem; mój koniec zdania przez całą konkurencję
      const karta = k.karta >= 0 ? k.karty[k.karta] : null;
      out.mojaKarta = !!(karta && karta.autor === id && (k.etap === 'typuj' || k.etap === 'odslona'));
      const w = k.pisanie.get(id);
      out.mojTekst = w ? w.odp : null;
      out.napisane = !!w;
    }
    return out;
  }

  /** (022) Karty Kto to napisał? do migawki/logu: autor i typy tylko odsłoniętych (`wszystkie` = log, wynik). */
  _kartyKto(wszystkie) {
    const k = this.konk;
    return k.karty.map((x, i) => {
      const jawna = wszystkie || i < k.karta || (i === k.karta && k.etap !== 'typuj');
      return {
        tekst: x.tekst,
        autor: jawna ? x.autor : null,
        typy: jawna && x.typy ? [...x.typy].filter(([, a]) => !a.odp.udawane).map(([id, a]) => ({ id, na: a.odp.na, trafil: a.odp.na === x.autor })) : null,
      };
    });
  }

  /** (022) Tury Zapamiętaj (wynik, log): siatka, pytanie, opcje, dobra (indeks poprawnej opcji). */
  _turyZapamietaj() {
    return this.konk.tury.map((t) => ({ siatka: t.siatka.slice(), typ: t.typ, pozycja: t.pozycja, opcje: t.opcje.slice(), dobra: t.poprawna }));
  }

  _migawkaKonkurencji() {
    const k = this.konk;
    if (!k || !FAZY_KONKURENCJI.includes(this.faza)) return null;
    const m = K.KONKURENCJE[k.rodzaj];
    const gra = this.faza !== 'konkurencja'; // treść dopiero od startu gry
    const out = {
      nr: k.nr, rodzaj: k.rodzaj, ikona: m.ikona, nazwa: m.nazwa, zasady: m.zasady, etap: k.etap, krok: k.krok,
      punktyZaMiejsca: !!m.punktyZaMiejsca,
      polecenie: gra && k.rodzaj === 'uloz' ? k.tresc.polecenie : null,
      elementy: gra && k.rodzaj === 'uloz' ? k.pokazane.map((p) => k.tresc.elementy[p]) : null,
      pytanie: gra && k.rodzaj === 'wiekszosc' ? k.tresc.pytanie : null,
      opcje: gra && k.rodzaj === 'wiekszosc' ? k.tresc.opcje.slice() : null,
      zdanie: gra && k.rodzaj === 'kto' ? k.tresc.zdanie : null, // (022)
      karta: null, // (022) Kto: bieżąca karta { nr, z, tekst, autor (od odsłony), typy (od odsłony) }
      kandydaci: null, // (022) Kto: kogo można typować (id)
      tura: null, // (022) Zapamiętaj: { nr, z, typ, pozycja, siatka (patrz/odsłona), opcje (pytanie/odsłona), dobra (odsłona), odpowiedzi (odsłona) }
      czas: this._oknoKonkurencji() ? this.czasOdpowiedzi : null,
      wynik: null,
    };
    if (k.rodzaj === 'kto' && this.faza === 'konkurencja_gra' && k.karta >= 0 && k.karta < k.karty.length) {
      const x = this._kartyKto(false)[k.karta];
      out.karta = Object.assign({ nr: k.karta + 1, z: k.karty.length }, x);
      out.kandydaci = k.uczestnicy.filter((id) => this._gracz(id));
    }
    if (k.rodzaj === 'zapamietaj' && this.faza === 'konkurencja_gra' && k.tury.length) {
      const t = k.tury[k.tury.length - 1];
      const odslona = k.etap === 'odslona';
      out.tura = {
        nr: k.tury.length, z: K.ZAPAMIETAJ.tur, typ: k.etap === 'patrz' ? null : t.typ, pozycja: k.etap === 'patrz' ? null : t.pozycja,
        siatka: k.etap === 'patrz' || odslona ? t.siatka.slice() : null,
        opcje: k.etap === 'patrz' ? null : t.opcje.slice(),
        dobra: odslona ? t.poprawna : null, // nie „poprawna”: ten klucz w migawce jest tylko w odkryciu
        odpowiedzi: odslona ? [...t.akcje].map(([id, a]) => ({ id, odp: a.odp, dobrze: a.odp === t.poprawna, czasMs: a.czasMs })) : null,
      };
    }
    if (k.wynik && this.faza === 'konkurencja_wynik') {
      out.wynik = {
        podium: k.wynik.podium.map((p) => Object.assign({}, p)),
        wyniki: k.wynik.wyniki.map((w) => Object.assign({}, w, { odp: Array.isArray(w.odp) ? w.odp.slice() : w.odp, rozbicie: Object.assign({}, w.rozbicie) })),
        rozklad: k.wynik.rozklad ? k.wynik.rozklad.slice() : null,
        zwycieskie: k.wynik.zwycieskie ? k.wynik.zwycieskie.slice() : null,
        // Ułóż: właściwa kolejność (teksty i podpisy) oraz właściwe miejsce każdego pokazanego elementu
        ulozenie: k.rodzaj === 'uloz' ? { elementy: k.tresc.elementy.slice(), podpisy: k.tresc.podpisy ? k.tresc.podpisy.slice() : null, pokazane: k.pokazane.slice() } : null,
        karty: k.rodzaj === 'kto' ? this._kartyKto(true) : null, // (022)
        tury: k.rodzaj === 'zapamietaj' ? this._turyZapamietaj() : null, // (022)
      };
    }
    return out;
  }

  _wejdzZaklad() {
    this.pytanieAkt = null;
    this.odkrycieStan = null;
    this.zaklady = new Map();
    this.kategoriaStan = { wybierajacy: null, opcje: [this.plan.final.kategoria], wybrana: 0 };
    this._powiedz([this._wariant('zapowiedzFinalu')]);
    this._ustawFaze('zaklad', this._czas(K.CZASY.zaklad));
  }

  _zaklad(g, kwota) {
    if (this.faza !== 'zaklad') return false;
    const n = typeof kwota === 'string' ? Number(kwota) : kwota;
    if (typeof n !== 'number' || !Number.isFinite(n)) return false;
    const max = Math.max(0, g.punkty);
    this.zaklady.set(g.id, Math.min(max, Math.max(0, Math.floor(n))));
    this._zd('zaklad', { id: g.id, kwota: n, przyjeta: this.zaklady.get(g.id), punkty: g.punkty });
    return true;
  }

  // (008) Koniec: lektor ogłasza zwycięzcę (remis — wszystkich z 1. miejsca), zwycięzca ma CZASY.przemowa na
  // wiadomość do wszystkich; przy remisie pisze pierwszy (online) w kolejności tabeli. Po przemowie (albo jej braku)
  // lektor czyta „<imię> mówi: …” i kwestię `koniec`.
  _wejdzKoniec() {
    this.pytanieAkt = null;
    this.odkrycieStan = null;
    this.kategoriaStan = null;
    this._ustawFaze('koniec', null);
    const tabela = this.gracze.map((g, i) => ({ g, i })).sort((a, b) => b.g.punkty - a.g.punkty || a.i - b.i).map((x) => x.g);
    this._zd('koniec_gry', { ranking: tabela.map((g) => ({ id: g.id, imie: g.imie, punkty: g.punkty, online: g.online })) });
    if (!tabela.length) { this._powiedz([this._wariant('koniec')]); return; }
    const max = tabela[0].punkty;
    const zwyciezcy = tabela.filter((g) => g.punkty === max);
    const autor = zwyciezcy.find((g) => g.online) || null;
    const ogloszenie = LT.kwestiaZwyciezcy(zwyciezcy.map((g) => g.imie));
    const t = this.teraz();
    if (!autor) {
      this._powiedz([ogloszenie, this._wariant('koniec')], [ogloszenie]);
      return;
    }
    this.przemowaStan = {
      autor: autor.id, zwyciezcy: zwyciezcy.map((g) => g.id), od: t, doKiedy: t + this._czas(K.CZASY.przemowa),
      tekst: null, trwa: true, powiedziana: false,
    };
    this._powiedz([ogloszenie], [ogloszenie]);
  }

  /** Wiadomość od zwycięzcy: bez znaków sterujących i linków, ≤ MAX_PRZEMOWA znaków; pusta = brak przemowy. */
  static oczyscPrzemowe(x) { return Gra.oczyscTekst(x, K.MAX_PRZEMOWA); }

  /** (021) Temat od gracza: jak przemowa, do MAX_TEMAT znaków, bez nawiasów ostrych (temat idzie do promptu jako dane). */
  static oczyscTemat(x) {
    return Gra.oczyscTekst(typeof x === 'string' ? x.replace(/[<>]/g, ' ') : x, K.MAX_TEMAT);
  }

  static oczyscTekst(x, max) {
    if (typeof x !== 'string') return null;
    const sterujacy = (c) => c < 32 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) ||
      (c >= 0x2028 && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
    const s = Array.from(x).map((ch) => (sterujacy(ch.codePointAt(0)) ? ' ' : ch)).join('')
      .replace(/\b(?:https?:\/\/|www\.)\S*/gi, ' ')
      .replace(/\s+/g, ' ').trim();
    const c = Array.from(s).slice(0, max).join('').trim();
    return c || null;
  }

  _przemowa(g, tekst) {
    const p = this.przemowaStan;
    if (this.faza !== 'koniec' || !p || !p.trwa || p.autor !== g.id) return false;
    if (this.teraz() > p.doKiedy + K.CZASY.tolerancjaKlienta) return false;
    if (tekst != null && typeof tekst !== 'string') return false;
    p.tekst = Gra.oczyscPrzemowe(tekst);
    p.trwa = false;
    this._sprawdzPrzemowe();
    return true;
  }

  /**
   * Zamyka okno po czasie i — gdy lektor skończył ogłaszać zwycięzcę (albo nie ma TV / minął limit) — każe
   * przeczytać przemowę. Zwraca true, gdy stan się zmienił.
   */
  _sprawdzPrzemowe() {
    const p = this.przemowaStan;
    if (this.faza !== 'koniec' || !p || p.powiedziana) return false;
    const t = this.teraz();
    let zmiana = false;
    if (p.trwa) {
      if (t <= p.doKiedy + K.CZASY.tolerancjaKlienta) return false;
      p.trwa = false;
      zmiana = true;
    }
    const lektorGotowy = this.ekrany === 0 || this.lektorKoniec != null ||
      t >= Math.max(p.doKiedy, p.od) + this._czas(K.LIMIT_CZEKANIA_NA_LEKTORA);
    if (!lektorGotowy) return zmiana;
    p.powiedziana = true;
    const autor = this._gracz(p.autor);
    const kw = [];
    const zywe = [];
    if (p.tekst && autor) {
      const k = LT.kwestiaPrzemowy(autor.imie, p.tekst);
      kw.push(k);
      zywe.push(k);
    }
    kw.push(this._wariant('koniec'));
    this._powiedz(kw, zywe);
    return true;
  }

  _zakonczFaze(powod) {
    switch (this.faza) {
      case 'zaczynamy': return this._wejdzKategoria();
      case 'kategoria': return this._zakonczKategoria();
      case 'przeszkadzajki': return this.rzuty.length ? this._wejdzAtaki() : this._wejdzPytanie(this.nastepne);
      case 'ataki': return this._wejdzPytanie(this.nastepne);
      case 'pytanie': return this._wejdzOdpowiedz();
      case 'odpowiedz': return this._zakonczOdpowiedz('czas');
      case 'odkrycie': {
        const q = this.pytanieAkt;
        if (q.final) return this._wejdzKoniec();
        if (this.pytanieNr < this.pytaniaRundy.length) return this._przedPytaniem(this.pytaniaRundy[this.pytanieNr]);
        return this._wejdzRanking();
      }
      // (018) ranking → konkurencja → gra → wynik → ranking (krótki) → kategoria; tylko między rundami, nie przed finałem
      case 'konkurencja': return this._wejdzKonkurencjaGra();
      case 'konkurencja_gra': return this._konkKoniecEtapu(); // (022) etapy: karty, tury, odsłony
      case 'konkurencja_wynik': return this._wejdzRanking(true);
      case 'ranking':
        if (this.rundaNr < this.plan.rundy) {
          if (!this.poKonkurencji && this._konkurencjaTeraz()) return this._wejdzKonkurencja();
          return this._wejdzKategoria();
        }
        if (this.plan.final) return this._wejdzZaklad();
        return this._wejdzKoniec();
      case 'zaklad':
        this.kategoriaStan = null;
        return this._wejdzPytanie(this.plan.final);
      default:
        this.koniecFazy = null;
    }
  }

  // ───────────────────────── migawka ─────────────────────────

  /** (021) Mój temat: { tekst, stan, mozeZnowu } albo null. Treść wygenerowanego pytania nigdy tu nie trafia. */
  _mojTemat(id) {
    const r = this.tematy.get(id);
    if (!r) return null;
    const mozeZnowu = ['odrzucony', 'blad'].includes(r.stan) && r.proby < K.TEMATY_PROB_NA_GRACZA && this.zbieranieTematow();
    return { tekst: r.tekst, stan: r.stan, mozeZnowu };
  }

  _odpowiedzial(id) {
    if (FAZY_PYTANIA.includes(this.faza)) return this.odpowiedzi.has(id);
    if (this.faza === 'zaklad') return this.zaklady.has(id);
    if (this.faza === 'konkurencja_gra' && this.konk) return this.konk.akcje.has(id); // (018) zagrał (też falstart)
    return false;
  }

  /** Pełny stan dla klienta: dlaKogo = 'tv' albo id gracza (wtedy z polem `ja`). */
  migawka(dlaKogo) {
    const wRundzie = this.plan && this.rundaNr > 0 &&
      (['kategoria', 'ranking', ...FAZY_PRZED_PYTANIEM, ...FAZY_KONKURENCJI].includes(this.faza) || (FAZY_PYTANIA.includes(this.faza) && this.pytanieAkt && !this.pytanieAkt.final));
    // (010) Wybór jest tajny: podniesiona Tarcza do odsłonięcia wygląda dla innych jak niewykorzystana.
    const wybor = this.faza === 'przeszkadzajki';
    const gracze = this.gracze
      .map((g, i) => ({ g, i }))
      .sort((a, b) => b.g.punkty - a.g.punkty || a.i - b.i)
      .map(({ g }) => ({
        id: g.id, imie: g.imie, awatar: g.awatar, kolor: g.kolor,
        punkty: g.punkty, zmiana: g.zmiana, seria: g.seria, online: g.online,
        odpowiedzial: this._odpowiedzial(g.id),
        jokery: { podwojna: g.jokery.podwojna, polowa: g.jokery.polowa },
        tarcza: g.tarcza || (wybor && this._tarczaNa(g.id)), // (012) czy ma jeszcze Tarczę na tę grę
        zdecydowal: wybor && this._zdecydowal(g.id), // (010) rzut albo Tarcza — nie wiadomo, co z tych dwóch
      }));
    const q = FAZY_PYTANIA.includes(this.faza) ? this.pytanieAkt : null;
    const k = this.kategoriaStan && (this.faza === 'kategoria' || this.faza === 'zaklad') ? this.kategoriaStan : null;
    const o = this.faza === 'odkrycie' ? this.odkrycieStan : null;
    // (018) Refleks na czerwonym: koniec fazy = chwila zielonego, więc go nie zdradzamy.
    const tajnyKoniec = this.faza === 'konkurencja_gra' && !!this.konk && this.konk.etap === 'czekaj';
    const stan = {
      faza: this.faza,
      teraz: this.teraz(),
      koniecFazy: tajnyKoniec ? null : this.koniecFazy,
      dlugoscFazy: tajnyKoniec ? 0 : this.dlugoscFazy,
      zestaw: { tytul: this.zestaw.tytul },
      joinUrl: this.joinUrl,
      vip: this.vip,
      gracze,
      runda: wRundzie ? Object.assign({ nr: this.rundaNr, z: this.plan.rundy, mnoznik: this._mnoznik(), graczy: this.rundaGraczy },
        // (021) tematy rundy graczy (kolejność pytań), tylko w tej rundzie
        this.rundaGraczy ? { tematy: this.pytaniaGraczy.map((q) => Object.assign({}, q.temat)) } : {}) : null,
      // (021) AI działa na serwerze / telefony mogą teraz wysłać temat
      ai: { wlaczone: this.ai, zbieranie: this.zbieranieTematow() },
      pytanieNr: wRundzie ? this.pytanieNr : 0,
      pytanWRundzie: wRundzie ? (this.pytaniaRundy.length || (this.rundaGraczy ? this.pytaniaGraczy.length : this.plan.naRunde)) : 0,
      nrWGrze: q ? this.nrWGrze : 0, // (006) numer pytania w całej grze — do `{t:'pokazano', nr}`
      czasOdpowiedzi: this.faza === 'odpowiedz' ? this.czasOdpowiedzi : null, // (006) pełny czas jednego gracza
      kategoria: k ? { wybierajacy: k.wybierajacy, opcje: k.opcje.slice(), wybrana: k.wybrana } : null,
      pytanie: q ? {
        typ: q.typ, kategoria: q.kategoria, tresc: q.pytanie,
        odpowiedzi: q.odpowiedzi ? q.odpowiedzi.slice() : null,
        jednostka: q.jednostka || null, final: !!q.final, trudnosc: q.trudnosc,
        prawdaFalsz: !!q.pf,
        tolerancja: q.typ === 'liczba' ? K.tolerancjaLiczby(q.jednostka) : null, // (010) {lata} | {procent}
        temat: q.temat ? Object.assign({}, q.temat) : null, // (021) pytanie z tematu gracza: { id, imie, awatar, tekst }
      } : null,
      odkrycie: o ? {
        poprawna: o.poprawna, tekstPoprawnej: o.tekstPoprawnej, ciekawostka: o.ciekawostka,
        rozklad: o.rozklad ? o.rozklad.slice() : null,
        wyniki: o.wyniki.map((w) => Object.assign({}, w, { rozbicie: Object.assign({}, w.rozbicie) })),
        // (015) poprawne od najlepszej: { id, miejsce, czasMs } (+ odp, roznica przy `liczba`); finał: null
        podium: o.podium ? o.podium.map((p) => Object.assign({}, p)) : null,
      } : null,
      lektor: { seq: this.lektor.seq, kwestie: this.lektor.kwestie.slice() },
      // (008) przemowa zwycięzcy: przez całą fazę `koniec` (trwa = okno na pisanie otwarte)
      przemowa: this.faza === 'koniec' && this.przemowaStan ? {
        autor: this.przemowaStan.autor, zwyciezcy: this.przemowaStan.zwyciezcy.slice(),
        doKiedy: this.przemowaStan.doKiedy, tekst: this.przemowaStan.tekst, trwa: this.przemowaStan.trwa,
      } : null,
      // (007, 010) rzuty w bieżącym pytaniu, kolejność rzucania: od `ataki` do `odkrycie`; w fazie wyboru tajne
      krokAtaku: this.faza === 'ataki' ? this.krokAtaku : null,
      animacjaAtaku: this.faza === 'ataki' ? this._czas(K.CZASY.animacjaAtaku) : null, // (012) ms jednego wpisu
      rzuty: q || this.faza === 'ataki' ? this.rzuty.map((r) => ({ od: r.od, cel: r.cel, rodzaj: r.rodzaj, zablokowane: r.zablokowane })) : [],
      // (019) pauza: zegar gry stoi na `od`; `wznowienie` = koniec odliczania 3-2-1 (ms serwera) albo null
      pauza: this.pauza ? {
        kto: this.pauza.kto, od: this.pauza.od, wznowienie: this.pauza.wznowienie,
        odliczanie: this._czas(K.CZASY.odliczaniePauzy),
      } : null,
      pauzaMs: this.pauzaMs,
      konkurencja: this._migawkaKonkurencji(), // (018) poza fazami konkurencji null
    };
    if (dlaKogo !== 'tv' && dlaKogo != null) {
      const g = this._gracz(dlaKogo);
      if (g) {
        const od = FAZY_PYTANIA.includes(this.faza) ? this.odpowiedzi.get(g.id) : null;
        stan.ja = {
          id: g.id,
          odpowiedz: od ? od.odp : null,
          ukryte: FAZY_PYTANIA.includes(this.faza) ? (this.ukryte.get(g.id) || []).slice() : [],
          podwojnaTeraz: FAZY_PYTANIA.includes(this.faza) && this.podwojnaTeraz.has(g.id),
          zaklad: this.zaklady.has(g.id) ? this.zaklady.get(g.id) : null,
          wybieram: this.faza === 'kategoria' && !!k && k.wybierajacy === g.id && k.wybrana == null,
          // (006) własny termin odpowiedzi (ms serwera) i czy serwer już dostał `pokazano`
          koniecOdpowiedzi: this.faza === 'odpowiedz' ? this._terminGracza(g.id) : null,
          pokazano: this.faza === 'odpowiedz' && this.pokazano.has(g.id),
          // (008) ten gracz ma teraz otwarte okno na przemowę
          piszePrzemowe: this.faza === 'koniec' && !!this.przemowaStan && this.przemowaStan.trwa && this.przemowaStan.autor === g.id,
          // (007) pułapki działające na mnie (tylko w fazie `odpowiedz`)
          przeszkadzajki: this.faza === 'odpowiedz' ? this._przeszkadzajkiNa(g.id) : [],
          // (010, 012) tylko w fazie wyboru: własny rzut { cel } (pułapka jeszcze niewylosowana, bez informacji
          // o Tarczy celu), czy podnoszę Tarczę i cele, które mają już komplet
          rzut: wybor ? this._mojRzut(g.id) : null,
          tarczaTeraz: wybor && this._tarczaNa(g.id),
          pelneCele: wybor && !this._zdecydowal(g.id)
            ? this.gracze.filter((x) => x.id !== g.id && this._celPelny(x.id)).map((x) => x.id) : [],
          // (018) mój udział w konkurencji (tylko w jej fazach)
          konkurencja: stan.konkurencja ? this._jaKonkurencja(g.id) : null,
          temat: this._mojTemat(g.id), // (021)
        };
      }
    }
    return stan;
  }
}

/**
 * Tekst/liczba od gracza → liczba albo null. Pusty tekst = null (nie 0). Spacje (też twarde) to separator
 * tysięcy („42 195” → 42195), przecinek = kropka dziesiętna („2,5” → 2.5).
 */
Gra.parsujLiczbe = function (x) {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x !== 'string') return null;
  const s = x.replace(/[\s  ]+/g, '').replace(',', '.');
  if (!s || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/**
 * (013) Suma rozbicia punktów: finał = stawka (ze znakiem), inaczej
 * (baza + szybkosc + miejsce + dokladnie + seria) × mnoznik × podwojna; brakujące składniki = 0, mnożniki = 1.
 */
Gra.sumaRozbicia = function (r) {
  r = r || {};
  if (r.stawka != null) return r.stawka;
  // (018) konkurencja: bonus za miejsce albo falstart (bez mnożników)
  if (r.konkurencja != null || r.falstart != null) return (r.konkurencja || 0) + (r.falstart || 0);
  // (022) Kto to napisał?: trafione autorstwa + bonus autora za rozpoznanie (bez mnożników)
  if (r.trafienia != null || r.autor != null) return (r.trafienia || 0) + (r.autor || 0);
  const s = (r.baza || 0) + (r.szybkosc || 0) + (r.miejsce || 0) + (r.dokladnie || 0) + (r.seria || 0);
  return s * (r.mnoznik || 1) * (r.podwojna || 1);
};

/**
 * (010) Czy odpowiedź liczbowa punktuje: lata ±5, pozostałe ±10% poprawnej bez minimum (małe liczby: tylko dokładna).
 * Porównanie przez mnożenie i z epsilonem — ułamki binarne nie mogą zabrać punktów na samej granicy.
 */
Gra.rozsadnie = function (odp, poprawna, jednostka) {
  if (odp === poprawna) return true;
  const t = K.tolerancjaLiczby(jednostka);
  const roznica = Math.abs(odp - poprawna);
  if (t.lata != null) return roznica <= t.lata;
  const prog = t.procent * Math.abs(poprawna);
  return roznica * 100 <= prog + prog * 1e-9;
};

/** (021) Nazwa „kategorii” rundy graczy w `kategoria.opcje`. */
Gra.NAZWA_RUNDY_GRACZY = 'Runda graczy';

module.exports = { Gra };
