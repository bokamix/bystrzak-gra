// Bystrzak — pokój (011): jedna gra z własnym kodem, gniazdami, kluczem TV, QR, lektorem na żywo i zegarami.
// Pokoje nic o sobie nie wiedzą. Wspólne dla serwera są tylko: zestaw pytań, mapa nagrań i kolejka syntezy.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { WebSocket } = require('ws');
const { Gra } = require('../shared/silnik');
const { POKOJE } = require('../shared/konfig');
const { Wiadro } = require('./limity');
const { BEZ_LOGU, skrocIp } = require('./logi');

// (013) Spam od klienta nie może zapchać logu: teksty przycinamy, głębokość i liczbę pól ograniczamy, a odrzuconych
// albo złych wiadomości jednego gniazda logujemy najwyżej MAX_LOG_ODRZUCONYCH (potem jedno `tlumie_wiadomosci`).
const MAX_TEKST_LOG = 300;
const MAX_POL_LOG = 20;
const MAX_LOG_ODRZUCONYCH = 20;
const OKNO_LOG_ODRZUCONYCH_MS = 60 * 1000;
function przytnij(v, glebokosc = 0) {
  if (typeof v === 'string') return v.length > MAX_TEKST_LOG ? v.slice(0, MAX_TEKST_LOG) + `…(+${v.length - MAX_TEKST_LOG})` : v;
  if (v == null || typeof v !== 'object') return v;
  if (glebokosc >= 3) return '[…]';
  if (Array.isArray(v)) return v.slice(0, MAX_POL_LOG).map((x) => przytnij(x, glebokosc + 1));
  const o = {};
  for (const k of Object.keys(v).slice(0, MAX_POL_LOG)) o[przytnij(k)] = przytnij(v[k], glebokosc + 1);
  return o;
}
// Treść wiadomości od klienta do logu: bez `t` (jest osobno); klucz i token wycina dziennik.
const daneWiadomosci = (msg) => {
  const d = Object.assign({}, msg);
  delete d.t;
  return przytnij(d);
};
const opisBledu = (e) => (e && e.stack) || String(e);

const MAX_BUFOR = 1024 * 1024;   // klient, który nie odbiera danych, nie może zapchać pamięci serwera
const MAX_AWARII = 20;           // tyle błędów pętli z rzędu zamyka pokój (tylko ten)
const MAX_ODRZUCONYCH = 500;     // tyle wiadomości ponad limit z rzędu zamyka gniazdo
const LIMIT_PRZED_MS = 120000;   // (021) synteza w tle pytań z AI — do rundy graczy jest dużo czasu

const losowyKod = () => Array.from({ length: POKOJE.DLUGOSC_KODU }, () => POKOJE.ALFABET[crypto.randomInt(POKOJE.ALFABET.length)]).join('');
const skrot = (s) => crypto.createHash('sha256').update(String(s)).digest();

function wyslij(ws, obj) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFOR) return ws.terminate();
  ws.send(JSON.stringify(obj));
}

// Zamknięcie z powodem; klient, który nie odpowiada na ramkę zamknięcia, jest odcinany po sekundzie.
function zamknijWs(ws, kod, powod) {
  ws.close(kod, powod);
  setTimeout(() => ws.terminate(), 1000).unref();
}

class Pokoj {
  /**
   * @param {object} o { kod, klucz, ip (adres twórcy, do limitu otwartych pokoi), zestaw, szybko, joinUrl, lektorPliki, kolejka, nagrajTeraz(tekst, {limitMs, sygnal}),
   *                     limitLektoraMs, limity (jak konfig.POKOJE), teraz, naAwarie(pokoj, blad), dziennik (013, serwer/logi.js) }
   */
  constructor(o) {
    this.kod = o.kod;
    this.klucz = o.klucz || crypto.randomBytes(16).toString('hex'); // sekret twórcy: bez niego ekran tylko pokazuje
    this._skrotKlucza = skrot(this.klucz);
    this.o = o;
    this.teraz = o.teraz || Date.now;
    this.log = (o.dziennik || BEZ_LOGU).dlaPokoju(this.kod); // (013) (typ, dane) → linia logu z kodem pokoju
    this.gra = new Gra({
      zestaw: o.zestaw,
      konkurencje: o.konkurencje, // (018)
      szybko: !!o.szybko,
      joinUrl: o.joinUrl,
      generujToken: () => crypto.randomBytes(16).toString('hex'),
      ai: !!(o.ai && o.ai.wlaczone), // (021) bez AI telefony nie dostają pola tematu
      // Zdarzenia silnika logują się zawsze (także odmowy `pokazano`/`odpowiedz` z powodem — to dane do debugowania);
      // odmowa tylko oznacza wiadomość nadawcy jako odrzuconą (jej wpis `wiadomosc` podlega limitowi).
      naZdarzenie: (typ, dane) => {
        if (this._nadawca && (dane.przyjete === false || dane.przyjeta === false)) this._nadawca.odrzuconaTeraz = true;
        this.log(typ, dane);
      },
    });
    this._nadawca = null;
    this.log('pokoj_utworzony', { ip: skrocIp(o.ip), joinUrl: o.joinUrl, szybko: !!o.szybko, zestaw: this.gra.zestaw.tytul });
    this.ip = o.ip || null;
    this.gniazda = new Set();
    this.poczekalnia = new Set();  // ponad komplet: wejdzie tylko TV z kluczem
    this.odstep = o.szybko ? o.limity.ODSTEP_STANU_SZYBKO_MS : o.limity.ODSTEP_STANU_MS;
    this.zalegle = new Set();      // gniazda, którym należy się świeża migawka (scalanie)
    this.timerStanu = null;
    this.utworzony = this.teraz();
    this.pustyOd = this.utworzony; // od kiedy bez żadnego połączenia (null = ktoś jest)
    this.zamkniety = false;
    this.qr = null;                // { url, svg }

    // (008) lektor na żywo
    this.zywe = new Map();         // tekst → { plik: nazwa|null, gotowe: bool }
    this.plikiZywe = new Map();    // nazwa → ścieżka bezwzględna
    this.pokolenie = 0;            // rośnie przy sprzątaniu — spóźnione wyniki z poprzedniej gry są wyrzucane
    this.seqZywe = -1;
    this.przerwij = new AbortController();

    let awarie = 0;
    this.zegary = [
      setInterval(() => {
        try {
          if (this.gra.tick()) this.rozeslij();
          awarie = 0;
        } catch (e) {
          if (!awarie) console.error(`Pokój ${this.kod}: błąd pętli gry:`, e);
          this.log('blad_petli', { blad: opisBledu(e), zRzedu: awarie + 1, faza: this.gra.faza });
          if (++awarie >= MAX_AWARII && o.naAwarie) o.naAwarie(this, e);
        }
      }, o.szybko ? 25 : 100),
      setInterval(() => this.rozeslij(), 5000),
      setInterval(() => this._ping(), 10000),
    ];
  }

  // ───────── gniazda ─────────

  /**
   * @param {boolean} nadmiar  ten adres IP ma już za dużo połączeń — wejdzie tylko TV z kluczem
   * @param {string} [ip]      adres klienta (do logu, skrócony)
   */
  podlacz(ws, nadmiar = false, ip = null) {
    const l = this.o.limity;
    ws.ip = skrocIp(ip);
    this.log('polaczenie', { ip: ws.ip, nadmiar, gniazd: this.gniazda.size });
    ws.meta = { rola: null, id: null };
    ws.zyje = true;
    ws.nowi = 0;         // ilu nowych graczy stworzyło to gniazdo
    ws.ostStan = -Infinity;
    ws.wiadro = new Wiadro(l.WIADOMOSCI);
    ws.on('pong', () => { ws.zyje = true; });
    ws.on('message', (dane) => this._wiadomosc(ws, dane));
    ws.on('close', () => this._rozlaczony(ws));
    if (!nadmiar && this.gniazda.size < l.MAX_GNIAZD) return this._wpusc(ws);
    // Komplet. Klucz TV przychodzi dopiero w pierwszej wiadomości, więc czekamy na nią chwilę (bez migawki).
    ws.odmowa = nadmiar ? [POKOJE.ZAMKNIECIE.limit, 'za duzo polaczen'] : [POKOJE.ZAMKNIECIE.pelny, 'pokoj pelny'];
    this.poczekalnia.add(ws);
    if (this.poczekalnia.size > l.POCZEKALNIA.ile) this._odmow([...this.poczekalnia][0]);
    ws.timerRoli = setTimeout(() => this._odmow(ws), l.POCZEKALNIA.ms);
  }

  _wpusc(ws) {
    clearTimeout(ws.timerRoli);
    this.poczekalnia.delete(ws);
    this.gniazda.add(ws);
    this.pustyOd = null;
    ws.timerRoli = setTimeout(() => zamknijWs(ws, POKOJE.ZAMKNIECIE.bezRoli, 'bez roli'), this.o.limity.BEZ_ROLI_MS);
    this._wyslijStan(ws);
  }

  _odmow(ws) {
    clearTimeout(ws.timerRoli);
    this.poczekalnia.delete(ws);
    this.log('odmowa_polaczenia', { ip: ws.ip, powod: ws.odmowa[1] });
    zamknijWs(ws, ...ws.odmowa);
  }

  _rozlaczony(ws) {
    clearTimeout(ws.timerRoli);
    this.poczekalnia.delete(ws);
    this.zalegle.delete(ws);
    if (!this.gniazda.delete(ws)) return; // nie wpuszczony
    if (!this.gniazda.size) this.pustyOd = this.teraz();
    if (this.zamkniety) return;
    try {
      if (ws.meta.rola === 'tv') this.policzEkrany();
      if (ws.meta.rola === 'telefon' && ws.meta.id) {
        this.gra.rozlacz(ws.meta.id); // może też zakończyć fazę `odpowiedz`
        const g = this.gra.gracze.find((x) => x.id === ws.meta.id);
        this.log('gracz_rozlaczony', { id: ws.meta.id, ip: ws.ip, online: !!(g && g.online), faza: this.gra.faza });
        this.rozeslij();
      } else {
        this.log('rozlaczenie', { rola: ws.meta.rola, ip: ws.ip });
      }
    } catch (e) { this.log('blad_serwera', { gdzie: 'rozlaczenie', blad: opisBledu(e) }); }
  }

  _ping() {
    for (const ws of this.gniazda) {
      if (!ws.zyje) { ws.terminate(); continue; }
      ws.zyje = false;
      try { ws.ping(); } catch (e) { /* nic */ }
    }
  }

  /**
   * (013) Log odrzuconej/złej wiadomości gniazda (`wiadomosc`, zły JSON, bez roli…): najwyżej MAX_LOG_ODRZUCONYCH na
   * gniazdo w oknie OKNO_LOG_ODRZUCONYCH_MS, po przekroczeniu jedno `tlumie_wiadomosci` na okno. Zdarzeń silnika to nie dotyczy.
   */
  _logOdrzucona(ws, typ, dane) {
    const t = this.teraz();
    if (ws.logOknoOd == null || t - ws.logOknoOd >= OKNO_LOG_ODRZUCONYCH_MS) {
      ws.logOknoOd = t;
      ws.logOdrzucone = 0;
      ws.logTlumi = false;
    }
    ws.logOdrzucone++;
    if (ws.logOdrzucone <= MAX_LOG_ODRZUCONYCH) return this.log(typ, dane);
    if (!ws.logTlumi) {
      ws.logTlumi = true;
      this.log('tlumie_wiadomosci', { ip: ws.ip, rola: ws.meta && ws.meta.rola, id: ws.meta && ws.meta.id, po: MAX_LOG_ODRZUCONYCH, oknoMs: OKNO_LOG_ODRZUCONYCH_MS });
    }
  }

  _kluczZgodny(k) {
    return typeof k === 'string' && crypto.timingSafeEqual(skrot(k), this._skrotKlucza);
  }

  _wiadomosc(ws, dane) {
    if (this.zamkniety) return;
    if (!ws.wiadro.wez()) {
      if (ws.wiadro.odrzucone === 1) {
        wyslij(ws, { t: 'blad', tekst: 'Za szybko, zwolnij trochę.' });
        this.log('limit_wiadomosci', { ip: ws.ip, rola: ws.meta.rola, id: ws.meta.id });
      }
      if (ws.wiadro.odrzucone >= MAX_ODRZUCONYCH) ws.terminate();
      return;
    }
    let msg;
    try { msg = JSON.parse(String(dane)); } catch (e) {
      this._logOdrzucona(ws, 'zla_wiadomosc', { ip: ws.ip, rola: ws.meta.rola, id: ws.meta.id, dlugosc: dane && dane.length });
      return wyslij(ws, { t: 'blad', tekst: 'Zła wiadomość (nie JSON).' });
    }
    if (!this.gniazda.has(ws)) { // w poczekalni albo już po odmowie
      if (!this.poczekalnia.has(ws)) return;
      if (!msg || msg.t !== 'tv' || !this._kluczZgodny(msg.klucz)) return this._odmow(ws);
      this._wpusc(ws);
    }
    const { gra } = this;
    try {
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') {
        this._logOdrzucona(ws, 'zla_wiadomosc', { ip: ws.ip, rola: ws.meta.rola, id: ws.meta.id });
        return wyslij(ws, { t: 'blad', tekst: 'Zła wiadomość.' });
      }
      if (msg.t === 'tv') {
        // Gniazdo, które dołączyło jako gracz, nie może przejąć sterowania hosta (start/dalej/nowa_gra).
        if (ws.meta.bylTelefon) {
          this._logOdrzucona(ws, 'ekran', { ip: ws.ip, odmowa: 'telefon gracza', id: ws.meta.id });
          return wyslij(ws, { t: 'blad', tekst: 'Telefon gracza nie może być ekranem TV.' });
        }
        // (011) Bez klucza twórcy ekran jest podglądem: nie steruje, nie czyta i nie dostaje plików lektora.
        const steruje = this._kluczZgodny(msg.klucz);
        const rola = steruje ? 'tv' : 'podglad';
        const nowaRola = ws.meta.rola !== rola;
        clearTimeout(ws.timerRoli);
        ws.meta = { rola, id: null, glos: steruje && msg.glos === true };
        this.log('ekran', { ip: ws.ip, rola, glos: ws.meta.glos, nowaRola });
        this.policzEkrany();
        wyslij(ws, { t: 'ekran', steruje });
        // Innych to nie dotyczy (migawka nie mówi nic o ekranach), więc nie rozsyłamy.
        return nowaRola ? this._wyslijStan(ws) : this._pokazStan(ws);
      }
      if (msg.t === 'dolacz') {
        const znany = typeof msg.token === 'string' && msg.token ? gra.gracze.find((g) => g.token === msg.token) : null;
        if (!znany && ws.nowi >= this.o.limity.GRACZY_NA_GNIAZDO) return wyslij(ws, { t: 'blad', tekst: 'Za dużo dołączeń naraz. Odśwież stronę.' });
        const przed = znany && this._slad(znany.id);
        const w = gra.dolacz({ imie: msg.imie, awatar: msg.awatar, token: msg.token });
        if (w.blad) {
          this._logOdrzucona(ws, 'dolacz_odmowa', { ip: ws.ip, imie: przytnij(msg.imie, 2), zTokenem: !!msg.token, blad: w.blad });
          return wyslij(ws, { t: 'blad', tekst: w.blad });
        }
        if (w.nowy) ws.nowi++;
        clearTimeout(ws.timerRoli);
        const tenSam = ws.meta.rola === 'telefon' && ws.meta.id === w.id;
        const g = gra.gracze.find((x) => x.id === w.id);
        this.log(w.nowy ? 'gracz_dolaczyl' : 'gracz_wrocil', {
          id: w.id, imie: g && g.imie, awatar: g && g.awatar, ip: ws.ip, faza: gra.faza,
          porzucony: ws.meta.rola === 'telefon' && ws.meta.id && ws.meta.id !== w.id ? ws.meta.id : null,
        });
        // To samo gniazdo dołącza ponownie: poprzedni gracz (inny id) zostaje porzucony → duch znika po 30 s.
        if (ws.meta.rola === 'telefon' && ws.meta.id) gra.rozlacz(ws.meta.id, ws.meta.id !== w.id);
        ws.meta = { rola: 'telefon', id: w.id, bylTelefon: true };
        this.policzEkrany();
        wyslij(ws, { t: 'witaj', id: w.id, token: w.token });
        if (tenSam && przed === this._slad(w.id)) return this._pokazStan(ws); // nic nowego dla innych
        return this.rozeslij(tenSam ? null : ws);
      }
      if (ws.meta.rola === 'podglad') {
        this._logOdrzucona(ws, 'wiadomosc', { kto: 'podglad', ip: ws.ip, t: przytnij(msg.t), dane: daneWiadomosci(msg), zmiana: false, blad: 'podgląd' });
        return wyslij(ws, { t: 'blad', tekst: 'Ten ekran tylko pokazuje grę.' });
      }
      const kto = ws.meta.rola === 'tv' ? 'tv' : ws.meta.id;
      if (!kto) {
        this._logOdrzucona(ws, 'wiadomosc', { kto: null, ip: ws.ip, t: przytnij(msg.t), dane: daneWiadomosci(msg), zmiana: false, blad: 'bez roli' });
        return wyslij(ws, { t: 'blad', tekst: 'Najpierw dołącz do gry.' });
      }
      if (msg.t === 'lektor_koniec' && !ws.meta.glos) return; // (008) tylko ekran, który naprawdę czyta
      const faza = gra.faza;
      ws.odrzuconaTeraz = false;
      this._nadawca = ws;
      let w;
      try { w = gra.akcja(kto, msg); } finally { this._nadawca = null; }
      // `zmiana:false` bez `blad` to nie zawsze odmowa (np. `pokazano`, które nie przesunęło końca fazy, albo
      // `lektor_koniec`) — szczegóły przyjęcia/odmowy niosą zdarzenia silnika (`pokazano`, `odpowiedz`, …).
      const wpis = { kto, t: przytnij(msg.t), dane: daneWiadomosci(msg), faza, zmiana: w.zmiana, blad: w.blad };
      const odrzucona = !!w.blad || ws.odrzuconaTeraz || (!w.zmiana && msg.t !== 'pokazano' && msg.t !== 'lektor_koniec');
      if (odrzucona) this._logOdrzucona(ws, 'wiadomosc', wpis);
      else this.log('wiadomosc', wpis);
      if (w.zmiana) this.rozeslij(ws);
      else if (w.blad) wyslij(ws, { t: 'blad', tekst: w.blad });
    } catch (e) {
      this.log('blad_serwera', { gdzie: 'wiadomosc', t: msg && msg.t, blad: opisBledu(e) });
      wyslij(ws, { t: 'blad', tekst: 'Błąd serwera.' });
    }
  }

  // (006, 008) Fazy czekają na lektora tylko, gdy jest ekran z włączonym głosem.
  policzEkrany() {
    let n = 0;
    for (const k of this.gniazda) if (k.meta.rola === 'tv' && k.meta.glos && k.readyState === WebSocket.OPEN) n++;
    this.gra.ustawEkrany(n);
  }

  stanDla(ws) {
    const { gra } = this;
    const stan = gra.migawka(ws.meta.rola === 'telefon' ? ws.meta.id : 'tv');
    stan.kod = this.kod;
    // pliki mp3 lektora (równoległe do kwestie) tylko dla TV — manifest tekst→plik nie wychodzi z serwera
    if (ws.meta.rola === 'tv' && stan.lektor) {
      const naZywo = gra.lektor.seq === stan.lektor.seq ? (gra.lektor.naZywo || []) : [];
      let gotowe = true;
      stan.lektor.pliki = stan.lektor.kwestie.map((t, i) => {
        // (021) kwestia „na żywo”, która ma jednak nagranie (np. „To prawda!” z pytania AI) — bierzemy nagranie
        if (!naZywo[i] || this.o.lektorPliki[t]) return this.o.lektorPliki[t] || null;
        const w = this.zywe.get(t);
        if (!w || !(w.gotowe || w.dosc)) gotowe = false; // (021) `dosc`: synteza w tle nie zdążyła — głos przeglądarki
        return w && w.plik ? w.plik : null;
      });
      stan.lektor.gotowe = gotowe;
    }
    return { t: 'stan', stan };
  }

  // Co z gracza i przebiegu gry mogło się zmienić po `dolacz` (dołączenie umie też zakończyć fazę).
  _slad(id) {
    const { gra } = this;
    const g = gra.gracze.find((x) => x.id === id) || {};
    return JSON.stringify([gra.faza, gra.koniecFazy, gra.lektor.seq, gra.vip, gra.gracze.length, g.imie, g.awatar, g.online]);
  }

  /**
   * Nowy stan dla wszystkich. Gniazdo, które dostało migawkę dawniej niż `odstep`, dostaje ją od razu; pozostałe raz,
   * po upływie odstępu — seria zmian scala się w jedną migawkę. Migawka powstaje zawsze w chwili wysłania, a czasy
   * (`pokazano`, odpowiedź, `lektor_koniec`) silnik bierze w chwili odebrania, więc scalanie ich nie rusza.
   * @param {WebSocket} [nadawca]  jego akcja zmieniła stan: odpowiedź dostaje bez czekania
   */
  rozeslij(nadawca) {
    if (this.zamkniety) return;
    try { this._pilnujTematow(); } catch (e) {
      this.log('blad_serwera', { gdzie: 'tematy', blad: opisBledu(e) });
    }
    try { this._pilnujLektora(); } catch (e) {
      console.error(`Pokój ${this.kod}: lektor na żywo:`, e);
      this.log('blad_lektora', { blad: opisBledu(e) });
    }
    if (nadawca) this._wyslijStan(nadawca);
    for (const ws of this.gniazda) if (ws !== nadawca) this._pokazStan(ws);
  }

  _wyslijStan(ws) {
    this.zalegle.delete(ws);
    ws.ostStan = performance.now();
    try { wyslij(ws, this.stanDla(ws)); } catch (e) { /* pojedynczy klient nie psuje reszty */ }
  }

  _pokazStan(ws) {
    if (performance.now() - ws.ostStan >= this.odstep) return this._wyslijStan(ws);
    this.zalegle.add(ws);
    if (this.timerStanu) return;
    this.timerStanu = setTimeout(() => {
      this.timerStanu = null;
      if (!this.zamkniety) for (const k of [...this.zalegle]) this._wyslijStan(k);
    }, this.odstep);
  }

  // ───────── lektor na żywo (008) ─────────
  // Kwestie oznaczone przez silnik `naZywo` (imię zwycięzcy, przemowa) syntezuje WILGA (rezerwa: Piper). Pliki leżą w
  // os.tmpdir()/bystrzak-lektor/<losowa>.mp3 i są serwowane tylko pod /lektor/zywo-<losowa>.mp3 (wyszukanie w mapie).
  // Do rozstrzygnięcia (plik albo null po błędzie/8 s) TV dostaje `lektor.gotowe = false` i nie zaczyna czytać porcji.

  _sprzatnijZywe() {
    this.pokolenie++;
    this.przerwij.abort(); // ubija trwającą syntezę i wyrzuca czekające z kolejki
    this.przerwij = new AbortController();
    for (const p of this.plikiZywe.values()) fs.unlink(p, () => {});
    this.plikiZywe.clear();
    this.zywe.clear();
  }

  _pilnujLektora() {
    const l = this.gra.lektor;
    if (this.gra.faza === 'lobby' && (this.plikiZywe.size || this.zywe.size)) this._sprzatnijZywe();
    if (!l || l.seq === this.seqZywe) return;
    this.seqZywe = l.seq;
    (l.naZywo || []).forEach((zywa, i) => {
      const t = l.kwestie[i];
      if (zywa && !this.zywe.has(t) && !this.o.lektorPliki[t]) this._syntezuj(t);
      // (021) kwestia syntezowana w tle (limit 120 s) jeszcze trwa — TV nie może milczeć dłużej niż zwykle przy żywej
      const w = zywa && this.zywe.get(t);
      if (w && !w.gotowe && !w.dosc && !w.zegarDosc) {
        w.zegarDosc = setTimeout(() => { w.dosc = true; if (!this.zamkniety) this.rozeslij(); }, this.o.limitLektoraMs);
        if (w.zegarDosc.unref) w.zegarDosc.unref();
      }
    });
  }

  // ───────── runda graczy (021) ─────────
  // Nowe tematy z silnika idą do generatora AI (wspólny na serwer, z własną kolejką). Wynik wraca do silnika;
  // gotowe pytanie od razu syntezujemy w tle (treść, odkrycie, ciekawostka), żeby w rundzie graczy lektor był gotowy.

  _pilnujTematow() {
    const ai = this.o.ai;
    if (!ai) return;
    this.gra.ustawAI(ai.wlaczone);
    for (const t of this.gra.wezNoweTematy()) this._generuj(t);
  }

  _generuj({ nr, id, tekst }) {
    const moje = this.pokolenie;
    const sygnal = this.przerwij.signal;
    this.log('temat_start', { temat: nr, id, tekst });
    Promise.resolve().then(() => this.o.ai.generuj(tekst, { sygnal })).catch((e) => ({ stan: 'blad', powod: String(e && e.message) }))
      .then((w) => {
        if (this.zamkniety || moje !== this.pokolenie) return;
        this.log('temat_ai', {
          temat: nr, id, tekst, stan: w.stan, powod: w.powod || null, ms: w.ms, proby: w.proby, wywolania: w.wywolania,
          usage: w.usage || null, kosztUsd: w.kosztUsd == null ? null : w.kosztUsd, weryfikacja: w.weryfikacja || null,
        });
        if (w.dostep) this.log('ai_wylaczone', { powod: w.powod });
        this.gra.ustawAI(this.o.ai.wlaczone);
        if (this.gra.wynikTematu(nr, w) && w.stan === 'gotowe') this._lektorTematu(nr);
        this.rozeslij();
      })
      .catch((e) => this.log('blad_serwera', { gdzie: 'temat', blad: opisBledu(e) })); // nic nie może wywrócić procesu
  }

  _lektorTematu(nr) {
    const r = [...this.gra.tematy.values()].find((x) => x.nr === nr);
    if (!r || !r.pytanie) return;
    const LT = require('../shared/lektor-teksty');
    const teksty = [LT.kwestiaPytania(r.pytanie), LT.kwestiaOdkrycia(r.pytanie), LT.kwestiaCiekawostki(r.pytanie), ...LT.RUNDA_GRACZY];
    for (const t of teksty) if (t && !this.zywe.has(t) && !this.o.lektorPliki[t]) this._syntezuj(t, LIMIT_PRZED_MS);
  }

  _syntezuj(tekst, limitWTle) {
    const limitMs = limitWTle || this.o.limitLektoraMs;
    const wpis = { plik: null, gotowe: false };
    this.zywe.set(tekst, wpis);
    const moje = this.pokolenie;
    const sygnal = this.przerwij.signal;
    const t0 = Date.now();
    let gotowe = false;
    const rozstrzygnij = (sciezka) => {
      if (gotowe || moje !== this.pokolenie) { gotowe = true; if (sciezka) fs.unlink(sciezka, () => {}); return; }
      gotowe = true;
      this.log('lektor_zywo', { ok: !!sciezka, ms: Date.now() - t0, tekst });
      if (sciezka) {
        wpis.plik = 'zywo-' + path.basename(sciezka);
        this.plikiZywe.set(wpis.plik, sciezka);
      }
      wpis.gotowe = true;
      this.rozeslij();
    };
    // limit także tutaj — nawet gdyby synteza nigdy nie odpowiedziała
    const limit = setTimeout(() => rozstrzygnij(null), limitMs);
    sygnal.addEventListener('abort', () => clearTimeout(limit), { once: true });
    this.o.kolejka.dodaj((pozostalo) => this.o.nagrajTeraz(tekst, { limitMs: pozostalo, sygnal }), { limitMs, sygnal })
      .then((s) => { clearTimeout(limit); rozstrzygnij(s); });
  }

  // ───────── QR, sprzątanie ─────────

  async svgQr() {
    const url = this.gra.joinUrl;
    if (!this.qr || this.qr.url !== url) {
      this.qr = { url, svg: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
    }
    return this.qr.svg;
  }

  przeterminowany(t = this.teraz()) {
    const l = this.o.limity;
    return t - this.utworzony >= l.MAX_WIEK_MS || (this.pustyOd != null && t - this.pustyOd >= l.PUSTY_MS);
  }

  zamknij(kodZamkniecia = POKOJE.ZAMKNIECIE.brak, powod = 'pokoj zamkniety') {
    if (this.zamkniety) return;
    this.log('pokoj_zamkniety', { powod, faza: this.gra.faza, gracze: this.gra.gracze.length, gniazd: this.gniazda.size });
    this.zamkniety = true;
    this.zegary.forEach(clearInterval);
    clearTimeout(this.timerStanu);
    this._sprzatnijZywe();
    for (const ws of [...this.gniazda, ...this.poczekalnia]) {
      clearTimeout(ws.timerRoli);
      zamknijWs(ws, kodZamkniecia, powod);
    }
  }
}

module.exports = { Pokoj, losowyKod, zamknijWs };
