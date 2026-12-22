// Lektor: skrypt nagrań (wymowa liczb, braki, --check), serwer (pliki tylko dla TV, manifest niedostępny przez HTTP)
// i public/lektor.js w prawdziwej przeglądarce (puppeteer-core).
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { WebSocket } = require('ws');
const { uruchom } = require('../server');
const lektor = require('../scripts/lektor');
const { przyklad } = require('./pomoc');

const KORZEN = path.join(__dirname, '..');
const PRZYKLAD = path.join(KORZEN, 'pytania', 'przyklad.json');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('wymowa WILGI: liczby zostają jej, poprawiamy zakresy, p.n.e. w środku zdania i jednostki po mln', () => {
  const { clean } = lektor;
  assert.strictEqual(clean('Mur padł w 1989 roku, 9 listopada; 42,195 km i 55%.'), 'Mur padł w 1989 roku, 9 listopada; 42,195 km i 55%.');
  assert.strictEqual(clean('po 38–45 minutach'), 'po 38 do 45 minutach');
  assert.strictEqual(clean('waluta w latach 1919–1924?'), 'waluta w latach od 1919 do 1924?');
  assert.strictEqual(clean('z lat 1919–1921'), 'z lat od 1919 do 1921');
  assert.strictEqual(clean('W którym roku p.n.e. Qin Shi Huang zjednoczył Chiny?'), 'W którym roku przed naszą erą Qin Shi Huang zjednoczył Chiny?');
  assert.strictEqual(clean('w 218 roku p.n.e.?'), 'w 218 roku p.n.e.?');
  assert.strictEqual(clean('Poprawna odpowiedź: 150 mln km.'), 'Poprawna odpowiedź: 150 mln kilometrów.');
  assert.strictEqual(clean('Poprawna odpowiedź: 384 tys. km.'), 'Poprawna odpowiedź: 384 tys. kilometrów.');
  assert.strictEqual(clean('„Park Jurajski” — film…'), 'Park Jurajski, film.');
});

test('wymowa Pipera (rezerwa na żywo): lata, daty, jednostki, zakresy', () => {
  const { cleanPiper: clean, porzadkowy } = lektor;
  assert.strictEqual(porzadkowy(1922, 'miejsc'), 'tysiąc dziewięćset dwudziestym drugim');
  assert.strictEqual(porzadkowy(1896, 'dop'), 'tysiąc osiemset dziewięćdziesiątego szóstego');
  assert.strictEqual(porzadkowy(2000, 'miejsc'), 'dwutysięcznym');
  assert.strictEqual(porzadkowy(1410), 'tysiąc czterysta dziesiąty');
  assert.strictEqual(clean('Poprawna odpowiedź: rok 1410.'), 'Poprawna odpowiedź: rok tysiąc czterysta dziesiąty.');
  assert.strictEqual(clean('Mur padł 9 listopada.'), 'Mur padł dziewiątego listopada.');
  assert.strictEqual(clean('przyjęto w 1921.'), 'przyjęto w tysiąc dziewięćset dwudziestym pierwszym.');
  assert.strictEqual(clean('ma 5500 °C, a 2 m i 42,195 km'), 'ma 5500 stopni Celsjusza, a 2 metry i 42 przecinek 195 kilometra');
  assert.strictEqual(clean('po 38–45 minutach'), 'po 38 do 45 minutach');
  assert.strictEqual(clean('„Park Jurajski” — film…'), 'Park Jurajski, film.');
  assert.strictEqual(clean('Billboard 200 ponad 900 tygodni'), 'Billboard 200 ponad 900 tygodni');
});

test('nazwa pliku zależy od tajnej soli', () => {
  assert.notStrictEqual(lektor.plikDla('Poprawna odpowiedź: 7.', 'a'), lektor.plikDla('Poprawna odpowiedź: 7.', 'b'));
  assert.match(lektor.plikDla('x', 'a'), /^[0-9a-f]{16}\.mp3$/);
});

test('nagrania zestawu przykładowego: komplet w manifeście (poza public/) i na dysku', () => {
  assert.ok(fs.existsSync(lektor.MANIFEST), 'brak lektor/manifest.json — uruchom npm run lektor');
  assert.ok(!lektor.MANIFEST.startsWith(path.join(KORZEN, 'public')), 'manifest nie może leżeć w public/');
  const m = JSON.parse(fs.readFileSync(lektor.MANIFEST, 'utf8'));
  assert.strictEqual(m.v, 1);
  assert.strictEqual(m.voice, lektor.VOICE);
  assert.match(m.sol, /^[0-9a-f]{32}$/);
  assert.deepStrictEqual(lektor.brakiLektora(przyklad()), []);
  const r = spawnSync(process.execPath, [path.join(KORZEN, 'scripts', 'lektor.js'), '--check', PRZYKLAD], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  // zestaw z nowym pytaniem → brak nagrania
  const z = przyklad();
  const inny = { ...z, pytania: [...z.pytania, { ...z.pytania[0], pytanie: 'Pytanie, którego nikt nie nagrał?' }] };
  assert.deepStrictEqual(lektor.brakiLektora(inny), ['Pytanie, którego nikt nie nagrał?']);
});

// Pierwsza wiadomość `stan` po wysłaniu `wiad` (albo zaraz po połączeniu).
function stanPo(srv, wiad) {
  return new Promise((ok, zle) => {
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?pokoj=${srv.kod}`);
    let n = 0;
    const t = setTimeout(() => { ws.close(); zle(new Error('brak stanu')); }, 5000);
    ws.on('open', () => wiad && ws.send(JSON.stringify(wiad)));
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t !== 'stan') return;
      if (wiad && n++ === 0) return; // pierwsza migawka przychodzi przed obsługą wiadomości
      clearTimeout(t); ws.close(); ok(m.stan);
    });
    ws.on('error', zle);
  });
}

test('serwer: pliki lektora tylko w migawce TV, manifest niedostępny przez HTTP', async () => {
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true });
  try {
    const mapa = lektor.mapaPlikow();
    const tv = await stanPo(srv, { t: 'tv', klucz: srv.klucz });
    assert.ok(tv.lektor.kwestie.length > 0, 'lobby powinno mieć kwestię powitania');
    assert.deepStrictEqual(tv.lektor.pliki, tv.lektor.kwestie.map((k) => mapa[k]));
    const plik = tv.lektor.pliki[0];
    const mp3 = await fetch(`http://127.0.0.1:${srv.port}/lektor/${plik}`);
    assert.strictEqual(mp3.status, 200);
    assert.strictEqual(mp3.headers.get('content-type'), 'audio/mpeg');
    const telefon = await stanPo(srv, { t: 'dolacz', imie: 'Ala', awatar: 0 });
    assert.ok(!telefon.lektor || !('pliki' in telefon.lektor), 'telefon nie dostaje plików lektora');
    const anonim = await stanPo(srv, null);
    assert.ok(!anonim.lektor || !('pliki' in anonim.lektor), 'gniazdo przed tv/dolacz nie dostaje plików');
    for (const p of ['/lektor/manifest.json', '/lektor/', '/lektor', '/../lektor/manifest.json', '/%2e%2e/lektor/manifest.json']) {
      const r = await fetch(`http://127.0.0.1:${srv.port}${p}`);
      assert.notStrictEqual(r.status, 200, p);
    }
  } finally {
    await srv.close();
  }
});

test('public/lektor.js w przeglądarce: gra pliki[i], dla null woła speechSynthesis', { skip: !fs.existsSync(CHROME) && 'brak Google Chrome', timeout: 60000 }, async () => {
  const puppeteer = require('puppeteer-core');
  const mapa = lektor.mapaPlikow();
  const [znany, plik] = Object.entries(mapa).find(([t]) => /^Czas minął/.test(t));
  const nieznany = 'Tej kwestii nie ma w nagraniach.';
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true });
  const przegladarka = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--no-first-run'],
  });
  try {
    const strona = await przegladarka.newPage();
    const bledy = [];
    strona.on('pageerror', (e) => bledy.push(e.message));
    // szpiedzy (przed załadowaniem strony): zagrane pliki (z faktycznym końcem odtwarzania) i synteza przeglądarki —
    // prawdziwa speechSynthesis nigdy nie rusza, a audio jest wyciszone (--mute-audio): test nie gra przez głośniki
    await strona.evaluateOnNewDocument(() => {
      window.__log = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        const el = this;
        if (!el.src.startsWith('data:')) {
          window.__log.push('play ' + new URL(el.src).pathname);
          el.addEventListener('ended', () => window.__log.push('ended ' + new URL(el.src).pathname), { once: true });
        }
        return play.call(this);
      };
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          speak(u) { window.__log.push('speak ' + u.text + ' ' + u.lang + ' ' + (u.voice && u.voice.name)); setTimeout(() => u.onend && u.onend(), 20); },
          cancel() { window.__log.push('cancel'); },
          getVoices() { return [{ lang: 'en-US', name: 'en' }, { lang: 'pl-PL', name: 'pl' }]; },
          addEventListener() {},
        },
      });
    });
    await strona.goto(`http://127.0.0.1:${srv.port}/info.json`); // dowolna strona z tego samego źródła
    await strona.addScriptTag({ url: `http://127.0.0.1:${srv.port}/lektor.js` });
    const zLimitem = (p) => `Promise.race([${p}, new Promise((_, z) => setTimeout(() => z(new Error('timeout: ' + JSON.stringify(window.__log))), 15000))])`;
    const wynik = await strona.evaluate(async (znany, nieznany, plik, zl) => {
      const mowi = [];
      Lektor.onMowi((t) => mowi.push(t));
      await Lektor.init();
      const t0 = performance.now();
      window.__p = Lektor.powiedz([znany, nieznany], [plik, null]);
      await eval(zl);
      return { mowi, ms: performance.now() - t0, log: window.__log.filter((x) => x !== 'cancel') };
    }, znany, nieznany, plik, zLimitem('window.__p'));
    assert.deepStrictEqual(bledy, []);
    assert.deepStrictEqual(wynik.log, [`play /lektor/${plik}`, `ended /lektor/${plik}`, `speak ${nieznany} pl-PL pl`]);
    assert.deepStrictEqual(wynik.mowi, [true, false]);
    assert.ok(wynik.ms > 300, 'nagranie powinno faktycznie zagrać (trwa > 0,3 s)');

    // nowe powiedz przerywa poprzednie; wycisz(true) ucisza i blokuje kolejne kwestie
    const przerwa = await strona.evaluate(async (znany, nieznany, plik, zl) => {
      window.__log = [];
      const p1 = Lektor.powiedz([znany, nieznany], [plik, null]);
      await new Promise((r) => setTimeout(r, 100));
      const p2 = Lektor.powiedz([nieznany]);
      window.__p = Promise.all([p1, p2]);
      await eval(zl);
      const poPrzerwaniu = window.__log.filter((x) => x !== 'cancel');
      window.__log = [];
      Lektor.wycisz(true);
      await Lektor.powiedz([nieznany]);
      const wyciszony = window.__log.filter((x) => x !== 'cancel');
      Lektor.wycisz(false);
      return { poPrzerwaniu, wyciszony, mowi: Lektor.mowi };
    }, znany, nieznany, plik, zLimitem('window.__p'));
    assert.deepStrictEqual(przerwa.poPrzerwaniu, [`play /lektor/${plik}`, `speak ${nieznany} pl-PL pl`]);
    assert.deepStrictEqual(przerwa.wyciszony, []);
    assert.strictEqual(przerwa.mowi, false);
  } finally {
    await przegladarka.close();
    await srv.close();
  }
});
