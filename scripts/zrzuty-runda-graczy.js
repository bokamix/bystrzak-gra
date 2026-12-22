'use strict';
// (021) Zrzuty rundy graczy z atrapą AI (bez prawdziwego API): telefon z zaproszeniem i polem tematu, status tematu,
// TV i telefon z planszą „Runda graczy!”, pytanie z „Temat od”.
// Użycie: PORT=3321 node scripts/zrzuty-runda-graczy.js [katalog]   (wymaga Google Chrome; poza `npm test`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert/strict');
const puppeteer = require('puppeteer-core');
const { uruchom } = require('../server');

const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'bystrzak-runda-graczy'));
const PORT = Number(process.env.PORT || 3321);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL_ = `http://127.0.0.1:${PORT}`;
const TEL = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const TV = { width: 1920, height: 1080, deviceScaleFactor: 1 };
const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const problemy = [];

const PYTANIA = {
  'Wiedźmin': { typ: 'wybor', pytanie: 'Jak nazywa się koń, na którym jeździ Geralt z Rivii?', odpowiedzi: ['Płotka', 'Burza', 'Kasztanka', 'Iskra'], poprawna: 0, ciekawostka: 'Geralt nazywa Płotką każdego swojego konia.', trudnosc: 1 },
  'F1': { typ: 'wybor', pytanie: 'Jakiego koloru flaga kończy wyścig Formuły 1?', odpowiedzi: ['W szachownicę', 'Zielona', 'Czerwona', 'Niebieska'], poprawna: 0, ciekawostka: 'Szachownicą macha się zwycięzcy na linii mety.', trudnosc: 1 },
  'Pierogi': { typ: 'prawda_falsz', pytanie: 'Pierogi ruskie mają w farszu ziemniaki i twaróg.', poprawna: true, ciekawostka: 'Nazwa pochodzi od Rusi, nie od Rosji.', trudnosc: 1 },
};

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const ai = {
    wlaczone: true,
    generuj: async (t) => { await czekaj(1500); return PYTANIA[t] ? { stan: 'gotowe', pytanie: PYTANIA[t], ms: 1500 } : { stan: 'odrzucony', powod: 'odmowa', ms: 1500 }; },
  };
  const srv = await uruchom({ port: PORT, cicho: true, host: '127.0.0.1', ai, nagrajTeraz: async () => null });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--mute-audio', '--no-first-run', '--lang=pl-PL'] });
  async function strona(adres, vp) {
    const p = await (await browser.createBrowserContext()).newPage();
    await p.setViewport(vp);
    await p.evaluateOnNewDocument(() => { speechSynthesis.speak = () => {}; });
    p.on('console', (m) => { if (m.type() === 'error' && !/navigator\.vibrate|Failed to load resource/.test(m.text())) problemy.push(`${adres} konsola: ${m.text()}`); });
    p.on('pageerror', (e) => problemy.push(`${adres} błąd strony: ${e.message}`));
    await p.goto(URL_ + adres, { waitUntil: 'load' });
    return p;
  }
  async function zrzut(p, nazwa, ms = 700) {
    await czekaj(ms);
    const f = path.join(OUT, nazwa + '.png');
    await p.screenshot({ path: f });
    console.log('  ' + f);
  }
  const czekajFaze = async (gra, f) => { for (let i = 0; i < 400 && gra.faza !== f; i++) await czekaj(25); assert.equal(gra.faza, f); };

  try {
    const tv = await strona('/', TV);
    await tv.click('a.stworz');
    await tv.waitForFunction(() => /^\/tv\/[A-Z2-9]{4}$/.test(location.pathname));
    const kod = (await tv.evaluate(() => location.pathname)).slice(4);
    const pokoj = srv.pokoje.get(kod);
    const { gra } = pokoj;
    await czekaj(800);
    await tv.click('#wlacz');
    const tel = await strona('/p/' + kod, TEL);
    await tel.waitForSelector('#ekran.ekran-dolacz');
    await tel.type('#imie', 'Ola');
    await tel.tap('button[type=submit]');
    await tel.waitForSelector('#ekran.ekran-lobby');
    const kuba = gra.dolacz({ imie: 'Kuba', awatar: '🐸' }).id;
    const ewa = gra.dolacz({ imie: 'Ewa', awatar: '🦉' }).id;
    pokoj.rozeslij();
    await czekaj(500);

    await tv.keyboard.press('Space'); // start
    await czekajFaze(gra, 'zaczynamy');
    gra.koniecFazy += 60000;
    pokoj.rozeslij();
    await tel.waitForSelector('#temat:not([hidden]) #temat-otworz:not([hidden])');
    await zrzut(tel, '01-telefon-zaproszenie-temat');
    // najpierw temat, który atrapa odrzuca → „Wybierz inny temat” i ponowna próba
    await tel.tap('#temat-otworz');
    await tel.waitForSelector('#temat-arkusz:not([hidden])');
    await tel.type('#temat-pole', 'Wybory');
    await tel.tap('#temat-wyslij');
    await tel.waitForFunction(() => /nie przejdzie/.test(document.getElementById('temat-status').textContent), { timeout: 10000 });
    await zrzut(tel, '01b-telefon-temat-odrzucony', 300);
    await tel.tap('#temat-otworz');
    await tel.waitForSelector('#temat-arkusz:not([hidden])');
    await tel.type('#temat-pole', 'Wiedźmin');
    await zrzut(tel, '02-telefon-pole-tematu', 400);
    await tel.tap('#temat-wyslij');
    await tel.waitForFunction(() => /układa/.test(document.getElementById('temat-status').textContent));
    await zrzut(tel, '03-telefon-temat-czeka', 300);
    gra.akcja(kuba, { t: 'temat', tekst: 'F1' });
    gra.akcja(ewa, { t: 'temat', tekst: 'Pierogi' });
    pokoj.rozeslij();
    await tel.waitForFunction(() => /gotowe/.test(document.getElementById('temat-status').textContent), { timeout: 10000 });
    await zrzut(tel, '04-telefon-temat-gotowy', 300);
    for (let i = 0; i < 200 && [...gra.tematy.values()].some((r) => r.stan === 'czeka'); i++) await czekaj(50);

    // przewiń do rundy graczy (runda 2 z 3)
    for (let i = 0; i < 400 && !(gra.faza === 'kategoria' && gra.rundaNr === 2); i++) { await tv.keyboard.press('Space'); await czekaj(60); }
    assert.equal(gra.rundaNr, 2);
    assert.equal(gra.rundaGraczy, true);
    gra.koniecFazy += 60000;
    pokoj.rozeslij();
    await tv.waitForSelector('.graczy-tematy');
    await tel.waitForSelector('.graczy-tematy');
    await zrzut(tv, '05-tv-runda-graczy', 1800);
    await zrzut(tel, '06-telefon-runda-graczy');

    for (let i = 0; i < 30 && gra.faza !== 'pytanie'; i++) { await tv.keyboard.press('Space'); await czekaj(150); }
    assert.ok(gra.pytanieAkt.ai);
    gra.koniecFazy += 60000;
    pokoj.rozeslij();
    await tv.waitForSelector('.temat-od');
    await zrzut(tv, '07-tv-pytanie-temat-od', 1300);
    await zrzut(tel, '08-telefon-pytanie-temat-od');
    await tv.keyboard.press('Space');
    await czekajFaze(gra, 'odpowiedz');
    await zrzut(tel, '09-telefon-odpowiedz', 900);
  } finally {
    await browser.close();
    await srv.close();
  }
  if (problemy.length) { console.log('PROBLEMY:\n- ' + problemy.join('\n- ')); process.exitCode = 1; } else console.log('OK');
}

main().catch((e) => { console.error(e); if (problemy.length) console.error(problemy.join('\n')); process.exit(1); });
