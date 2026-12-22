// Bystrzak — limity serwera w internecie (011): próby na adres IP, wiadomości na gniazdo, adres klienta za proxy.
'use strict';

// Najwyżej `ile` zdarzeń na adres IP w oknie `okres` ms. Zdarzenie z tą samą `cecha` liczy się w oknie raz.
class LimitIp {
  constructor({ ile, okres }, teraz = Date.now) {
    this.ile = ile;
    this.okres = okres;
    this.teraz = teraz;
    this.mapa = new Map(); // ip → [{ t: ms, cecha }, …]
  }

  _swieze(ip) {
    const od = this.teraz() - this.okres;
    const l = (this.mapa.get(ip) || []).filter((x) => x.t > od);
    if (l.length) this.mapa.set(ip, l); else this.mapa.delete(ip);
    return l;
  }

  wyczerpany(ip) { return this._swieze(ip).length >= this.ile; }

  zapisz(ip, cecha) {
    const l = this._swieze(ip);
    if (cecha !== undefined && l.some((x) => x.cecha === cecha)) return;
    l.push({ t: this.teraz(), cecha });
    this.mapa.set(ip, l);
  }

  // Sprawdza i od razu zapisuje. false = limit przekroczony.
  sprobuj(ip) {
    if (this.wyczerpany(ip)) return false;
    this.zapisz(ip);
    return true;
  }

  sprzataj() { for (const ip of [...this.mapa.keys()]) this._swieze(ip); }
}

// Wiadro żetonów: `naSekunde` uzupełniane na bieżąco, `zapas` na krótkie serie.
class Wiadro {
  constructor({ naSekunde, zapas }, teraz = Date.now) {
    this.naSekunde = naSekunde;
    this.zapas = zapas;
    this.teraz = teraz;
    this.zetony = zapas;
    this.ost = teraz();
    this.odrzucone = 0; // z rzędu
  }

  wez() {
    const t = this.teraz();
    this.zetony = Math.min(this.zapas, this.zetony + Math.max(0, t - this.ost) / 1000 * this.naSekunde);
    this.ost = t;
    if (this.zetony < 1) { this.odrzucone++; return false; }
    this.zetony--;
    this.odrzucone = 0;
    return true;
  }
}

// Jedna postać adresu: bez portu („1.2.3.4:5678”, „[2001:db8::1]:5678” — tak dopisują niektóre proxy), IPv4 bez prefiksu
// ::ffff:, IPv6 skrócone do /64 (jeden dom dostaje cały taki zakres).
function oczyscIp(ip) {
  const s = String(ip || '').trim().toLowerCase()
    .replace(/^\[([^\]]*)\](:\d+)?$/, '$1')
    .replace(/^::ffff:(?=\d+\.)/, '')
    .replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');
  if (!s.includes(':')) return s || '?';
  const [lewa, prawa] = s.split('%')[0].split('::');
  const l = lewa ? lewa.split(':') : [];
  const p = prawa ? prawa.split(':') : [];
  const pelny = prawa === undefined ? l : [...l, ...Array(Math.max(0, 8 - l.length - p.length)).fill('0'), ...p];
  return pelny.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/**
 * Adres klienta. `zaufane` = ile proxy stoi przed serwerem (0 = żadne, nagłówek ignorowany). Każde proxy dopisuje adres
 * z prawej, więc wiarygodny jest wpis nr `zaufane` od końca; wszystko na lewo od niego mógł wpisać sam klient.
 */
function ipKlienta(req, zaufane) {
  const gniazdo = req.socket && req.socket.remoteAddress;
  if (zaufane > 0) {
    const l = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (l.length) return oczyscIp(l[Math.max(0, l.length - zaufane)]);
  }
  return oczyscIp(gniazdo);
}

// ZAUFANE_PROXY / opcja zaufaneProxy → liczba proxy; wszystko poza małą liczbą całkowitą to błąd startu (po cichu
// potraktowane jako 0 wrzuciłoby wszystkich graczy do jednego limitu).
function liczbaProxy(x) {
  if (x == null || String(x).trim() === '') return 0;
  if (typeof x !== 'boolean' && /^\d$/.test(String(x).trim())) return Number(x);
  throw new Error(`ZAUFANE_PROXY musi być liczbą proxy przed serwerem (0–9, zwykle 1), a jest „${x}”.`);
}

// Publiczny adres z nagłówków zaufanego proxy („https://gra.example.com/”) albo null.
function adresZProxy(req) {
  const pierwszy = (n) => String(req.headers[n] || '').split(',')[0].trim();
  const host = pierwszy('x-forwarded-host') || pierwszy('host');
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return null;
  return (pierwszy('x-forwarded-proto').toLowerCase() === 'https' ? 'https' : 'http') + '://' + host + '/';
}

module.exports = { LimitIp, Wiadro, oczyscIp, ipKlienta, liczbaProxy, adresZProxy };
