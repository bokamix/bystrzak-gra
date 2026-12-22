'use strict';

// (011) Pokoje: kilka gier naraz na jednym serwerze, klucz TV, limity, sprzątanie, kolejka syntezy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { uruchom } = require('../server');
const { Kolejka } = require('../serwer/kolejka');
const { LimitIp, Wiadro, oczyscIp, ipKlienta, liczbaProxy } = require('../serwer/limity');
const { POKOJE, oczyscKod } = require('../shared/konfig');
const { PRZYKLAD } = require('./pomoc');

const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
async function az(warunek, opis, ms = 5000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await warunek()) return; await czekaj(10); }
  throw new Error('Nie doczekałem się: ' + opis);
}
const start = (o) => uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', ...o });

function klient(srv, kod, naglowki = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?pokoj=${kod}`, { headers: naglowki });
    const k = { ws, stan: null, stany: 0, witaj: null, ekran: null, bledy: [], zamkniety: null, wyslij: (o) => ws.send(JSON.stringify(o)) };
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t === 'stan') { k.stan = m.stan; k.stany++; resolve(k); }
      if (m.t === 'witaj') k.witaj = m;
      if (m.t === 'ekran') k.ekran = m;
      if (m.t === 'blad') k.bledy.push(m.tekst);
    });
    ws.on('close', (c) => { k.zamkniety = c; resolve(k); });
    ws.on('error', () => {});
  });
}
const tv = async (srv, p, glos = false) => { const k = await klient(srv, p.kod); k.wyslij({ t: 'tv', klucz: p.klucz, glos }); await az(() => k.ekran, 'ekran'); return k; };
const gracz = async (srv, p, imie, token) => { const k = await klient(srv, p.kod); k.wyslij({ t: 'dolacz', imie, token }); await az(() => k.witaj || k.bledy.length, 'witaj'); return k; };
const utworz = (srv, naglowki = {}) => fetch(`http://127.0.0.1:${srv.port}/pokoj`, { method: 'POST', headers: { 'X-Bystrzak': '1', ...naglowki } });

test('kod: alfabet bez mylących znaków, wielkość liter bez znaczenia', () => {
  assert.ok(!/[0O1IL]/.test(POKOJE.ALFABET));
  assert.equal(oczyscKod(' k7qf '), 'K7QF');
  for (const zly of ['K7Q', 'K7QFA', 'K0QF', 'K7Q!', '', null, undefined, {}]) assert.equal(oczyscKod(zly), null);
});

test('POST /pokoj tworzy pokój z kodem i kluczem; obca strona (bez nagłówka) nie; strony i QR', async () => {
  const srv = await start();
  try {
    const r = await utworz(srv);
    assert.equal(r.status, 201);
    const p = await r.json();
    assert.equal(oczyscKod(p.kod), p.kod);
    assert.match(p.klucz, /^[0-9a-f]{32}$/);
    assert.equal(srv.pokoje.get(p.kod).gra.joinUrl, `${srv.joinUrl}p/${p.kod}`);
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}/pokoj`, { method: 'POST' })).status, 403);
    assert.equal(srv.pokoje.size, 1);
    for (const s of ['/', '/tv', '/tv/', `/tv/${p.kod}`, `/p/${p.kod}`, `/p/${p.kod.toLowerCase()}`, '/p/ZZZZ']) {
      const o = await fetch(`http://127.0.0.1:${srv.port}${s}`);
      assert.equal(o.status, 200, s);
      assert.match(o.headers.get('content-type'), /text\/html/, s);
      const html = await o.text();
      assert.ok(!html.includes(p.klucz), 'klucz nie wychodzi w HTML');
    }
    assert.match(await (await fetch(`http://127.0.0.1:${srv.port}/p/${p.kod.toLowerCase()}/qr.svg`)).text(), /<svg/);
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}/p/ZZZZ/qr.svg`)).status, 404);
    const z = await fetch(`http://127.0.0.1:${srv.port}/zdrowie`);
    assert.deepEqual([z.status, await z.json()], [200, { ok: true, pokoje: 1 }]);
  } finally { await srv.close(); }
});

test('dwa pokoje naraz: gracze, stan, tokeny i klucze nie przeciekają', async () => {
  const srv = await start();
  try {
    const A = srv.nowyPokoj();
    const B = srv.nowyPokoj();
    assert.notEqual(A.kod, B.kod);
    const tvA = await tv(srv, A);
    const tvB = await tv(srv, B);
    const ola = await gracz(srv, A, 'Ola');
    const kuba = await gracz(srv, B, 'Kuba');
    await az(() => tvA.stan.gracze.length === 1 && tvB.stan.gracze.length === 1, 'gracze w obu');
    assert.deepEqual([tvA.stan.gracze[0].imie, tvA.stan.kod], ['Ola', A.kod]);
    assert.deepEqual([tvB.stan.gracze[0].imie, tvB.stan.kod], ['Kuba', B.kod]);
    assert.ok(tvA.stan.joinUrl.endsWith('/p/' + A.kod));

    tvA.wyslij({ t: 'start' });
    await az(() => A.gra.faza !== 'lobby', 'start A');
    const stanyB = tvB.stany;
    await czekaj(300);
    assert.equal(B.gra.faza, 'lobby', 'start w A nie rusza B');
    assert.equal(tvB.stany, stanyB, 'zmiany w A nie są rozsyłane do B');
    assert.equal(kuba.stan.faza, 'lobby');

    // token z A nie daje wejścia do gracza z A ani żadnego w B
    const obcy = await gracz(srv, B, undefined, ola.witaj.token);
    assert.equal(obcy.witaj, null);
    const obcy2 = await gracz(srv, B, 'Ola', ola.witaj.token);
    assert.notEqual(obcy2.witaj.token, ola.witaj.token);
    // klucz z A nie steruje B
    const zlyTv = await klient(srv, B.kod);
    zlyTv.wyslij({ t: 'tv', klucz: A.klucz });
    await az(() => zlyTv.ekran, 'ekran');
    assert.equal(zlyTv.ekran.steruje, false);
  } finally { await srv.close(); }
});

test('odświeżenie: telefon wraca tokenem do tego samego gracza, TV kluczem do tej samej gry', async () => {
  const srv = await start({ pokoj: true });
  try {
    const t1 = await tv(srv, srv.pokoj);
    const g1 = await gracz(srv, srv.pokoj, 'Ola');
    t1.wyslij({ t: 'start' });
    await az(() => srv.gra.faza !== 'lobby', 'start');
    t1.ws.close(); g1.ws.close();
    await az(() => srv.pokoj.gniazda.size === 0, 'wszyscy wyszli');
    const g2 = await gracz(srv, srv.pokoj, undefined, g1.witaj.token);
    assert.equal(g2.witaj.id, g1.witaj.id);
    const t2 = await tv(srv, srv.pokoj);
    assert.equal(t2.ekran.steruje, true);
    assert.notEqual(t2.stan.faza, 'lobby');
    assert.equal(t2.stan.gracze.length, 1);
  } finally { await srv.close(); }
});

test('ekran bez klucza to podgląd: widzi grę, nie steruje, nie liczy się jako lektor, nie dostaje plików', async () => {
  const srv = await start({ pokoj: true });
  try {
    const host = await tv(srv, srv.pokoj);
    for (const klucz of [undefined, null, '', 'zly', srv.klucz.slice(1), [srv.klucz], { a: 1 }]) {
      const p = await klient(srv, srv.kod);
      p.wyslij({ t: 'tv', klucz, glos: true });
      await az(() => p.ekran, 'ekran');
      assert.equal(p.ekran.steruje, false);
      p.ws.close();
    }
    const p = await klient(srv, srv.kod);
    p.wyslij({ t: 'tv', glos: true });
    await gracz(srv, srv.pokoj, 'Ola');
    await az(() => p.stan.gracze.length === 1, 'podgląd widzi graczy');
    assert.equal(srv.gra.ekrany, 0, 'podgląd nie wstrzymuje faz na lektora');
    assert.ok(!('pliki' in p.stan.lektor) && !('gotowe' in p.stan.lektor));
    assert.ok('pliki' in host.stan.lektor);
    for (const t of ['start', 'dalej', 'nowa_gra', 'lektor_koniec']) p.wyslij({ t, seq: 1 });
    await az(() => p.bledy.length === 4, 'odmowy');
    assert.equal(srv.gra.faza, 'lobby');
    assert.ok(!JSON.stringify([p.stan, host.stan]).includes(srv.klucz), 'klucz nie wychodzi w migawce');
    host.wyslij({ t: 'start' });
    await az(() => srv.gra.faza !== 'lobby', 'twórca steruje');
  } finally { await srv.close(); }
});

test('zły kod: zamknięcie 4004; po limicie prób 4029 także dla dobrego kodu, tylko z tego adresu', async () => {
  const zegar = { t: 1e6 };
  const srv = await start({ pokoj: true, zaufaneProxy: 1, teraz: () => zegar.t, limity: { ZLE_KODY_NA_IP: { ile: 3, okres: 60000 } } });
  try {
    const ja = { 'X-Forwarded-For': '9.9.9.9, 5.5.5.5' };
    assert.equal((await klient(srv, '', ja)).zamkniety, 4004);
    for (let i = 0; i < 6; i++) assert.equal((await klient(srv, 'ZZZZ', ja)).zamkniety, 4004, 'powtórka tego samego kodu liczy się raz');
    assert.equal((await klient(srv, srv.kod.toLowerCase(), ja)).zamkniety, null, 'małe litery działają');
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}/p/YYYY/qr.svg`, { headers: ja })).status, 404, 'QR też liczy próby');
    assert.equal((await klient(srv, srv.kod, ja)).zamkniety, 4029);
    assert.equal((await klient(srv, srv.kod, { 'X-Forwarded-For': '5.5.5.5, 7.7.7.7' })).zamkniety, null, 'inny adres gra dalej');
    zegar.t += 61000;
    assert.equal((await klient(srv, srv.kod, ja)).zamkniety, null, 'limit mija');
  } finally { await srv.close(); }
});

test('limity: liczba pokoi, tworzenie na adres IP, gniazda w pokoju, wiadomości na gniazdo', async () => {
  const srv = await start({ pokoj: true, limity: { MAX_POKOI: 4, POCZEKALNIA: { ile: 2, ms: 100 }, NOWE_NA_IP: { ile: 2, okres: 60000 }, MAX_GNIAZD: 3, WIADOMOSCI: { naSekunde: 1, zapas: 20 } } });
  try {
    assert.equal((await utworz(srv)).status, 201);
    assert.equal((await utworz(srv, { 'X-Forwarded-For': '1.2.3.4' })).status, 201);
    assert.equal((await utworz(srv, { 'X-Forwarded-For': '1.2.3.5' })).status, 429, 'bez ZAUFANE_PROXY nagłówek nie obchodzi limitu');
    assert.ok(srv.nowyPokoj());
    assert.equal(srv.nowyPokoj(), null, 'serwer pełny');
    assert.equal((await utworz(srv)).status, 503);

    const k = await gracz(srv, srv.pokoj, 'Ola');
    await klient(srv, srv.kod);
    await klient(srv, srv.kod);
    assert.equal((await klient(srv, srv.kod)).zamkniety, 4013);
    for (let i = 0; i < 60; i++) k.wyslij({ t: 'nieznane' });
    await czekaj(200);
    assert.ok(k.bledy.length <= 22 && k.bledy.some((b) => /Za szybko/.test(b)), String(k.bledy.length));
    for (let i = 0; i < 600; i++) k.wyslij({ t: 'nieznane' });
    await az(() => k.zamkniety != null, 'zalewające gniazdo zamknięte');
  } finally { await srv.close(); }
});

test('sprzątanie: pusty pokój po 30 min, każdy po 6 h; znikają zegary i pliki mp3, inne pokoje zostają', async () => {
  const zegar = { t: 1e9 };
  const pliki = [];
  const srv = await start({
    teraz: () => zegar.t,
    nagrajTeraz: async () => { const p = path.join(os.tmpdir(), `bystrzak-test-${process.pid}-${pliki.length}.mp3`); fs.writeFileSync(p, 'x'); pliki.push(p); return p; },
  });
  try {
    const pusty = srv.nowyPokoj();
    const zajety = srv.nowyPokoj();
    const t = await tv(srv, zajety);
    let tiki = 0;
    const tick = pusty.gra.tick.bind(pusty.gra);
    pusty.gra.tick = () => { tiki++; return tick(); };
    // plik lektora na żywo w pustym pokoju
    pusty.gra._powiedz(['Wygrywa Ola!'], ['Wygrywa Ola!']);
    pusty.gra.faza = 'koniec';
    pusty.rozeslij();
    await az(() => pusty.plikiZywe.size === 1, 'plik na żywo');
    const nazwa = [...pusty.plikiZywe.keys()][0];
    const adres = `http://127.0.0.1:${srv.port}/lektor/${nazwa}`;
    const odp = await fetch(adres);
    assert.deepEqual([odp.status, odp.headers.get('cache-control')], [200, 'no-store']);

    zegar.t += POKOJE.PUSTY_MS - 1; srv.sprzataj();
    assert.equal(srv.pokoje.size, 2);
    zegar.t += 1; srv.sprzataj();
    assert.deepEqual([...srv.pokoje.keys()], [zajety.kod], 'pokój z TV zostaje');
    await az(() => !fs.existsSync(pliki[0]), 'mp3 skasowany');
    assert.equal((await fetch(adres)).status, 404);
    const przed = tiki;
    await czekaj(120);
    assert.equal(tiki, przed, 'pętla usuniętego pokoju stoi');
    assert.equal((await klient(srv, pusty.kod)).zamkniety, 4004);

    zegar.t += POKOJE.MAX_WIEK_MS; srv.sprzataj();
    await az(() => t.zamkniety === 4004, 'po 6 h zamknięty mimo TV');
    assert.equal(srv.pokoje.size, 0);
  } finally { await srv.close(); for (const p of pliki) fs.rmSync(p, { force: true }); }
});

test('synteza kończąca się po zamknięciu pokoju: plik skasowany, sygnał przerwania dotarł', async () => {
  const p = path.join(os.tmpdir(), `bystrzak-test-pozny-${process.pid}.mp3`);
  let oddaj;
  let sygnal;
  const srv = await start({ pokoj: true, nagrajTeraz: (t, o) => { sygnal = o.sygnal; return new Promise((r) => { oddaj = r; }); } });
  try {
    srv.gra._powiedz(['Wygrywa Ola!'], ['Wygrywa Ola!']);
    srv.gra.faza = 'koniec';
    srv.pokoj.rozeslij();
    await az(() => oddaj, 'synteza ruszyła');
    srv.pokoj.zamknij();
    assert.equal(sygnal.aborted, true);
    fs.writeFileSync(p, 'x');
    oddaj(p);
    await az(() => !fs.existsSync(p), 'spóźniony plik skasowany');
  } finally { await srv.close(); }
});

test('błąd w jednym pokoju: zamyka się tylko on, drugi gra dalej', async () => {
  const srv = await start();
  const konsola = console.error;
  console.error = () => {};
  try {
    const A = srv.nowyPokoj();
    const B = srv.nowyPokoj();
    const a = await tv(srv, A);
    const b = await tv(srv, B);
    await gracz(srv, B, 'Ola');
    A.gra.tick = () => { throw new Error('awaria testowa'); };
    await az(() => a.zamkniety === 4004, 'zepsuty pokój zamknięty');
    b.wyslij({ t: 'start' });
    await az(() => B.gra.faza === 'kategoria', 'B gra dalej');
  } finally { console.error = konsola; await srv.close(); }
});

test('kolejka syntezy: limit naraz na cały serwer, czekanie liczy się do limitu, wiszące zadanie zwalnia miejsce', async () => {
  const k = new Kolejka(2);
  let naraz = 0;
  let max = 0;
  const praca = (ms) => async () => { naraz++; max = Math.max(max, naraz); await czekaj(ms); naraz--; return 'ok'; };
  assert.deepEqual(await Promise.all(Array.from({ length: 6 }, () => k.dodaj(praca(20), { limitMs: 1000 }))), Array(6).fill('ok'));
  assert.equal(max, 2);

  const j = new Kolejka(1);
  j.dodaj(() => new Promise(() => {}), { limitMs: 100 }); // nigdy nie odpowie
  let ruszylo = false;
  const t0 = Date.now();
  assert.equal(await j.dodaj(async () => { ruszylo = true; }, { limitMs: 60 }), null);
  assert.ok(!ruszylo && Date.now() - t0 < 200, 'nie doczekało się i nie ruszyło');
  let pozostalo;
  assert.equal(await j.dodaj(async (ms) => { pozostalo = ms; return 'x'; }, { limitMs: 2000 }), 'x');
  assert.ok(pozostalo < 1900, 'zadanie dostaje tylko resztę limitu');
  assert.equal(await j.dodaj(async () => { throw new Error('x'); }, { limitMs: 100 }), null);

  const c = new AbortController();
  j.dodaj(() => czekaj(50), { limitMs: 500 });
  const wyrzucone = j.dodaj(async () => 'nie', { limitMs: 500, sygnal: c.signal });
  c.abort();
  assert.equal(await wyrzucone, null);
});

test('dwa pokoje kończą naraz: wspólna kolejka, każdy TV dostaje tylko swój plik', async () => {
  let naraz = 0;
  let max = 0;
  const srv = await start({
    limity: { SYNTEZA_NARAZ: 1 },
    nagrajTeraz: async (t) => { naraz++; max = Math.max(max, naraz); await czekaj(60); naraz--; return path.join(os.tmpdir(), `nie-ma-${/Ola/.test(t) ? 'a' : 'b'}.mp3`); },
  });
  try {
    const A = srv.nowyPokoj();
    const B = srv.nowyPokoj();
    const a = await tv(srv, A, true);
    const b = await tv(srv, B, true);
    for (const [p, t] of [[A, 'Wygrywa Ola!'], [B, 'Wygrywa Kuba!']]) { p.gra._powiedz([t], [t]); p.gra.faza = 'koniec'; p.rozeslij(); }
    await az(() => [a, b].every((k) => /^zywo-/.test(k.stan.lektor.pliki[0])), 'pliki w obu');
    assert.equal(max, 1);
    assert.deepEqual([a.stan.lektor.pliki, b.stan.lektor.pliki], [['zywo-nie-ma-a.mp3'], ['zywo-nie-ma-b.mp3']]);
  } finally { await srv.close(); }
});

test('adres publiczny: PUBLIC_URL > nagłówki zaufanego proxy > LAN; nagrania immutable, reszta no-cache', async () => {
  const proxy = { 'X-Forwarded-For': '1.1.1.1', 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'gra.example.com' };
  const adres = async (o, n) => {
    const srv = await start(o);
    try { const { kod } = await (await utworz(srv, n)).json(); return srv.pokoje.get(kod).gra.joinUrl.replace(kod, 'KOD'); } finally { await srv.close(); }
  };
  assert.equal(await adres({ zaufaneProxy: 1 }, proxy), 'https://gra.example.com/p/KOD');
  assert.match(await adres({}, proxy), /^http:\/\/[^/]+:\d+\/p\/KOD$/);
  assert.equal(await adres({ zaufaneProxy: 1, publicUrl: 'https://moja.example' }, proxy), 'https://moja.example/p/KOD');
  assert.match(await adres({ zaufaneProxy: 1 }, { ...proxy, 'X-Forwarded-Host': 'zly.example/"><script>' }), /^http:\/\/[^/<]+\/p\/KOD$/);

  const srv = await start();
  try {
    const cache = async (s) => (await fetch(`http://127.0.0.1:${srv.port}${s}`)).headers.get('cache-control');
    const mp3 = Object.values(require('../scripts/lektor').mapaPlikow())[0];
    assert.match(await cache('/lektor/' + mp3), /immutable/);
    for (const s of ['/', '/tv.js', '/shared/konfig.js', '/lektor.js']) assert.equal(await cache(s), 'no-cache', s);
  } finally { await srv.close(); }
});

test('limity: okno na adres, wiadro, adresy IPv6 i proxy', () => {
  const z = { t: 0 };
  const l = new LimitIp({ ile: 2, okres: 100 }, () => z.t);
  assert.deepEqual([l.sprobuj('a'), l.sprobuj('a'), l.sprobuj('a'), l.sprobuj('b')], [true, true, false, true]);
  z.t = 101; l.sprzataj();
  assert.equal(l.mapa.size, 0);
  const w = new Wiadro({ naSekunde: 10, zapas: 2 }, () => z.t);
  assert.deepEqual([w.wez(), w.wez(), w.wez()], [true, true, false]);
  z.t += 100;
  assert.equal(w.wez(), true);
  assert.equal(oczyscIp('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(oczyscIp('2001:db8:0:7::1'), oczyscIp('2001:0db8:0000:0007:aaaa:bbbb:cccc:dddd'));
  assert.notEqual(oczyscIp('2001:db8:0:7::1'), oczyscIp('2001:db8:0:8::1'));
  for (const x of ['1.2.3.4:5678', '[::ffff:1.2.3.4]:80', '::ffff:1.2.3.4']) assert.equal(oczyscIp(x), '1.2.3.4', x);
  for (const x of ['[2001:db8:0:7::1]:443', '[2001:db8:0:7::1]']) assert.equal(oczyscIp(x), oczyscIp('2001:db8:0:7::1'), x);
  assert.deepEqual([undefined, null, '', '0', '1', ' 2 ', 3].map(liczbaProxy), [0, 0, 0, 0, 1, 2, 3]);
  for (const x of ['true', true, 'tak', '-1', '1.5', '10.0.0.1', NaN]) assert.throws(() => liczbaProxy(x), /ZAUFANE_PROXY musi być liczbą/, String(x));
  const req = { headers: { 'x-forwarded-for': 'udawany, 2.2.2.2, 3.3.3.3' }, socket: { remoteAddress: '10.0.0.1' } };
  assert.deepEqual([0, 1, 2].map((n) => ipKlienta(req, n)), ['10.0.0.1', '3.3.3.3', '2.2.2.2']);
});

test('ZAUFANE_PROXY=true: czytelny błąd startu; /info.json za proxy nie zdradza adresu LAN', async () => {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: '0', ZAUFANE_PROXY: 'true' } });
  let bledy = '';
  proc.stderr.on('data', (d) => { bledy += d; });
  assert.equal(await new Promise((r) => proc.on('exit', r)), 1);
  assert.match(bledy, /ZAUFANE_PROXY musi być liczbą.*„true”/);
  assert.ok(!/at .*server\.js/.test(bledy), 'bez śladu stosu');

  const info = async (o, headers) => {
    const srv = await start(o);
    try { return [(await (await fetch(`http://127.0.0.1:${srv.port}/info.json`, { headers })).json()).joinUrl, srv.joinUrl]; } finally { await srv.close(); }
  };
  const [a, lan] = await info({ zaufaneProxy: 1 }, { 'X-Forwarded-Host': 'gra.example.com', 'X-Forwarded-Proto': 'https' });
  assert.equal(a, 'https://gra.example.com/');
  assert.notEqual(a, lan);
  assert.equal((await info({ zaufaneProxy: 1 }, { 'X-Forwarded-Host': 'zly"host' }))[0], null);
  assert.equal((await info({ zaufaneProxy: 1, publicUrl: 'https://moja.example' }))[0], 'https://moja.example/');
});

test('przerwane pobieranie mp3 nie zostawia otwartych plików; błąd odczytu zrywa odpowiedź, serwer żyje', async () => {
  const duzy = path.join(os.tmpdir(), `bystrzak-test-duzy-${process.pid}.mp3`);
  fs.writeFileSync(duzy, Buffer.alloc(20e6)); // nie mieści się w buforach gniazda, więc przerwanie trafia w środek
  const srv = await start({ pokoj: true });
  const oryginal = fs.createReadStream;
  const strumienie = [];
  fs.createReadStream = (...a) => { const s = oryginal(...a); strumienie.push(s); return s; };
  try {
    srv.pokoj.plikiZywe.set('zywo-duzy.mp3', duzy);
    const nagranie = '/lektor/' + Object.values(require('../scripts/lektor').mapaPlikow())[0];
    const przerwij = (sciezka, odRazu) => new Promise((r) => {
      const req = http.get({ port: srv.port, host: '127.0.0.1', path: sciezka, agent: false }, (res) => res.once('data', () => { res.destroy(); r(); }));
      req.on('error', r);
      if (odRazu) req.on('socket', (g) => g.on('connect', () => setImmediate(() => req.destroy())));
    });
    await Promise.all(Array.from({ length: 30 }, (_, i) => przerwij(i % 3 === 0 ? nagranie : '/lektor/zywo-duzy.mp3', i % 3 === 1)));
    await az(() => strumienie.length >= 20 && strumienie.every((s) => s.closed), 'wszystkie pliki zamknięte');

    fs.createReadStream = (...a) => { const s = oryginal(...a); s.once('data', () => s.destroy(new Error('dysk'))); return s; };
    await assert.rejects(fetch(`http://127.0.0.1:${srv.port}/lektor/zywo-duzy.mp3`).then((r) => r.arrayBuffer()));
    fs.createReadStream = () => oryginal('/nie/ma/takiego');
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}/tv.js`)).status, 500);
    fs.createReadStream = oryginal;
    assert.equal((await fetch(`http://127.0.0.1:${srv.port}${nagranie}`).then((r) => r.arrayBuffer())).byteLength > 1000, true);
  } finally { fs.createReadStream = oryginal; await srv.close(); fs.rmSync(duzy, { force: true }); }
});

test('rozsyłanie: seria zmian scala się, powtórka bez zmian nie idzie do innych, nadawca ma odpowiedź od razu', async () => {
  const srv = await start({ pokoj: true, limity: { ODSTEP_STANU_SZYBKO_MS: 400, WIADOMOSCI: { naSekunde: 1000, zapas: 1000 } } });
  try {
    const host = await tv(srv, srv.pokoj);
    const a = await gracz(srv, srv.pokoj, 'Ola');
    const b = await gracz(srv, srv.pokoj, 'Kuba');
    await az(() => host.stan.gracze.length === 2, 'obaj');
    await czekaj(500);
    let przed = [host.stany, b.stany];
    for (let i = 0; i < 100; i++) { a.wyslij({ t: 'dolacz', token: a.witaj.token, imie: 'Ola' }); host.wyslij({ t: 'tv', klucz: srv.klucz }); }
    await czekaj(900);
    assert.equal(b.stany, przed[1], 'powtórka bez zmian nie jest rozsyłana');
    assert.ok(host.stany - przed[0] <= 4, 'i nie zalewa nadawcy: ' + (host.stany - przed[0]));

    przed = [host.stany, b.stany];
    for (let i = 0; i < 100; i++) a.wyslij({ t: 'dolacz', token: a.witaj.token, imie: 'Ola' + i });
    await az(() => b.stan.gracze.some((g) => g.imie === 'Ola99'), 'ostatnia zmiana dociera');
    assert.ok(b.stany - przed[1] <= 4, 'sto zmian w kilku migawkach: ' + (b.stany - przed[1]));

    const t0 = Date.now();
    a.wyslij({ t: 'start' }); // a dostał migawkę przed chwilą, a mimo to nie czeka na odstęp
    await az(() => a.stan.faza !== 'lobby', 'odpowiedź dla nadawcy');
    assert.ok(Date.now() - t0 < 200, 'nadawca nie czeka: ' + (Date.now() - t0));
  } finally { await srv.close(); }
});

test('rozsyłanie nie rusza pomiaru czasu: pokazano, czasMs i lektor_koniec z chwili odebrania, mimo zalewania pokoju', async () => {
  // Duży odstęp: gdyby czas liczył się od rozesłania, różnica byłaby widoczna.
  const srv = await start({ pokoj: true, szybko: false, limity: { ODSTEP_STANU_MS: 700 } });
  let zalew;
  try {
    const { gra } = srv;
    const host = await tv(srv, srv.pokoj, true);
    const a = await gracz(srv, srv.pokoj, 'Ola');
    const b = await gracz(srv, srv.pokoj, 'Kuba');
    host.wyslij({ t: 'start' });
    await az(() => gra.faza === 'zaczynamy', 'start');
    let t = Date.now();
    host.wyslij({ t: 'lektor_koniec', seq: gra.lektor.seq });
    await az(() => gra.lektorKoniec != null, 'lektor_koniec');
    assert.ok(Math.abs(gra.lektorKoniec - t) < 60, 'lektor_koniec z chwili odebrania');
    for (let i = 0; i < 20 && gra.faza !== 'odpowiedz'; i++) { gra._zakonczFaze('dalej'); }
    assert.equal(gra.faza, 'odpowiedz');
    const widzowie = await Promise.all(Array.from({ length: 20 }, () => klient(srv, srv.kod)));
    zalew = setInterval(() => widzowie.forEach((w) => w.wyslij({ t: 'tv' })), 25);
    await czekaj(300);
    const id = [a, b].map((k) => k.witaj.id);
    const t0 = Date.now();
    a.wyslij({ t: 'pokazano', nr: gra.nrWGrze });
    await czekaj(150);
    const t1 = Date.now();
    b.wyslij({ t: 'pokazano', nr: gra.nrWGrze });
    await az(() => gra.pokazano.size === 2, 'pokazano obu');
    assert.ok(Math.abs(gra.pokazano.get(id[0]) - t0) < 60 && Math.abs(gra.pokazano.get(id[1]) - t1) < 60, 'pokazano z chwili odebrania');
    await czekaj(400);
    const ile = Date.now() - t0;
    a.wyslij({ t: 'odpowiedz', nr: 0, liczba: '1' });
    await az(() => gra.odpowiedzi.has(id[0]), 'odpowiedź');
    assert.ok(Math.abs(gra.odpowiedzi.get(id[0]).czasMs - ile) < 60, `${gra.odpowiedzi.get(id[0]).czasMs} ≈ ${ile}`);
    await az(() => a.stan.ja.odpowiedz != null, 'potwierdzenie u gracza', 300);
  } finally { clearInterval(zalew); await srv.close(); }
});

test('połączenia na adres IP: limit na cały serwer, inne adresy wchodzą, TV z kluczem też, zwolnione miejsce wraca', async () => {
  const srv = await start({ zaufaneProxy: 1, limity: { GNIAZD_NA_IP: 4, POCZEKALNIA: { ile: 5, ms: 150 } } });
  try {
    const A = srv.nowyPokoj();
    const B = srv.nowyPokoj();
    const ja = { 'X-Forwarded-For': '5.5.5.5:1234' };
    const moje = [];
    for (let i = 0; i < 4; i++) moje.push(await klient(srv, (i % 2 ? A : B).kod, ja));
    const piaty = await klient(srv, B.kod, ja);
    assert.deepEqual([piaty.zamkniety, piaty.stan], [4029, null]);
    assert.equal((await klient(srv, B.kod, { 'X-Forwarded-For': '6.6.6.6' })).zamkniety, null);
    const ekran = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?pokoj=${B.kod}`, { headers: ja });
    ekran.on('open', () => ekran.send(JSON.stringify({ t: 'tv', klucz: B.klucz })));
    assert.equal(JSON.parse(await new Promise((r) => ekran.once('message', (d) => r(String(d))))).t, 'stan');
    ekran.close(); moje[0].ws.close();
    await az(async () => (await klient(srv, B.kod, ja)).zamkniety === null, 'miejsce się zwolniło');
  } finally { await srv.close(); }
});

test('komplet w pokoju: TV z kluczem wchodzi i steruje, telefon i zły klucz nie; poczekalnia ma własny limit', async () => {
  const srv = await start({ pokoj: true, limity: { MAX_GNIAZD: 2, POCZEKALNIA: { ile: 2, ms: 5000 } } });
  try {
    await gracz(srv, srv.pokoj, 'Ola');
    await klient(srv, srv.kod);
    const proba = (pierwsza) => new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?pokoj=${srv.kod}`);
      const m = [];
      ws.on('open', () => pierwsza && ws.send(JSON.stringify(pierwsza)));
      ws.on('message', (d) => { m.push(JSON.parse(String(d))); if (m[m.length - 1].t === 'ekran') resolve({ ws, m }); });
      ws.on('close', (kod) => resolve({ kod, m }));
    });
    assert.deepEqual(await proba({ t: 'tv', klucz: 'zly' }), { kod: 4013, m: [] });
    assert.deepEqual(await proba({ t: 'dolacz', imie: 'Kuba' }), { kod: 4013, m: [] });
    const czekajace = [proba(), proba(), proba(), proba()];
    await az(() => srv.pokoj.poczekalnia.size === 2, 'nadmiar czekających odpada');
    const host = await proba({ t: 'tv', klucz: srv.klucz });
    assert.equal(host.m.find((x) => x.t === 'ekran').steruje, true);
    host.ws.send('{"t":"start"}');
    await az(() => srv.gra.faza !== 'lobby', 'TV steruje');
    assert.equal(srv.gra.gracze.length, 1);
    await srv.close();
    assert.ok((await Promise.all(czekajace)).every((x) => x.m.length === 0), 'czekający nie widzą stanu gry');
  } finally { await srv.close(); }
});

test('gniazdo bez roli jest zamykane (4008), gracz, TV i podgląd zostają; jedno gniazdo tworzy najwyżej 3 graczy', async () => {
  const srv = await start({ pokoj: true, limity: { BEZ_ROLI_MS: 250 } });
  try {
    const bez = await klient(srv, srv.kod);
    const host = await tv(srv, srv.pokoj);
    const podglad = await klient(srv, srv.kod);
    podglad.wyslij({ t: 'tv' });
    const g = await gracz(srv, srv.pokoj, 'G1');
    await az(() => bez.zamkniety === 4008, 'bez roli zamknięte');
    await czekaj(300);
    assert.deepEqual([host, podglad, g].map((k) => k.zamkniety), [null, null, null]);

    for (const imie of ['G2', 'G3', 'G4', 'G5']) g.wyslij({ t: 'dolacz', imie });
    await az(() => g.bledy.length === 2, 'odmowa');
    assert.deepEqual(srv.gra.gracze.map((x) => x.imie), ['G1', 'G2', 'G3']);
    const t = g.witaj.token;
    g.wyslij({ t: 'dolacz', token: t });
    await az(() => g.witaj.token === t, 'powrót tokenem dalej działa');
    assert.equal(g.bledy.length, 2);
  } finally { await srv.close(); }
});

test('otwarte pokoje na adres IP: limit, inny adres może, porzucony bez graczy ustępuje miejsca', async () => {
  const zegar = { t: 1e9 };
  const srv = await start({ zaufaneProxy: 1, teraz: () => zegar.t, limity: { OTWARTE_NA_IP: 3, NOWE_NA_IP: { ile: 100, okres: 1000 } } });
  try {
    const ja = { 'X-Forwarded-For': '5.5.5.5' };
    const p = [];
    for (let i = 0; i < 3; i++) p.push(await (await utworz(srv, ja)).json());
    const r = await utworz(srv, ja);
    assert.equal(r.status, 429);
    assert.match((await r.json()).blad, /już 3 otwartych gier/);
    assert.equal((await utworz(srv, { 'X-Forwarded-For': '6.6.6.6' })).status, 201);
    await tv(srv, p[0]);                                          // ktoś patrzy
    const g = await gracz(srv, p[1], 'Ola'); g.ws.close();        // pusty, ale z graczem
    await az(() => srv.pokoje.get(p[1].kod).gniazda.size === 0, 'wyszła');
    zegar.t += 60000;
    assert.equal((await utworz(srv, ja)).status, 201);
    assert.deepEqual(p.map((x) => srv.pokoje.has(x.kod)), [true, true, false]);
    assert.equal((await utworz(srv, ja)).status, 429);
  } finally { await srv.close(); }
});

test('SIGTERM: serwer zamyka gniazda i kończy się kodem 0', { timeout: 20000 }, async () => {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: '0', SZYBKO: '1' } });
  let wyjscie = '';
  proc.stdout.on('data', (d) => { wyjscie += d; });
  await az(() => /localhost:(\d+)\/tv/.test(wyjscie), 'start', 10000);
  const port = Number(wyjscie.match(/localhost:(\d+)\/tv/)[1]);
  const { kod } = await (await utworz({ port })).json();
  const k = await klient({ port }, kod);
  assert.equal(k.zamkniety, null);
  proc.kill('SIGTERM');
  const kodWyjscia = await new Promise((r) => proc.on('exit', r));
  assert.equal(kodWyjscia, 0);
  await az(() => k.zamkniety === 1001, 'gniazdo zamknięte 1001');
});
