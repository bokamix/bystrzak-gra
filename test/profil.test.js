'use strict';

// (017) Zmiana nicku i awatara w lobby: `{t:'profil', imie?, awatar?}`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { wczytaj, plikiZKatalogu, raport, listaPokoi } = require('../scripts/logi');
const K = require('../shared/konfig');
const { uruchom } = require('../server');
const { nowaGra, PRZYKLAD } = require('./pomoc');

const gracz = (gra, id) => gra.gracze.find((g) => g.id === id);

test('profil: zmiana imienia i awatara w lobby; token, kolor i punkty bez zmian; zdarzenie do logu', () => {
  const zd = [];
  const { gra } = nowaGra({ naZdarzenie: (typ, d) => zd.push([typ, d]) });
  const a = gra.dolacz({ imie: 'Ala', awatar: K.AWATARY[5] });
  const przed = Object.assign({}, gracz(gra, a.id));
  const w = gra.akcja(a.id, { t: 'profil', imie: '  Myszka   Ala ', awatar: '🐭' });
  assert.deepEqual(w, { zmiana: true, blad: null });
  const g = gracz(gra, a.id);
  assert.equal(g.imie, 'Myszka Ala');
  assert.equal(g.awatar, '🐭');
  assert.equal(g.token, przed.token);
  assert.equal(g.kolor, przed.kolor);
  assert.equal(g.punkty, 0);
  assert.equal(gra.vip, a.id);
  const m = gra.migawka(a.id).gracze[0];
  assert.equal(m.imie, 'Myszka Ala');
  assert.equal(m.awatar, '🐭');
  const p = zd.find(([t]) => t === 'profil');
  assert.ok(p, 'zdarzenie profil');
  assert.deepEqual(p[1], { id: a.id, przed: { imie: 'Ala', awatar: K.AWATARY[5] }, imie: 'Myszka Ala', awatar: '🐭' });
  // tylko awatar / tylko imię
  assert.equal(gra.akcja(a.id, { t: 'profil', awatar: '🎅' }).zmiana, true);
  assert.equal(g.imie, 'Myszka Ala');
  assert.equal(g.awatar, '🎅');
  assert.equal(gra.akcja(a.id, { t: 'profil', imie: 'Ala' }).zmiana, true);
  assert.equal(g.imie, 'Ala');
  assert.equal(g.awatar, '🎅');
});

test('profil: walidacja — puste, za długie (przycięte jak w dolacz), zajęte, nieznany awatar; błąd niczego nie zmienia', () => {
  const { gra } = nowaGra();
  const a = gra.dolacz({ imie: 'Ala', awatar: K.AWATARY[0] });
  gra.dolacz({ imie: 'Bartek', awatar: K.AWATARY[1] });
  const g = gracz(gra, a.id);
  const blad = (msg) => gra.akcja(a.id, Object.assign({ t: 'profil' }, msg)).blad;
  assert.match(blad({ imie: '   ' }), /imię/);
  assert.match(blad({ imie: 42 }), /imię/);
  assert.match(blad({ imie: 'bartek' }), /zajęte/, 'wielkość liter bez znaczenia');
  assert.match(blad({ imie: 'BARTEK', awatar: '🐭' }), /zajęte/);
  assert.equal(g.awatar, K.AWATARY[0], 'odrzucona całość — awatar też bez zmian');
  assert.match(blad({ awatar: 'X' }), /awatar/i);
  assert.match(blad({ imie: 'Nowa', awatar: '🍕' }), /awatar/i);
  assert.equal(g.imie, 'Ala', 'imię bez zmian przy złym awatarze');
  assert.ok(blad({}), 'pusta wiadomość');
  // własne imię (inna wielkość liter) wolno
  assert.equal(gra.akcja(a.id, { t: 'profil', imie: 'ALA' }).zmiana, true);
  assert.equal(g.imie, 'ALA');
  // za długie: przycięte do MAX_IMIE, jak przy dołączaniu
  assert.equal(gra.akcja(a.id, { t: 'profil', imie: 'Bardzo długie imię gracza' }).zmiana, true);
  assert.equal(Array.from(g.imie).length, K.MAX_IMIE);
  assert.equal(gra.akcja('nieznany', { t: 'profil', imie: 'X' }).zmiana, false);
  assert.equal(gra.akcja('tv', { t: 'profil', imie: 'X' }).zmiana, false);
});

test('profil: poza lobby odrzucony; po nowa_gra (powrót do lobby) znów działa', () => {
  const { gra } = nowaGra();
  const a = gra.dolacz({ imie: 'Ala', awatar: K.AWATARY[0] });
  gra.akcja('tv', { t: 'start' });
  assert.notEqual(gra.faza, 'lobby');
  const w = gra.akcja(a.id, { t: 'profil', imie: 'Ola', awatar: '🐭' });
  assert.equal(w.zmiana, false);
  assert.match(w.blad, /przed startem/);
  assert.equal(gracz(gra, a.id).imie, 'Ala');
  assert.equal(gracz(gra, a.id).awatar, K.AWATARY[0]);
  gra.faza = 'koniec'; // skrót: nowa_gra działa tylko z `koniec`
  assert.equal(gra.akcja('tv', { t: 'nowa_gra' }).zmiana, true);
  assert.equal(gra.faza, 'lobby');
  assert.equal(gra.akcja(a.id, { t: 'profil', imie: 'Ola' }).zmiana, true);
  assert.equal(gracz(gra, a.id).imie, 'Ola');
});

test('profil: powrót z tokenem zachowuje zmiany (bez imienia, i z imieniem zapisanym po zmianie)', () => {
  const { gra } = nowaGra();
  const a = gra.dolacz({ imie: 'Ala', awatar: K.AWATARY[0] });
  gra.akcja(a.id, { t: 'profil', imie: 'Mysz', awatar: '🐭' });
  gra.rozlacz(a.id);
  assert.equal(gra.dolacz({ token: a.token }).id, a.id);
  assert.equal(gracz(gra, a.id).imie, 'Mysz');
  assert.equal(gracz(gra, a.id).awatar, '🐭');
  // telefon po zmianie zapisuje nowe imię i awatar w localStorage i wysyła je przy powrocie
  gra.rozlacz(a.id);
  assert.equal(gra.dolacz({ token: a.token, imie: 'Mysz', awatar: '🐭' }).id, a.id);
  assert.equal(gracz(gra, a.id).imie, 'Mysz');
  assert.equal(gracz(gra, a.id).awatar, '🐭');
  assert.equal(gra.gracze.length, 1);
});

function klient(port, kod) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?pokoj=${kod}`);
    const k = { ws, wiad: [] };
    ws.on('message', (d) => k.wiad.push(JSON.parse(String(d))));
    k.wyslij = (o) => ws.send(JSON.stringify(o));
    k.czekaj = (f, ms = 5000) => new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const m = k.wiad.find(f);
        if (m) { clearInterval(iv); res(m); } else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error('czas')); }
      }, 10);
    });
    ws.once('open', () => resolve(k));
    ws.once('error', reject);
  });
}

test('serwer: profil w lobby trafia do TV, zajęte imię → blad, reconnect z tokenem zachowuje zmianę; log i raport z nowym imieniem', { timeout: 30000 }, async () => {
  const kat = fs.mkdtempSync(path.join(os.tmpdir(), 'bystrzak-profil-'));
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true, logi: { katalog: kat } });
  const kod = srv.kod;
  try {
    const tv = await klient(srv.port, srv.kod);
    tv.wyslij({ t: 'tv', klucz: srv.klucz });
    const tel = await klient(srv.port, srv.kod);
    tel.wyslij({ t: 'dolacz', imie: 'Ola', awatar: K.AWATARY[0] });
    const { id, token } = await tel.czekaj((m) => m.t === 'witaj');
    const tel2 = await klient(srv.port, srv.kod);
    tel2.wyslij({ t: 'dolacz', imie: 'Kuba', awatar: K.AWATARY[1] });
    await tel2.czekaj((m) => m.t === 'witaj');

    tel.wyslij({ t: 'profil', imie: 'Mysz', awatar: '🐭' });
    const naTv = (m) => m.t === 'stan' && m.stan.gracze.some((g) => g.id === id && g.imie === 'Mysz' && g.awatar === '🐭');
    await tv.czekaj(naTv);
    await tel2.czekaj(naTv);

    tel.wyslij({ t: 'profil', imie: 'kuba' });
    const b = await tel.czekaj((m) => m.t === 'blad');
    assert.match(b.tekst, /zajęte/);

    tel.ws.close();
    const znow = await klient(srv.port, srv.kod);
    znow.wyslij({ t: 'dolacz', token });
    const w = await znow.czekaj((m) => m.t === 'witaj');
    assert.equal(w.id, id);
    const s = await znow.czekaj((m) => m.t === 'stan' && m.stan.ja && m.stan.ja.id === id);
    const g = s.stan.gracze.find((x) => x.id === id);
    assert.equal(g.imie, 'Mysz');
    assert.equal(g.awatar, '🐭');

    tv.wyslij({ t: 'start' });
    await znow.czekaj((m) => m.t === 'stan' && m.stan.faza !== 'lobby');
    znow.wiad.length = 0;
    znow.wyslij({ t: 'profil', imie: 'Ktoś' });
    const b2 = await znow.czekaj((m) => m.t === 'blad');
    assert.match(b2.tekst, /przed startem/);
    for (const k of [tv, znow, tel2]) k.ws.close();
  } finally {
    await srv.close();
  }
  const zd = wczytaj(plikiZKatalogu(kat));
  const p = zd.filter((z) => z.typ === 'profil' && z.pokoj === kod);
  assert.equal(p.length, 1, 'jedna przyjęta zmiana w logu');
  assert.equal(p[0].imie, 'Mysz');
  assert.equal(p[0].przed.imie, 'Ola');
  const r = raport(zd, kod);
  assert.match(r, /✏️ Ola .* → Mysz 🐭/);
  assert.match(listaPokoi(zd), /Mysz/);
  fs.rmSync(kat, { recursive: true, force: true });
});
