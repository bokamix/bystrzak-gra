'use strict';
// Zrzuty ekranu TV 1920×1080 (+ jeden 4K) każdej fazy i sprawdzenia z zadania 002:
// układ (nic poza ekranem / ucięte), treść pytania ≥ 4vw, zegar zgodny z serwerem przy przesuniętym zegarze
// przeglądarki, Spacja = dalej, M = wycisz, brak błędów konsoli przez całą grę (SZYBKO), powrót po restarcie serwera.
//
// Użycie: node scripts/zrzuty-tv.js [katalog_na_zrzuty]   (PORT domyślnie 3302, CHROME = ścieżka do Chrome)
// Wymaga Google Chrome i puppeteer-core (devDependencies). Nie jest częścią `npm test`.

const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const puppeteer = require('puppeteer-core');
const { uruchom } = require('../server');
const { wczytajPlik } = require('../shared/pytania');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bystrzak-zrzuty-tv'));
const PORT = Number(process.env.PORT || 3302);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const POKOJ = { kod: 'TEST', klucz: 'klucz-do-zrzutow' }; // stały: po restarcie serwera TV wraca do tego samego pokoju
const PRZESUNIECIE_ZEGARA = 40000; // ms — zegar przeglądarki celowo przesunięty względem serwera

const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const problemy = [];
const blad = (t) => { problemy.push(t); console.log('  ✗ ' + t); };
const ok = (t) => console.log('  ✓ ' + t);

// ───────── zestaw testowy ─────────
function dokladnie(t, n) {
  let s = t;
  while (s.length < n) s += ' i tak dalej';
  s = s.slice(0, n - 1).replace(/[\s,.;]+$/, '');
  while (s.length < n - 1) s += '.';
  return s + '?';
}
function zestaw() {
  const dlugie = (i) => ({
    kategoria: 'Długie pytania', typ: 'wybor', trudnosc: 1 + (i % 2),
    pytanie: dokladnie(`Który z wymienionych uczonych, pracujących na przełomie XIX i XX wieku w różnych miastach Europy, jako pierwszy poprawnie wyjaśnił zjawisko, które dziś nazywamy efektem fotoelektrycznym (wariant ${i}), dostając za to Nagrodę Nobla`, 200),
    odpowiedzi: ['Heinrich Hertz', 'Albert Einstein', 'Maria Skłodowska-Curie', 'Wilhelm Conrad Röntgen', 'Max Planck', 'Aleksander Stoletow'],
    poprawna: 1,
    ciekawostka: 'Einstein dostał Nobla za 1921 rok nie za teorię względności, lecz za wyjaśnienie efektu fotoelektrycznego. Komitet uznał względność za zbyt świeżą i sporną, a nagrodę wręczono mu rok później.',
  });
  const liczba = (i, q, p) => ({ kategoria: 'Liczby', typ: 'liczba', trudnosc: 1 + (i % 2), pytanie: q, poprawna: p, jednostka: 'rok',
    ciekawostka: i === 0 ? 'Bitwa trwała około 10 godzin i była jedną z największych w średniowiecznej Europie.' : undefined });
  return {
    tytul: 'Zestaw do zrzutów ekranu',
    pytania: [
      dlugie(1), dlugie(2), dlugie(3), dlugie(4),
      liczba(0, 'W którym roku odbyła się bitwa pod Grunwaldem?', 1410),
      liczba(1, 'W którym roku Kopernik wydał dzieło „O obrotach sfer niebieskich”?', 1543),
      liczba(2, 'W którym roku odbył się chrzest Polski?', 966),
      liczba(3, 'W którym roku uchwalono Konstytucję 3 maja?', 1791),
      { kategoria: 'Mieszanka', typ: 'prawda_falsz', trudnosc: 1, pytanie: 'Ośmiornica ma trzy serca.', poprawna: true, ciekawostka: 'Dwa serca pompują krew do skrzeli, trzecie do reszty ciała.' },
      { kategoria: 'Mieszanka', typ: 'wybor', trudnosc: 1, pytanie: 'Który kolor powstaje ze zmieszania żółtego i niebieskiego?', odpowiedzi: ['Zielony', 'Fioletowy', 'Pomarańczowy'], poprawna: 0 },
      { kategoria: 'Mieszanka', typ: 'wybor', trudnosc: 2, pytanie: 'Jaka jest stolica Australii?', odpowiedzi: ['Sydney', 'Canberra', 'Melbourne', 'Perth'], poprawna: 1, ciekawostka: 'Canberrę zbudowano jako kompromis między Sydney a Melbourne.' },
      { kategoria: 'Mieszanka', typ: 'wybor', trudnosc: 2, pytanie: 'Która planeta jest najbliżej Słońca?', odpowiedzi: ['Wenus', 'Merkury', 'Mars', 'Ziemia', 'Jowisz'], poprawna: 1 },
      { kategoria: 'Kosmos', typ: 'wybor', trudnosc: 3, pytanie: 'Jak nazywa się największy wulkan w Układzie Słonecznym, położony na Marsie?', odpowiedzi: ['Olympus Mons', 'Mauna Kea', 'Elysium Mons', 'Arsia Mons'], poprawna: 0, ciekawostka: 'Olympus Mons jest blisko trzy razy wyższy niż Mount Everest.' },
    ],
  };
}

// ───────── klienci WS ─────────
function klient(rola, imie, awatar) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?pokoj=${POKOJ.kod}`);
    const k = { ws, imie, id: null, stan: null, odebrano: 0, sl: [] };
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t === 'witaj') k.id = m.id;
      if (m.t === 'stan') { k.stan = m.stan; k.odebrano = Date.now(); for (const f of k.sl.slice()) f(m.stan); }
    });
    ws.on('error', () => {});
    k.wyslij = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
    k.czekaj = (war, ms = 30000) => new Promise((res, rej) => {
      if (k.stan && war(k.stan)) return res(k.stan);
      const t = setTimeout(() => { k.sl = k.sl.filter((x) => x !== f); rej(new Error('Przekroczony czas; faza: ' + (k.stan && k.stan.faza))); }, ms);
      const f = (s) => { if (war(s)) { clearTimeout(t); k.sl = k.sl.filter((x) => x !== f); res(s); } };
      k.sl.push(f);
    });
    ws.once('open', () => {
      k.wyslij(rola === 'tv' ? { t: 'tv', klucz: POKOJ.klucz } : { t: 'dolacz', imie, awatar });
      resolve(k);
    });
    ws.once('error', reject);
  });
}
const GRACZE = [['Ola', '🦊'], ['Maksymilian Wiel', '🐙'], ['Zuzia', '🦄'], ['Kuba', '🐸']];
const kluczFazy = (s) => [s.faza, s.runda && s.runda.nr, s.pytanieNr, s.pytanie && s.pytanie.tresc].join('|');
const opisPytania = (s) => {
  const q = s.pytanie;
  if (q.final) return 'final';
  if (q.typ === 'liczba') return 'liczba';
  if (q.prawdaFalsz) return 'prawda-falsz';
  return 'wybor' + q.odpowiedzi.length;
};

// ───────── przeglądarka ─────────
async function nowaStrona(browser, bledy, przesun) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  // Lektor (speechSynthesis) nie może grać przez głośniki podczas testów.
  await page.evaluateOnNewDocument(() => {
    if (window.speechSynthesis) { speechSynthesis.speak = () => {}; }
  });
  if (przesun) {
    await page.evaluateOnNewDocument((ms) => { const n = Date.now.bind(Date); Date.now = () => n() + ms; }, przesun);
  }
  page.on('console', (m) => { if (m.type() === 'error') bledy.push('console: ' + m.text()); });
  page.on('pageerror', (e) => bledy.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => {
    // Lektor przerywa nagranie przy nowej porcji kwestii (Spacja) — przerwane pobieranie mp3 to nie błąd.
    if (/\/lektor\/[^/]+\.mp3$/.test(r.url()) && /ERR_ABORTED/.test((r.failure() || {}).errorText || '')) return;
    bledy.push('requestfailed: ' + r.url() + ' ' + (r.failure() && r.failure().errorText));
  });
  page.on('response', (r) => { if (r.status() >= 400) bledy.push('HTTP ' + r.status() + ' ' + r.url()); });
  await page.evaluateOnNewDocument((kod, klucz) => { try { localStorage.setItem('bystrzak.pokoje', JSON.stringify({ [kod]: { t: Date.now(), klucz } })); } catch (e) { /* about:blank */ } }, POKOJ.kod, POKOJ.klucz);
  await page.goto(`http://127.0.0.1:${PORT}/tv/${POKOJ.kod}`, { waitUntil: 'load' });
  return page;
}

function sprawdzUklad() {
  const W = innerWidth; const H = innerHeight; const out = [];
  const sc = document.querySelector('#scena .sc:not(.wychodzi)');
  if (!sc) return ['brak sceny'];
  for (const e of sc.querySelectorAll('*')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) {
      out.push(`poza ekranem: ${e.className || e.tagName} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
    }
  }
  for (const e of sc.querySelectorAll('.tresc-box,.tresc,.kafel .tekst,.lobby-gracze,.karty,.nazwa,.reszta,.zaklad-gracze,.liczba-lista,.ciekawostka,.tabela')) {
    // tolerancja 6 px: wydłużenia liter (ą, ę, j) przy line-height < 1.2 dają kilka px „przepełnienia” bez ucięcia
    if (e.scrollHeight > e.clientHeight + 6) out.push(`ucięte: ${e.className} ${e.scrollHeight}>${e.clientHeight}`);
  }
  const t = sc.querySelector('.tresc');
  if (t && /faza-(pytanie|odpowiedz)/.test(sc.className)) {
    const f = parseFloat(getComputedStyle(t).fontSize);
    if (f < W * 0.04 - 0.5) out.push(`treść pytania ${f}px < 4vw`);
  }
  if (document.documentElement.scrollWidth > W || document.documentElement.scrollHeight > H) out.push('przewijanie strony');
  return out.slice(0, 8);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const plik = path.join(OUT, 'zestaw-zrzuty.json');
  fs.writeFileSync(plik, JSON.stringify(zestaw(), null, 2));
  const w = wczytajPlik(plik);
  if (!w.zestaw) throw new Error('Zestaw testowy niepoprawny:\n' + w.bledy.join('\n'));
  console.log('Zestaw:', plik, w.ostrzezenia.length ? '(ostrzeżenia: ' + w.ostrzezenia.join(' | ') + ')' : '');

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--mute-audio'] });
  let srv = null;
  const klienci = [];
  try {
    // ═════ Przebieg 1: normalne czasy, zrzuty, zegar, Spacja, M ═════
    console.log('\n[1] Zrzuty (normalne czasy), zegar przeglądarki przesunięty o +' + PRZESUNIECIE_ZEGARA / 1000 + ' s');
    srv = await uruchom({ port: PORT, plik, szybko: false, cicho: true, pokoj: POKOJ, host: '127.0.0.1', publicUrl: `http://192.168.1.42:${PORT}/` });
    const bledy1 = [];
    const page = await nowaStrona(browser, bledy1, PRZESUNIECIE_ZEGARA);
    let nr = 0;
    const zrobione = new Set();
    const zrzut = async (nazwa, wymus) => {
      if (zrobione.has(nazwa) && !wymus) return false;
      zrobione.add(nazwa);
      const f = path.join(OUT, `${String(++nr).padStart(2, '0')}-${nazwa}.png`);
      await page.screenshot({ path: f });
      const pr = await page.evaluate(sprawdzUklad);
      console.log('  zrzut ' + f);
      for (const p of pr) blad(nazwa + ': ' + p);
      return true;
    };
    await czekaj(800);
    await zrzut('start');
    await page.click('#wlacz');
    await czekaj(700);
    await zrzut('lobby-pusto');

    const obs = await klient('tv');
    klienci.push(obs);
    const boty = [];
    for (const [imie, aw] of GRACZE) {
      const b = await klient('gracz', imie, aw);
      klienci.push(b);
      boty.push(b);
      await czekaj(350);
    }
    await obs.czekaj((s) => s.gracze.length === GRACZE.length);
    await czekaj(1500);
    await zrzut('lobby');

    // M = wycisz
    await page.keyboard.press('KeyM');
    const m1 = await page.evaluate(() => ({ w: window.BystrzakTV.wyciszony, ind: !document.querySelector('#wycisz').classList.contains('ukryty') }));
    await page.keyboard.press('KeyM');
    const m2 = await page.evaluate(() => window.BystrzakTV.wyciszony);
    if (m1.w && m1.ind && !m2) ok('M wycisza i przywraca (wskaźnik widoczny)'); else blad('M: ' + JSON.stringify({ m1, m2 }));

    const CEL = { 1: 'Długie pytania', 2: 'Liczby', 3: 'Mieszanka' };
    const bot = (id) => boty.find((b) => b.id === id);
    let spacje = 0;
    const spacja = async (s) => {
      const k = kluczFazy(s);
      await page.keyboard.press('Space');
      try {
        await obs.czekaj((x) => kluczFazy(x) !== k, 4000);
        spacje++;
      } catch (e) { blad('Spacja nie zmieniła fazy ' + s.faza); }
    };
    let zegarSprawdzony = false;
    let ost = kluczFazy(obs.stan);
    await spacja(obs.stan); // Spacja w lobby = start
    for (let krok = 0; krok < 200; krok++) {
      const s = await obs.czekaj((x) => kluczFazy(x) !== ost, 40000);
      ost = kluczFazy(s);
      if (s.faza === 'koniec') { await czekaj(4200); await zrzut('koniec'); break; }
      if (s.faza === 'kategoria') {
        const r = s.runda.nr;
        await czekaj(1700);
        if (r === 1) await zrzut('kategoria');
        const wyb = bot(s.kategoria.wybierajacy);
        const i = Math.max(0, s.kategoria.opcje.indexOf(CEL[r]));
        if (wyb) wyb.wyslij({ t: 'kategoria', nr: i });
        await obs.czekaj((x) => x.faza !== 'kategoria' || (x.kategoria && x.kategoria.wybrana != null));
        await czekaj(1100);
        if (obs.stan.faza === 'kategoria') await zrzut('kategoria-r' + r + '-wybrana');
        continue; // faza kończy się sama po wyborze
      }
      if (s.faza === 'przeszkadzajki') { // (010) więcej zrzutów tej fazy i planszy ataków: scripts/zrzuty-przeszkadzajki.js
        if (!zrobione.has('przeszkadzajki')) { await czekaj(1200); await zrzut('przeszkadzajki'); }
        await spacja(s);
        continue;
      }
      if (s.faza === 'pytanie') {
        const n = 'pytanie-' + opisPytania(s);
        if (!zrobione.has(n)) { await czekaj(2300); await zrzut(n); }
        await spacja(s);
        continue;
      }
      if (s.faza === 'odpowiedz') {
        const q = s.pytanie;
        // gracze 0–2 odpowiadają, ostatni milczy (faza nie skończy się przed zrzutem)
        for (let i = 0; i < 3; i++) {
          if (q.typ === 'liczba') boty[i].wyslij({ t: 'odpowiedz', liczba: [1410, 1385, 1520][i] + (q.tresc.length % 7) });
          else boty[i].wyslij({ t: 'odpowiedz', nr: (i * 2 + q.tresc.length) % q.odpowiedzi.length });
          await czekaj(200);
        }
        const n = 'odpowiedz-' + opisPytania(s);
        if (!zrobione.has(n)) {
          await czekaj(1500);
          if (!zegarSprawdzony) {
            zegarSprawdzony = true;
            const st = obs.stan;
            const zPage = await page.evaluate(() => ({ r: window.BystrzakTV.pozostaloMs(), txt: document.querySelector('.sc:not(.wychodzi) .zegar b').textContent }));
            const zSerwera = st.koniecFazy - (st.teraz + (Date.now() - obs.odebrano));
            const roznica = Math.abs(zPage.r - zSerwera);
            const txtOk = Math.abs(Number(zPage.txt) - Math.ceil(zSerwera / 1000)) <= 1;
            if (roznica <= 500 && txtOk) ok(`zegar: TV ${Math.round(zPage.r)} ms vs serwer ${Math.round(zSerwera)} ms (różnica ${Math.round(roznica)} ms, napis „${zPage.txt}”) przy zegarze przeglądarki +${PRZESUNIECIE_ZEGARA / 1000} s`);
            else blad(`zegar: TV ${zPage.r} vs serwer ${zSerwera}, napis ${zPage.txt}`);
          }
          await zrzut(n);
        }
        await spacja(obs.stan);
        continue;
      }
      if (s.faza === 'odkrycie') {
        const n = 'odkrycie-' + opisPytania(s);
        if (!zrobione.has(n)) {
          await czekaj(2700);
          await zrzut(n);
          if (n === 'odkrycie-wybor6') {
            await page.setViewport({ width: 3840, height: 2160, deviceScaleFactor: 1 });
            await czekaj(700);
            await zrzut('odkrycie-wybor6-4k');
            await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
            await czekaj(500);
          }
        }
        await spacja(obs.stan);
        continue;
      }
      if (s.faza === 'ranking') {
        await czekaj(600);
        await zrzut('ranking-r' + s.runda.nr + '-start');
        await czekaj(2400);
        await zrzut('ranking-r' + s.runda.nr);
        await spacja(obs.stan);
        continue;
      }
      if (s.faza === 'zaklad') {
        for (let i = 0; i < 3; i++) { const p = obs.stan.gracze.find((g) => g.id === boty[i].id).punkty; boty[i].wyslij({ t: 'zaklad', kwota: Math.floor(p / (i + 1)) }); }
        await czekaj(2200);
        await zrzut('zaklad');
        await spacja(obs.stan);
        continue;
      }
    }
    if (spacje > 0) ok(`Spacja przełączyła fazę ${spacje}×`);
    if (bledy1.length) for (const b of bledy1) blad('przebieg 1: ' + b); else ok('przebieg 1: brak błędów w konsoli');
    // Nowa gra przyciskiem
    await page.click('[data-akcja="nowa_gra"]');
    try { await obs.czekaj((s) => s.faza === 'lobby', 4000); ok('„Nowa gra” wraca do lobby'); } catch (e) { blad('Nowa gra nie zadziałała'); }
    await page.close();
    for (const k of klienci.splice(0)) k.ws.terminate();
    await srv.close();

    // ═════ Przebieg 2: SZYBKO, cała gra botami, błędy konsoli, restart serwera ═════
    console.log('\n[2] Cała gra SZYBKO=1 (boty grają same), konsola przeglądarki');
    srv = await uruchom({ port: PORT, plik, szybko: true, cicho: true, pokoj: POKOJ, host: '127.0.0.1' });
    const bledy2 = [];
    const page2 = await nowaStrona(browser, bledy2, 0);
    await page2.click('#wlacz');
    const obs2 = await klient('tv');
    klienci.push(obs2);
    const boty2 = [];
    for (const [imie, aw] of GRACZE) {
      const b = await klient('gracz', imie, aw);
      klienci.push(b);
      boty2.push(b);
      const zrob = new Set();
      b.sl.push((s) => {
        const kl = kluczFazy(s);
        if (zrob.has(kl)) return;
        if (s.faza === 'kategoria' && s.kategoria && s.kategoria.wybierajacy === b.id && s.kategoria.wybrana == null) { zrob.add(kl); setTimeout(() => b.wyslij({ t: 'kategoria', nr: 0 }), 60); }
        if (s.faza === 'odpowiedz') {
          zrob.add(kl);
          const q = s.pytanie;
          setTimeout(() => b.wyslij(q.typ === 'liczba' ? { t: 'odpowiedz', liczba: 1400 + Math.floor(Math.random() * 300) } : { t: 'odpowiedz', nr: Math.floor(Math.random() * q.odpowiedzi.length) }), 30 + Math.random() * 400);
        }
        if (s.faza === 'pytanie' && Math.random() < 0.3) { zrob.add(kl); b.wyslij({ t: 'joker', rodzaj: 'podwojna' }); }
        if (s.faza === 'przeszkadzajki' && s.ja) { // (012)
          zrob.add(kl);
          const inni = s.gracze.filter((g) => g.id !== s.ja.id);
          const los = Math.random();
          if (los < 0.1) b.wyslij({ t: 'tarcza' });
          else if (los < 0.8) b.wyslij({ t: 'rzut', cel: inni[Math.floor(Math.random() * inni.length)].id });
        }
        if (s.faza === 'zaklad') { zrob.add(kl); const g = s.gracze.find((x) => x.id === b.id); b.wyslij({ t: 'zaklad', kwota: Math.floor(Math.max(0, g.punkty) / 2) }); }
      });
    }
    await czekaj(300);
    obs2.wyslij({ t: 'start' });
    const fazy = new Set();
    obs2.sl.push((s) => fazy.add(s.faza));
    await obs2.czekaj((s) => s.faza === 'koniec', 180000);
    await czekaj(2500);
    await page2.screenshot({ path: path.join(OUT, 'szybko-koniec.png') });
    ok('gra doszła do końca, fazy: ' + [...fazy].join(', '));
    if (bledy2.length) for (const b of bledy2) blad('przebieg 2: ' + b); else ok('przebieg 2: brak błędów w konsoli przez całą grę');

    // Restart serwera bez przeładowania TV
    for (const k of klienci.splice(0)) k.ws.terminate();
    await srv.close();
    srv = null;
    await czekaj(1500);
    const rozl = await page2.evaluate(() => ({ p: window.BystrzakTV.polaczony, ind: !document.querySelector('#polaczenie').classList.contains('ukryty') }));
    await page2.screenshot({ path: path.join(OUT, 'restart-rozlaczony.png') });
    srv = await uruchom({ port: PORT, plik, szybko: true, cicho: true, pokoj: POKOJ, host: '127.0.0.1' });
    let wrocil = false;
    for (let i = 0; i < 40 && !wrocil; i++) {
      await czekaj(250);
      wrocil = await page2.evaluate(() => window.BystrzakTV.polaczony && window.BystrzakTV.stan && window.BystrzakTV.stan.faza === 'lobby' && !!document.querySelector('.sc.lobby:not(.wychodzi)'));
    }
    if (!rozl.p && rozl.ind && wrocil) ok('restart serwera: TV pokazała „Łączę…” i wróciła do lobby bez przeładowania');
    else blad('restart serwera: ' + JSON.stringify({ rozl, wrocil }));
    await page2.close();
  } finally {
    for (const k of klienci) { try { k.ws.terminate(); } catch (e) { /* nic */ } }
    if (srv) await srv.close();
    await browser.close();
  }
  console.log('\nZrzuty: ' + OUT);
  if (problemy.length) {
    console.log(`\nPROBLEMY (${problemy.length}):\n- ` + problemy.join('\n- '));
    process.exitCode = 1;
  } else {
    console.log('\nWszystko OK.');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
