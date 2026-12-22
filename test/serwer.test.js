'use strict';

// Test integracyjny: prawdziwy serwer (losowy port, SZYBKO), TV + 3 boty przez WebSocket grają do `koniec`.
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { uruchom } = require('../server');
const { PRZYKLAD } = require('./pomoc');

function klient(srv) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?pokoj=${srv.kod}`);
    const k = { ws, stan: null, witaj: null, bledy: [], sluchacze: [] };
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t === 'stan') k.stan = m.stan;
      if (m.t === 'witaj') k.witaj = m;
      if (m.t === 'blad') k.bledy.push(m.tekst);
      for (const f of k.sluchacze.slice()) f(m);
    });
    k.wyslij = (o) => ws.send(typeof o === 'string' ? o : JSON.stringify(o));
    k.czekaj = (warunek, ms = 15000) => new Promise((res, rej) => {
      if (k.stan && warunek(k.stan)) return res(k.stan);
      const t = setTimeout(() => { k.sluchacze = k.sluchacze.filter((x) => x !== f); rej(new Error('Przekroczony czas; faza: ' + (k.stan && k.stan.faza))); }, ms);
      const f = (m) => {
        if (m.t === 'stan' && warunek(m.stan)) { clearTimeout(t); k.sluchacze = k.sluchacze.filter((x) => x !== f); res(m.stan); }
      };
      k.sluchacze.push(f);
    });
    ws.once('open', () => resolve(k));
    ws.once('error', reject);
  });
}

async function http(port, sciezka) {
  const r = await fetch(`http://127.0.0.1:${port}${sciezka}`);
  return { status: r.status, typ: r.headers.get('content-type'), tekst: await r.text() };
}

test('serwer: HTTP, QR, pełna gra TV + 3 boty przez WebSocket, złe wiadomości', { timeout: 120000 }, async () => {
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true });
  try {
    const { port } = srv;
    // HTTP
    const tel = await http(port, '/');
    assert.equal(tel.status, 200);
    assert.match(tel.typ, /text\/html/);
    assert.match((await http(port, '/tv')).tekst, /<html/i);
    const info = JSON.parse((await http(port, '/info.json')).tekst);
    assert.match(info.joinUrl, /^http:\/\/.+:\d+\/$/);
    const qr = await http(port, `/p/${srv.kod}/qr.svg`);
    assert.equal(qr.status, 200);
    assert.match(qr.typ, /image\/svg\+xml/);
    assert.match(qr.tekst, /<svg/);
    const konfig = await http(port, '/shared/konfig.js');
    assert.equal(konfig.status, 200);
    assert.match(konfig.tekst, /BystrzakKonfig/);
    assert.equal((await http(port, '/shared/../server.js')).status, 404);
    assert.equal((await http(port, '/%2e%2e/server.js')).status, 404);
    assert.equal((await http(port, '/nie-ma.txt')).status, 404);

    // WebSocket
    const tv = await klient(srv);
    tv.wyslij({ t: 'tv', klucz: srv.klucz });
    const boty = await Promise.all([klient(srv), klient(srv), klient(srv)]);
    for (const [i, b] of boty.entries()) {
      b.wyslij({ t: 'dolacz', imie: 'Bot ' + (i + 1), awatar: '🦊' });
    }
    await tv.czekaj((s) => s.gracze.length === 3);
    for (const b of boty) {
      await b.czekaj((s) => !!s.ja);
      assert.ok(b.witaj && b.witaj.token && b.witaj.id);
    }
    assert.equal(tv.stan.ja, undefined, 'TV nie dostaje `ja`');

    // śmieci i niedozwolone akcje nie wywracają serwera
    const smiec = await klient(srv);
    smiec.wyslij('to nie jest json');
    smiec.wyslij('{"t":');
    smiec.wyslij({ t: 'start' });          // nie dołączył
    smiec.wyslij({ t: 'odpowiedz', nr: 1 });
    smiec.wyslij([1, 2, 3]);
    smiec.wyslij('null');
    smiec.wyslij({ t: 'dolacz', imie: '' });
    boty[1].wyslij({ t: 'start' });         // nie-VIP
    boty[1].wyslij({ t: 'kategoria', nr: 0 }); // zła faza
    boty[2].wyslij({ t: 'odpowiedz', nr: 99 });
    boty[2].wyslij({ t: 'dalej' });          // sterowanie hosta z telefonu
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(tv.stan.faza, 'lobby');
    assert.ok(smiec.bledy.length >= 3, 'serwer odsyła {t:"blad"}');
    smiec.ws.close();

    // Boty grają: odpowiadają na każde pytanie, wybierają kategorię, obstawiają.
    for (const b of boty) {
      b.sluchacze.push((m) => {
        if (m.t !== 'stan') return;
        const s = m.stan;
        if (s.faza === 'kategoria' && s.ja && s.ja.wybieram) b.wyslij({ t: 'kategoria', nr: 0 });
        if (s.faza === 'odpowiedz' && s.ja && s.ja.odpowiedz == null && !b.odp) {
          b.odp = true;
          b.wyslij(s.pytanie.typ === 'liczba' ? { t: 'odpowiedz', liczba: 1000 } : { t: 'odpowiedz', nr: s.ja.ukryte.includes(0) ? 1 : 0 });
        }
        if (s.faza !== 'odpowiedz') b.odp = false;
        if (s.faza === 'zaklad' && s.ja && s.ja.zaklad == null) b.wyslij({ t: 'zaklad', kwota: 200 });
        if (s.faza === 'odpowiedz' && s.pytanie && !s.pytanie.final && s.ja && s.ja.odpowiedz == null) {
          const g = s.gracze.find((x) => x.id === s.ja.id);
          if (g.jokery.polowa && s.pytanie.odpowiedzi && s.pytanie.odpowiedzi.length >= 4) b.wyslij({ t: 'joker', rodzaj: 'polowa' });
        }
      });
    }
    // VIP startuje z telefonu
    const vip = boty.find((b) => b.witaj.id === tv.stan.vip);
    assert.ok(vip, 'VIP to jeden z botów');
    const fazy = [];
    tv.sluchacze.push((m) => {
      if (m.t !== 'stan') return;
      if (fazy[fazy.length - 1] !== m.stan.faza) fazy.push(m.stan.faza);
      if (m.stan.faza !== 'odkrycie') {
        assert.equal(m.stan.odkrycie, null);
        assert.ok(!JSON.stringify(m.stan).includes('"poprawna"'), 'wyciek poprawnej');
      }
    });
    vip.wyslij({ t: 'start' });

    // W połowie gry jeden bot się rozłącza i wraca z tokenem.
    await tv.czekaj((s) => s.runda && s.runda.nr === 2 && s.faza === 'pytanie', 60000);
    const stary = boty[2];
    const token = stary.witaj.token;
    const id = stary.witaj.id;
    stary.ws.close();
    await tv.czekaj((s) => s.gracze.find((g) => g.id === id).online === false);
    const nowy = await klient(srv);
    nowy.wyslij({ t: 'dolacz', token });
    await nowy.czekaj((s) => s.ja && s.ja.id === id);
    assert.equal(nowy.witaj.id, id);
    await tv.czekaj((s) => s.gracze.find((g) => g.id === id).online === true);
    assert.equal(tv.stan.gracze.length, 3);

    const koniec = await tv.czekaj((s) => s.faza === 'koniec', 90000);
    assert.equal(koniec.gracze.length, 3);
    assert.ok(fazy.includes('zaklad') && fazy.includes('ranking') && fazy.includes('odkrycie'));
    assert.ok(koniec.gracze.some((g) => g.punkty !== 0), 'ktoś zdobył punkty');

    // nowa gra z TV
    tv.wyslij({ t: 'nowa_gra' });
    const lobby = await tv.czekaj((s) => s.faza === 'lobby');
    assert.ok(lobby.gracze.every((g) => g.punkty === 0));

    for (const k of [tv, ...boty.slice(0, 2), nowy]) k.ws.close();
  } finally {
    await srv.close();
  }
});

test('serwer: błędny zestaw → czytelny błąd', async () => {
  await assert.rejects(uruchom({ port: 0, plik: '/nie/ma/takiego.json', cicho: true }), /Nie mogę odczytać pliku/);
});


test('serwer: gniazdo po „dolacz” nie zostaje TV; błąd listen czyści interwały', { timeout: 30000 }, async () => {
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true });
  try {
    const tel = await klient(srv);
    tel.wyslij({ t: 'dolacz', imie: 'Hakier' });
    await tel.czekaj((s) => s.gracze.length === 1);
    tel.wyslij({ t: 'tv', klucz: srv.klucz }); // nawet z kluczem
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(tel.bledy.some((b) => /nie może być ekranem/.test(b)), tel.bledy.join('|'));
    tel.wyslij({ t: 'nowa_gra' });
    tel.wyslij({ t: 'dalej' });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(srv.gra.faza, 'lobby', 'dalej z telefonu (nie-VIP-a w roli TV) nie startuje gry jako host');
    tel.ws.close();
    // drugi serwer na zajętym porcie: odrzucenie i brak wiszących interwałów
    await assert.rejects(uruchom({ port: srv.port, plik: PRZYKLAD, cicho: true, host: '127.0.0.1', pokoj: true }), /EADDRINUSE/);
  } finally {
    await srv.close();
  }
});
