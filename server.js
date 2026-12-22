#!/usr/bin/env node
// Bystrzak — serwer: HTTP (public/, shared/), pokoje (serwer/pokoj.js), WebSocket /ws?pokoj=KOD, zestaw pytań.
// Uruchomienie: node server.js [pytania/x.json]   (PORT, PYTANIA, PUBLIC_URL, ZAUFANE_PROXY, LEKTOR_NARAZ, SZYBKO=1 —
// patrz docs/PROTOKOL.md i docs/HOSTING.md)
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream');
const { WebSocketServer } = require('ws');
const { POKOJE, oczyscKod } = require('./shared/konfig');
const { wczytajPlik } = require('./shared/pytania');
const { wszystkieKwestie, kwestieKonkurencji } = require('./shared/lektor-teksty');
const { wczytajKatalog } = require('./shared/konkurencje');
const { Pokoj, losowyKod, zamknijWs } = require('./serwer/pokoj');
const { Kolejka } = require('./serwer/kolejka');
const { LimitIp, ipKlienta, liczbaProxy, adresZProxy } = require('./serwer/limity');
const { Dziennik, BEZ_LOGU, skrocIp } = require('./serwer/logi');

// (013) Wersja do logu: package.json + skrót commitu (zmienna COMMIT albo git, gdy jest repo).
function wersja() {
  let commit = process.env.COMMIT || null;
  if (!commit) {
    try {
      commit = require('child_process').execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: KORZEN, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
      }).toString().trim() || null;
    } catch (e) { /* brak gita (np. obraz Dockera) */ }
  }
  let v = null;
  try { v = require('./package.json').version; } catch (e) { /* nic */ }
  return { wersja: v, commit };
}

// Zmienne do logu startu — tylko z listy, bez sekretów.
const ENV_DO_LOGU = ['PORT', 'PYTANIA', 'PUBLIC_URL', 'ZAUFANE_PROXY', 'LEKTOR_NARAZ', 'SZYBKO', 'LOGI', 'LOGI_DIR', 'LOGI_DNI', 'NODE_ENV'];

const KORZEN = __dirname;
const PUBLIC = path.join(KORZEN, 'public');
const SHARED = path.join(KORZEN, 'shared');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const NAGRANIE = /^\/lektor\/[0-9a-f]{16}\.mp3$/; // skrót z solą w nazwie: treść pod tą nazwą nigdy się nie zmienia

function adresLan() {
  for (const lista of Object.values(os.networkInterfaces())) {
    for (const a of lista || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) return a.address;
    }
  }
  return 'localhost';
}

// Mapa tekst kwestii → plik mp3 z lektor/manifest.json (poza public/, bez uruchamiania syntezy).
function mapaLektora() {
  try { return require('./scripts/lektor').mapaPlikow(); } catch (e) { return {}; }
}

// Kwestie zestawu bez nagrania.
function brakiLektora(zestaw) {
  const m = mapaLektora();
  return wszystkieKwestie(zestaw).concat(kwestieKonkurencji(wczytajKatalog())).filter((t) => !m[t]);
}

function wyslijPlik(res, plik, glowa, cache = 'no-cache') {
  fs.stat(plik, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Nie znaleziono');
    }
    const naglowki = {
      'Content-Type': MIME[path.extname(plik).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache,
    };
    if (glowa) { res.writeHead(200, naglowki); return res.end(); }
    const s = fs.createReadStream(plik);
    const bladOtwarcia = () => { res.writeHead(500); res.end(); };
    s.once('error', bladOtwarcia);
    s.once('open', () => {
      s.off('error', bladOtwarcia);
      res.writeHead(200, naglowki);
      // pipeline (nie pipe) zamyka plik także wtedy, gdy klient przerwie pobieranie, i zrywa odpowiedź po błędzie odczytu
      pipeline(s, res, () => {});
    });
  });
}

// Bezpieczne złożenie ścieżki w katalogu (bez wychodzenia poza niego).
function wKatalogu(katalog, rel) {
  let dek;
  try { dek = decodeURIComponent(rel); } catch (e) { return null; }
  if (dek.includes('\0')) return null;
  const p = path.normalize(path.join(katalog, dek));
  if (p !== katalog && !p.startsWith(katalog + path.sep)) return null;
  return p;
}

/**
 * Uruchamia serwer. Zwraca Promise<{ port, joinUrl, zestaw, server, pokoje: Map<kod, Pokoj>, nowyPokoj(o), sprzataj(),
 * close() }>; z opcją `pokoj` także gotowy pokój: `{ pokoj, gra, kod, klucz }` (testy, zrzuty).
 * @param {object} o { port (0 = losowy), plik, szybko, publicUrl, zaufaneProxy (liczba proxy przed serwerem), cicho, host,
 *   pokoj (true albo {kod, klucz}) — utwórz pokój od razu,
 *   logi (013): false/brak = bez pliku; {katalog, dni, maxBajtow} = dziennik JSONL (serwer/logi.js),
 *   konkurencje (018): treści { uloz, wiekszosc } albo false (bez konkurencji); domyślnie pytania/konkurencje/,
 *   do testów: limity (nadpisuje konfig.POKOJE), teraz (zegar pokoi i limitów), nagrajTeraz, limitLektoraMs }
 */
function uruchom(o = {}) {
  const plik = path.resolve(o.plik || path.join(KORZEN, 'pytania', 'przyklad.json'));
  const { zestaw, bledy, ostrzezenia } = wczytajPlik(plik);
  if (!zestaw) {
    const e = new Error(`Zestaw pytań ${plik} ma błędy:\n  - ${bledy.join('\n  - ')}`);
    e.bledy = bledy;
    return Promise.reject(e);
  }
  const log = o.cicho ? () => {} : (...a) => console.log(...a);
  const limity = Object.assign({}, POKOJE, o.limity);
  const teraz = o.teraz || Date.now;
  let zaufaneProxy;
  try { zaufaneProxy = liczbaProxy(o.zaufaneProxy); } catch (e) { return Promise.reject(e); }
  const publicUrl = o.publicUrl ? String(o.publicUrl).replace(/\/*$/, '/') : null;
  const limitLektoraMs = o.limitLektoraMs || 8000;
  const dziennik = o.logi ? new Dziennik(o.logi) : BEZ_LOGU;
  // (018) treści mini-konkurencji: opcja (testy; false = bez konkurencji) albo pytania/konkurencje/
  const konkurencje = o.konkurencje !== undefined ? o.konkurencje : wczytajKatalog();
  if (konkurencje && konkurencje.bledy) for (const b of konkurencje.bledy) log('⚠️  konkurencje: ' + b);
  const wspolne = {
    dziennik,
    zestaw,
    konkurencje,
    szybko: !!o.szybko,
    lektorPliki: mapaLektora(),
    kolejka: new Kolejka(limity.SYNTEZA_NARAZ),
    nagrajTeraz: o.nagrajTeraz || ((t, opcje) => require('./scripts/lektor').nagrajTeraz(t, opcje)),
    limitLektoraMs,
    limity,
    teraz,
    // (021) generator pytań z tematów graczy (serwer/ai.js) albo null = runda graczy wyłączona. Tylko z opcji —
    // testy nigdy nie trafią w prawdziwe API; `node server.js` buduje go ze zmiennych środowiska.
    ai: o.ai || null,
    naAwarie: (p) => usunPokoj(p, 'awaria'),
  };

  // ───────── pokoje ─────────
  const pokoje = new Map(); // kod → Pokoj
  const noweNaIp = new LimitIp(limity.NOWE_NA_IP, teraz);
  const zleKodyNaIp = new LimitIp(limity.ZLE_KODY_NA_IP, teraz);
  let adresBazowy = publicUrl; // gdy brak PUBLIC_URL: adres LAN znany po starcie nasłuchu

  function nowyPokoj({ kod, klucz, baza, ip } = {}) {
    if (pokoje.size >= limity.MAX_POKOI) return null;
    let k = kod || losowyKod();
    while (pokoje.has(k)) k = losowyKod();
    const p = new Pokoj({ ...wspolne, kod: k, klucz, ip, joinUrl: `${baza || adresBazowy}p/${k}` });
    pokoje.set(k, p);
    return p;
  }
  function usunPokoj(p, powod) {
    if (pokoje.get(p.kod) === p) pokoje.delete(p.kod);
    p.zamknij(POKOJE.ZAMKNIECIE.brak, powod);
  }
  function sprzataj() {
    for (const p of [...pokoje.values()]) if (p.przeterminowany()) usunPokoj(p, 'wygasl');
    noweNaIp.sprzataj();
    zleKodyNaIp.sprzataj();
  }
  // Szuka pokoju po kodzie od klienta. Zwraca Pokoj, null (nie ma) albo 'limit' (ten adres zgadywał za często —
  // wtedy nie mówimy nawet o dobrym kodzie, inaczej limit nic by nie dawał).
  function znajdzPokoj(req, surowy, ip = ipKlienta(req, zaufaneProxy)) {
    if (zleKodyNaIp.wyczerpany(ip)) return 'limit';
    const p = pokoje.get(oczyscKod(surowy));
    if (p) return p;
    // Powtarzanie tego samego złego kodu to nie zgadywanie (np. telefony wracające do wygasłej gry) — liczy się raz.
    zleKodyNaIp.zapisz(ip, oczyscKod(surowy) || 'nie-kod');
    return null;
  }

  let ostrzezonoProxy = false;
  function sprawdzProxy(req) {
    if (zaufaneProxy || ostrzezonoProxy || !req.headers['x-forwarded-for']) return;
    ostrzezonoProxy = true;
    log('⚠️  Żądania idą przez proxy albo tunel, a ZAUFANE_PROXY nie jest ustawione: limity liczą wszystkich razem, a kod QR ma adres lokalny. Ustaw ZAUFANE_PROXY=1 (docs/HOSTING.md).');
  }

  // ───────── HTTP ─────────
  function json(res, status, obj, glowa) {
    res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(glowa ? undefined : JSON.stringify(obj));
  }
  function utworz(req, res) {
    // Własny nagłówek = obca strona nie utworzy pokoju cudzą przeglądarką (wymagałby zgody CORS, której nie dajemy).
    if (!req.headers['x-bystrzak']) return json(res, 403, { blad: 'Brak nagłówka X-Bystrzak.' });
    if (pokoje.size >= limity.MAX_POKOI) return json(res, 503, { blad: 'Wszystkie pokoje są teraz zajęte. Spróbuj za kilka minut.' });
    const ip = ipKlienta(req, zaufaneProxy);
    if (noweNaIp.wyczerpany(ip)) return json(res, 429, { blad: 'Za dużo nowych gier naraz. Odczekaj kilka minut.' });
    const moje = [...pokoje.values()].filter((x) => x.ip === ip);
    if (moje.length >= limity.OTWARTE_NA_IP) {
      // Każde otwarcie /tv to nowy pokój, więc najpierw zwalniamy porzucony: bez graczy i od minuty bez połączeń.
      const porzucony = moje.find((x) => !x.gra.gracze.length && x.pustyOd != null && teraz() - x.pustyOd >= 60000);
      if (!porzucony) return json(res, 429, { blad: `Macie już ${moje.length} otwartych gier. Dokończcie którąś albo spróbujcie później.` });
      usunPokoj(porzucony, 'porzucony');
    }
    noweNaIp.zapisz(ip);
    const p = nowyPokoj({ ip, baza: publicUrl || (zaufaneProxy ? adresZProxy(req) : null) });
    json(res, 201, { kod: p.kod, klucz: p.klucz });
  }

  const server = http.createServer((req, res) => {
    try {
      sprawdzProxy(req);
      const p = new URL(req.url, 'http://x').pathname;
      const glowa = req.method === 'HEAD';
      const brak = (status = 404) => { res.writeHead(status); res.end(); };
      req.resume();
      if (req.method === 'POST' && p === '/pokoj') return utworz(req, res);
      if (req.method !== 'GET' && !glowa) return brak(405);
      if (p === '/' || p === '/index.html') return wyslijPlik(res, path.join(PUBLIC, 'start.html'), glowa);
      if (p === '/zdrowie') return json(res, 200, { ok: true, pokoje: pokoje.size }, glowa);
      if (p === '/info.json') return json(res, 200, { joinUrl: publicUrl || (zaufaneProxy ? adresZProxy(req) : adresBazowy) }, glowa);
      if (p === '/p' || p === '/p/') { res.writeHead(302, { Location: '/' }); return res.end(); }
      const qr = p.match(/^\/p\/([^/]+)\/qr\.svg$/);
      if (qr) {
        const pokoj = znajdzPokoj(req, qr[1]);
        if (!pokoj || pokoj === 'limit') return brak(pokoj ? 429 : 404);
        return pokoj.svgQr().then((svg) => {
          res.writeHead(200, { 'Content-Type': MIME['.svg'], 'Cache-Control': 'no-cache' });
          res.end(glowa ? undefined : svg);
        }).catch(() => brak(500));
      }
      // Strona jest taka sama dla dobrego i złego kodu; o pokoju mówi dopiero WebSocket (tam działa limit prób).
      if (/^\/tv(\/[^/]*)?\/?$/.test(p)) return wyslijPlik(res, path.join(PUBLIC, 'tv.html'), glowa);
      if (/^\/p\/[^/]+\/?$/.test(p)) return wyslijPlik(res, path.join(PUBLIC, 'telefon.html'), glowa);
      if (p.startsWith('/lektor/zywo-')) { // (008) nagrania na żywo — tylko nazwy wydane przez pokoje (losowe 128 bitów)
        const nazwa = p.slice('/lektor/'.length);
        for (const pokoj of pokoje.values()) {
          const f = pokoj.plikiZywe.get(nazwa);
          if (f) return wyslijPlik(res, f, glowa, 'no-store');
        }
        return brak();
      }
      if (p.startsWith('/shared/')) {
        const f = wKatalogu(SHARED, p.slice('/shared/'.length));
        if (!f || path.extname(f) !== '.js') return brak();
        return wyslijPlik(res, f, glowa);
      }
      const f = wKatalogu(PUBLIC, p.slice(1));
      if (!f) return brak();
      return wyslijPlik(res, f, glowa, NAGRANIE.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache');
    } catch (e) {
      try { res.writeHead(500); res.end(); } catch (e2) { /* nic */ }
    }
  });

  // ───────── WebSocket ─────────
  // Zły kod: gniazdo jest przyjmowane i od razu zamykane z kodem 4004, bo odrzuconego uzgodnienia przeglądarka nie
  // odróżnia od braku sieci i klient łączyłby się w kółko.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  const gniazdaIp = new Map(); // ip → liczba otwartych gniazd na całym serwerze
  function policzGniazdo(ws, ip) {
    const n = (gniazdaIp.get(ip) || 0) + 1;
    gniazdaIp.set(ip, n);
    ws.on('close', () => {
      const m = gniazdaIp.get(ip) - 1;
      if (m > 0) gniazdaIp.set(ip, m); else gniazdaIp.delete(ip);
    });
    return n;
  }
  server.on('upgrade', (req, socket, reszta) => {
    socket.on('error', () => {});
    let url;
    try { url = new URL(req.url, 'http://x'); } catch (e) { return socket.destroy(); }
    if (url.pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, reszta, (ws) => {
      ws.on('error', () => {});
      const ip = ipKlienta(req, zaufaneProxy);
      const nadmiar = policzGniazdo(ws, ip) > limity.GNIAZD_NA_IP;
      const pokoj = znajdzPokoj(req, url.searchParams.get('pokoj'), ip);
      if (pokoj === 'limit' || !pokoj) {
        dziennik.zapisz({ typ: 'ws_odmowa', kod: oczyscKod(url.searchParams.get('pokoj')), ip: skrocIp(ip), powod: pokoj ? 'za duzo prob' : 'nie ma pokoju' });
      }
      if (pokoj === 'limit') return zamknijWs(ws, POKOJE.ZAMKNIECIE.limit, 'za duzo prob');
      if (!pokoj) return zamknijWs(ws, POKOJE.ZAMKNIECIE.brak, 'nie ma takiego pokoju');
      pokoj.podlacz(ws, nadmiar, ip);
    });
  });

  const sprzatanie = setInterval(() => {
    try { sprzataj(); } catch (e) { console.error('Błąd sprzątania pokoi:', e); }
  }, limity.SPRZATANIE_MS);

  let zamykanie = null;
  function close() {
    if (zamykanie) return zamykanie;
    clearInterval(sprzatanie);
    for (const p of pokoje.values()) p.zamknij(1001, 'serwer sie zamyka'); // klienci łączą się ponownie po restarcie
    pokoje.clear();
    dziennik.zapisz({ typ: 'stop_serwera' });
    zamykanie = new Promise((r) => {
      // (013) zamknięty serwer = log na dysku (SIGTERM kończy proces zaraz po close())
      server.close(() => dziennik.zamknij().then(r, r));
      const dobij = () => {
        for (const ws of wss.clients) ws.terminate();
        server.closeAllConnections();
      };
      const t0 = Date.now();
      const czekaj = setInterval(() => { // chwila na ramki zamknięcia
        if (wss.clients.size && Date.now() - t0 < 300) return;
        clearInterval(czekaj);
        dobij();
      }, 10);
    });
    return zamykanie;
  }

  return new Promise((resolve, reject) => {
    server.once('error', (e) => {
      clearInterval(sprzatanie); // inaczej proces nie kończy się po EADDRINUSE (uruchom() w testach)
      dziennik.zamknij().then(() => reject(e), () => reject(e));
    });
    server.listen(o.port == null ? 3300 : o.port, o.host || '0.0.0.0', () => {
      const port = server.address().port;
      if (!adresBazowy) adresBazowy = `http://${adresLan()}:${port}/`;
      log('');
      log(`🧠 Bystrzak — „${zestaw.tytul}” (${zestaw.pytania.length} pytań)`);
      log(`📺 Ekran TV:   http://localhost:${port}/tv   (każde otwarcie tworzy nową grę)`);
      log(`📱 Telefony:   ${adresBazowy}   (kod gry albo QR z ekranu TV)`);
      for (const w of ostrzezenia) log(`⚠️  ${w}`);
      log(o.ai ? '🤖 Runda graczy (tematy → pytania z AI): włączona' : '🤖 Runda graczy: wyłączona (brak ANTHROPIC_API_KEY albo BYSTRZAK_AI=0)');
      if (dziennik.katalog) log(`📝 Log gier:  ${dziennik.katalog}   (npm run logi -- <KOD>)`);
      const env = {};
      for (const k of ENV_DO_LOGU) if (process.env[k] != null) env[k] = process.env[k];
      if (dziennik.katalog) dziennik.zapisz(Object.assign({ typ: 'start_serwera', port, zestaw: zestaw.tytul, pytan: zestaw.pytania.length, plik: path.relative(KORZEN, plik),
        szybko: !!o.szybko, zaufaneProxy, publicUrl, node: process.version, env }, wersja()));
      const braki = brakiLektora(zestaw);
      if (braki.length) log(`🎙️  Lektor nie ma nagrań dla ${braki.length} kwestii (zagra głos przeglądarki). Uruchom: npm run lektor -- ${path.relative(process.cwd(), plik) || plik}`);
      log('');
      const srv = { port, joinUrl: adresBazowy, zestaw, server, pokoje, kolejka: wspolne.kolejka, nowyPokoj, sprzataj, close };
      if (o.pokoj) {
        const pokoj = nowyPokoj(o.pokoj === true ? {} : o.pokoj);
        Object.assign(srv, { pokoj, gra: pokoj.gra, kod: pokoj.kod, klucz: pokoj.klucz });
      }
      resolve(srv);
    });
  });
}

if (require.main === module) {
  const plik = process.argv[2] || process.env.PYTANIA || path.join(KORZEN, 'pytania', 'przyklad.json');
  const naraz = Number(process.env.LEKTOR_NARAZ);
  uruchom({
    port: process.env.PORT ? Number(process.env.PORT) : 3300,
    plik,
    szybko: process.env.SZYBKO === '1',
    publicUrl: process.env.PUBLIC_URL || null,
    zaufaneProxy: process.env.ZAUFANE_PROXY,
    limity: naraz >= 1 ? { SYNTEZA_NARAZ: naraz } : {},
    logi: opcjeLogow(),
    ai: require('./serwer/ai').zEnv(),
  }).then((srv) => {
    for (const s of ['SIGTERM', 'SIGINT']) {
      process.once(s, () => {
        setTimeout(() => process.exit(0), 3000).unref(); // gdyby coś trzymało połączenie
        srv.close().then(() => process.exit(0));
      });
    }
  }).catch((e) => {
    console.error(`❌ ${e.message}`);
    if (e.code === 'EADDRINUSE') console.error(`Port ${e.port} jest zajęty — ustaw inny, np.: PORT=${(e.port || 3300) + 1} npm start`);
    process.exit(1);
  });
}

/** (013) Log gier ze zmiennych: LOGI=0 wyłącza, LOGI_DIR (domyślnie logi/ w repo), LOGI_DNI (14). */
function opcjeLogow(env = process.env) {
  if (env.LOGI === '0') return false;
  const dni = Number(env.LOGI_DNI);
  return { katalog: env.LOGI_DIR || path.join(KORZEN, 'logi'), dni: dni > 0 ? dni : 14 };
}

module.exports = { uruchom, brakiLektora, adresLan, opcjeLogow };
