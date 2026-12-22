'use strict';

// (011) Zachowanie stron przy pokojach w prawdziwej przeglądarce: wolny POST /pokoj, narastająca przerwa po odmowie,
// wygasły kod, formularz leżący odłogiem, limity na ekranie. Uruchamia je `npm run e2e`. PORT nieużywany (port losowy).
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');
const { uruchom } = require('../server');
const { PRZYKLAD } = require('./pomoc');

const KATALOG = process.argv[2] || path.join(os.tmpdir(), 'bystrzak-e2e-pokoje');
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
async function az(warunek, opis, ms = 8000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await warunek()) return; await czekaj(20); }
  throw new Error('Nie doczekałem się: ' + opis);
}
const start = (o) => uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', ...o });

(async () => {
  fs.mkdirSync(KATALOG, { recursive: true });
  const br = await puppeteer.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--mute-audio'],
  });
  const zamknij = [];
  async function strona(szer = 1280, wys = 720) {
    const ctx = await br.createBrowserContext();
    const s = await ctx.newPage();
    await s.setViewport({ width: szer, height: wys, hasTouch: szer < 600, isMobile: szer < 600 });
    await s.evaluateOnNewDocument(() => {
      speechSynthesis.speak = () => {};
      // dziennik połączeń: kiedy otwierane, jak zamykane
      window.__ws = [];
      const W = window.WebSocket;
      window.WebSocket = class extends W {
        constructor(u) { super(u); const w = { t: performance.now(), kod: null }; window.__ws.push(w); this.addEventListener('close', (e) => { w.kod = e.code; }); }
      };
    });
    return s;
  }
  const serwer = async (o) => { const srv = await start(o); zamknij.push(srv); return srv; };
  const adres = (srv, s) => `http://127.0.0.1:${srv.port}${s}`;
  const ws = (s) => s.evaluate(() => window.__ws);
  const ok = (t) => console.log('  ✓ ' + t);

  try {
    { // 1. Wolny POST + klikanie i Spacja: jeden pokój, jedno gniazdo
      const srv = await serwer();
      const s = await strona();
      await s.setRequestInterception(true);
      let posty = 0;
      s.on('request', (r) => { if (r.method() === 'POST') { posty++; setTimeout(() => r.continue(), 1200); } else r.continue(); });
      await s.goto(adres(srv, '/tv'));
      for (let i = 0; i < 3; i++) { await s.click('#wlacz'); await s.keyboard.press('Space'); await czekaj(60); }
      assert.equal(await s.$eval('#wlacz', (b) => b.textContent), 'Tworzę grę…');
      await az(() => s.evaluate(() => !!window.BystrzakTV.stan), 'gra na TV');
      await czekaj(1500);
      assert.deepEqual([posty, srv.pokoje.size, (await ws(s)).length], [1, 1, 1]);
      assert.equal(await s.$eval('#wlacz', (b) => b.textContent), 'Włącz ekran');
      await s.click('#wlacz');
      await az(() => s.evaluate(() => window.BystrzakTV.odblokowany), 'odblokowany');
      ok('wolne tworzenie gry + klikanie: jeden pokój, jedno połączenie');
    }
    { // 2. Za dużo otwartych gier: komunikat na ekranie, po zwolnieniu miejsca „Spróbuj ponownie” działa
      const srv = await serwer({ limity: { OTWARTE_NA_IP: 10, NOWE_NA_IP: { ile: 100, okres: 1000 } } });
      for (let i = 0; i < 10; i++) await fetch(adres(srv, '/pokoj'), { method: 'POST', headers: { 'X-Bystrzak': '1' } });
      const s = await strona(1920, 1080);
      await s.goto(adres(srv, '/tv'));
      await s.waitForSelector('#start-mini.blad');
      assert.match(await s.$eval('#start-mini', (e) => e.textContent), /Macie już 10 otwartych gier/);
      await czekaj(600);
      await s.screenshot({ path: path.join(KATALOG, '01-za-duzo-gier.png') });
      srv.pokoje.delete([...srv.pokoje.keys()][0]);
      await s.click('#wlacz');
      await az(() => s.evaluate(() => !!window.BystrzakTV.stan), 'gra po ponowieniu');
      ok('limit otwartych gier: komunikat i „Spróbuj ponownie”');
    }
    { // 3. Odmowa (4013): przerwy rosną, choć gniazdo za każdym razem się otwiera; po zwolnieniu miejsca wraca
      const srv = await serwer({ pokoj: true, limity: { MAX_GNIAZD: 0, POCZEKALNIA: { ile: 20, ms: 20 } } });
      const s = await strona(390, 844);
      const t = await strona();
      await Promise.all([s.goto(adres(srv, '/p/' + srv.kod)), t.goto(adres(srv, '/tv/' + srv.kod))]);
      await czekaj(8000);
      await Promise.all([s.screenshot({ path: path.join(KATALOG, '02-komplet-telefon.png') }), t.screenshot({ path: path.join(KATALOG, '03-komplet-tv.png') })]);
      for (const [kto, x] of [['telefon', s], ['tv', t]]) {
        const l = await ws(x);
        const d = l.slice(1).map((w, i) => Math.round(w.t - l[i].t));
        assert.ok(l.slice(0, -1).every((w) => w.kod === 4013), kto + JSON.stringify(l));
        assert.ok(d.length >= 3 && d.length <= 5, `${kto}: prób ${d}`);
        for (let i = 1; i < d.length; i++) assert.ok(d[i] > d[i - 1] * 1.5, `${kto}: przerwy ${d}`);
        console.log(`    ${kto}: przerwy ${d.join(', ')} ms`);
      }
      assert.match(await t.$eval('#polaczenie', (e) => e.textContent), /komplet/);
      srv.pokoj.o.limity.MAX_GNIAZD = 60;
      await az(() => t.evaluate(() => !!window.BystrzakTV.stan), 'TV po zwolnieniu', 20000);
      ok('po odmowie przerwy rosną, potem połączenie wraca');
    }
    { // 4. Wygasła gra: telefon i TV przestają łączyć, powrót do karty też niczego nie wznawia
      const srv = await serwer({ pokoj: true });
      const s = await strona(390, 844);
      const t = await strona();
      await Promise.all([s.goto(adres(srv, '/p/' + srv.kod)), t.goto(adres(srv, '/tv/' + srv.kod))]);
      await s.waitForSelector('#ekran input');
      await az(() => t.evaluate(() => !!window.BystrzakTV.stan), 'TV');
      srv.pokoje.delete(srv.kod);
      srv.pokoj.zamknij();
      await Promise.all([s.waitForSelector('#brak-gry'), t.waitForSelector('#brak-gry')]);
      for (let i = 0; i < 5; i++) { await s.evaluate(() => { for (const z of ['focus', 'online', 'pageshow']) window.dispatchEvent(new Event(z)); }); await czekaj(400); }
      assert.deepEqual([(await ws(s)).length, (await ws(t)).length], [1, 1]);
      ok('po 4004 nikt nie ponawia');
    }
    { // 5. Formularz leży odłogiem: serwer zamyka gniazdo, strona milczy, „Graj!” łączy i dołącza
      const srv = await serwer({ pokoj: true, limity: { BEZ_ROLI_MS: 500 } });
      const s = await strona(390, 844);
      await s.goto(adres(srv, '/p/' + srv.kod));
      await s.waitForSelector('#ekran input');
      await az(async () => (await ws(s))[0].kod === 4008, 'zamknięte 4008');
      await czekaj(2000);
      assert.equal((await ws(s)).length, 1, 'nie łączy się w kółko');
      assert.equal(await s.$eval('#lacze', (e) => e.hidden), true, 'bez „Łączę…”');
      await s.screenshot({ path: path.join(KATALOG, '04-formularz-uspiony.png') });
      await s.type('#ekran input', 'Ola');
      await s.click('#ekran button[type=submit]');
      await az(() => srv.gra.gracze.length === 1 && srv.gra.gracze[0].online, 'dołączyła');
      await czekaj(900);
      assert.deepEqual([srv.gra.gracze.map((g) => g.imie), (await ws(s)).length, (await ws(s))[1].kod], [['Ola'], 2, null]);
      ok('uśpiony formularz dołącza po „Graj!”');
    }
    console.log(`E2E POKOJE OK (zrzuty: ${KATALOG})`);
  } finally {
    await br.close();
    for (const srv of zamknij) await srv.close();
  }
  process.exit(0);
})().catch((e) => { console.error('E2E POKOJE BŁĄD:', e); process.exit(1); });
