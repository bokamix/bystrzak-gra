'use strict';

// (008, 014) Serwer: lektor na żywo (WILGA `zosia`, rezerwa Piper) dla imienia zwycięzcy i przemowy; bez obu — null
// i gra idzie dalej. Pliki z syntezy nie są odtwarzane — sprawdzamy, że istnieją, są serwowane jako audio/mpeg
// i (ffprobe) którym silnikiem powstały: WILGA = 24 kHz, Piper = 22,05 kHz.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const WebSocket = require('ws');
const { uruchom } = require('../server');
const lektor = require('../scripts/lektor');
const { PRZYKLAD } = require('./pomoc');

const CACHE = process.env.LEKTOR_CACHE || path.join(os.homedir(), '.cache', 'deepcopy-oko');
const JEST_PIPER = fs.existsSync(path.join(CACHE, 'venv', 'bin', 'python')) && fs.existsSync(path.join(CACHE, 'pl_PL-darkman-medium.onnx'));
const JEST_WILGA = lektor.jestWilga();
const FFPROBE = ['/opt/homebrew/bin/ffprobe', '/usr/bin/ffprobe'].find((p) => fs.existsSync(p));

// częstotliwość próbkowania mp3 (null bez ffprobe)
function hz(plik) {
  if (!FFPROBE) return null;
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', plik], { encoding: 'utf8' });
  return Number(r.stdout.trim());
}

// zmienne środowiska na czas testu + świeży proces WILGI przed i po
async function zEnv(zmiany, f) {
  const przed = {};
  for (const k of Object.keys(zmiany)) { przed[k] = process.env[k]; process.env[k] = zmiany[k]; }
  lektor.zatrzymajNaZywo();
  try { return await f(); } finally {
    for (const k of Object.keys(zmiany)) { if (przed[k] == null) delete process.env[k]; else process.env[k] = przed[k]; }
    lektor.zatrzymajNaZywo();
  }
}

function klient(srv) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?pokoj=${srv.kod}`);
    const k = { ws, stan: null, witaj: null, sluchacze: [] };
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.t === 'stan') k.stan = m.stan;
      if (m.t === 'witaj') k.witaj = m;
      for (const f of k.sluchacze.slice()) f(m);
    });
    k.wyslij = (o) => ws.send(JSON.stringify(o));
    k.czekaj = (warunek, ms = 20000) => new Promise((res, rej) => {
      if (k.stan && warunek(k.stan)) return res(k.stan);
      const t = setTimeout(() => { k.sluchacze = k.sluchacze.filter((x) => x !== f); rej(new Error('Przekroczony czas; faza: ' + (k.stan && k.stan.faza) + ' lektor: ' + JSON.stringify(k.stan && k.stan.lektor))); }, ms);
      const f = (m) => {
        if (m.t === 'stan' && warunek(m.stan)) { clearTimeout(t); k.sluchacze = k.sluchacze.filter((x) => x !== f); res(m.stan); }
      };
      k.sluchacze.push(f);
    });
    ws.once('open', () => resolve(k));
    ws.once('error', reject);
  });
}

// TV z głosem + jeden gracz (Ola, zawsze dobrze) → do fazy `koniec`. TV zgłasza lektor_koniec i pogania `dalej`.
async function doKonca(srv) {
  const tv = await klient(srv);
  tv.wyslij({ t: 'tv', klucz: srv.klucz, glos: true });
  const tel = await klient(srv);
  tel.wyslij({ t: 'dolacz', imie: 'Ola', awatar: '🦊' });
  await tel.czekaj(() => tel.witaj);
  tv.wyslij({ t: 'start' });
  let seq = -1;
  tv.sluchacze.push((m) => {
    if (m.t !== 'stan') return;
    const s = m.stan;
    if (s.lektor.seq !== seq && s.lektor.gotowe !== false) { seq = s.lektor.seq; tv.wyslij({ t: 'lektor_koniec', seq }); }
  });
  tel.sluchacze.push((m) => {
    if (m.t !== 'stan') return;
    const s = m.stan;
    if (s.faza === 'odpowiedz' && s.ja && s.ja.odpowiedz == null) {
      tel.wyslij(s.pytanie.typ === 'liczba' ? { t: 'odpowiedz', liczba: 1 } : { t: 'odpowiedz', nr: 0 });
    }
    if (s.faza === 'zaklad' && s.ja && s.ja.zaklad == null) tel.wyslij({ t: 'zaklad', kwota: 0 });
  });
  const pogan = setInterval(() => { if (tv.stan && tv.stan.faza !== 'koniec') tv.wyslij({ t: 'dalej' }); }, 40);
  try { await tv.czekaj((s) => s.faza === 'koniec', 60000); } finally { clearInterval(pogan); }
  return { tv, tel };
}

async function pobierz(port, plik) {
  const r = await fetch(`http://127.0.0.1:${port}/lektor/${encodeURIComponent(plik)}`);
  const b = Buffer.from(await r.arrayBuffer());
  return { status: r.status, typ: r.headers.get('content-type'), dl: b.length };
}

test('lektor na żywo: TV dostaje mp3 dla imienia zwycięzcy i przemowy (audio/mpeg), telefon bez plików', { timeout: 120000, skip: JEST_WILGA || JEST_PIPER ? false : 'brak WILGI i Pipera' }, async () => {
  lektor.zatrzymajNaZywo(); // zimny start: pierwsza kwestia ładuje model
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true });
  try {
    const { tv, tel } = await doKonca(srv);
    const s1 = await tv.czekaj((s) => s.lektor.gotowe === true && s.lektor.kwestie[0] === 'Wygrywa Ola!');
    assert.match(s1.lektor.pliki[0], /^zywo-[0-9a-f]{32}\.mp3$/);
    const zywe = (s) => path.join(os.tmpdir(), 'bystrzak-lektor', s.lektor.pliki[0].slice(5));
    if (JEST_WILGA && FFPROBE) assert.equal(hz(zywe(s1)), 24000, 'imię zwycięzcy czyta WILGA (24 kHz), nie Piper');
    const a1 = await pobierz(srv.port, s1.lektor.pliki[0]);
    assert.equal(a1.status, 200);
    assert.match(a1.typ, /audio\/mpeg/);
    assert.ok(a1.dl > 1000, 'mp3 nie jest pusty');
    assert.equal((await pobierz(srv.port, 'zywo-' + '0'.repeat(32) + '.mp3')).status, 404, 'tylko wydane nazwy');
    assert.equal(tel.stan.lektor.pliki, undefined, 'telefon nie dostaje plików');
    assert.equal(tel.stan.ja.piszePrzemowe, true);
    assert.equal(tel.stan.przemowa.autor, tel.witaj.id);

    tel.wyslij({ t: 'przemowa', tekst: 'Dzięki, było super!' });
    const s2 = await tv.czekaj((s) => s.lektor.gotowe === true && /^Ola mówi: /.test(s.lektor.kwestie[0]), 20000);
    assert.equal(s2.przemowa.tekst, 'Dzięki, było super!');
    assert.equal(s2.lektor.kwestie[0], 'Ola mówi: Dzięki, było super!');
    assert.match(s2.lektor.pliki[0], /^zywo-[0-9a-f]{32}\.mp3$/);
    const a2 = await pobierz(srv.port, s2.lektor.pliki[0]);
    assert.equal(a2.status, 200);
    assert.match(a2.typ, /audio\/mpeg/);
    assert.equal(typeof s2.lektor.pliki[1], 'string', 'kwestia końca z nagrań');
    const sciezka = srv.gra && path.join(os.tmpdir(), 'bystrzak-lektor', s2.lektor.pliki[0].slice(5));
    assert.ok(fs.existsSync(sciezka), 'plik w os.tmpdir()/bystrzak-lektor');
    if (JEST_WILGA && FFPROBE) assert.equal(hz(zywe(s2)), 24000, 'przemowę czyta WILGA');
    // nowa gra sprząta pliki na żywo
    tv.wyslij({ t: 'nowa_gra' });
    await tv.czekaj((s) => s.faza === 'lobby');
    assert.equal((await pobierz(srv.port, s2.lektor.pliki[0])).status, 404);
    tv.ws.close(); tel.ws.close();
  } finally {
    await srv.close();
  }
});

test('lektor na żywo bez WILGI i bez Pipera (LEKTOR_WILGA_PY i LEKTOR_PY=/nie/ma): pliki null, gra idzie dalej', { timeout: 120000 }, async () => {
  await zEnv({ LEKTOR_WILGA_PY: '/nie/ma', LEKTOR_PY: '/nie/ma' }, async () => {
    const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true });
    try {
      const { tv, tel } = await doKonca(srv);
      const s1 = await tv.czekaj((s) => s.lektor.gotowe === true && s.lektor.kwestie[0] === 'Wygrywa Ola!');
      assert.equal(s1.lektor.pliki[0], null);
      tel.wyslij({ t: 'przemowa', tekst: 'Hej' });
      const s2 = await tv.czekaj((s) => s.lektor.gotowe === true && s.lektor.kwestie[0] === 'Ola mówi: Hej.');
      assert.equal(s2.lektor.pliki[0], null);
      tv.wyslij({ t: 'nowa_gra' });
      await tv.czekaj((s) => s.faza === 'lobby');
      tv.ws.close(); tel.ws.close();
    } finally {
      await srv.close();
    }
  });
});

test('nagrajTeraz: WILGA (24 kHz); bez WILGI rezerwa Piper (22,05 kHz); bez obu null', { timeout: 120000, skip: !FFPROBE && 'brak ffprobe' }, async () => {
  if (JEST_WILGA) {
    await zEnv({}, async () => {
      const t0 = Date.now();
      const p = await lektor.nagrajTeraz('Wygrywa Ola!', { limitMs: 30000 });
      const zimny = Date.now() - t0;
      const t1 = Date.now();
      const p2 = await lektor.nagrajTeraz('Ola mówi: Dzięki wszystkim!', { limitMs: 30000 });
      const cieply = Date.now() - t1;
      console.log(`# WILGA na żywo: zimny start ${zimny} ms, kolejna kwestia ${cieply} ms`);
      assert.ok(p && p2, 'WILGA zwraca pliki');
      assert.equal(hz(p), 24000);
      assert.ok(cieply < 3000, 'ciepła WILGA mieści się z zapasem w limicie 8 s');
      fs.unlinkSync(p); fs.unlinkSync(p2);
    });
  }
  if (JEST_PIPER) {
    await zEnv({ LEKTOR_WILGA_PY: '/nie/ma' }, async () => {
      const p = await lektor.nagrajTeraz('Wygrywa Ola!', { limitMs: 30000 });
      assert.ok(p, 'rezerwa Piper zwraca plik');
      assert.equal(hz(p), 22050, 'bez WILGI czyta Piper');
      fs.unlinkSync(p);
    });
  }
  await zEnv({ LEKTOR_WILGA_PY: '/nie/ma', LEKTOR_PY: '/nie/ma' }, async () => {
    assert.equal(await lektor.nagrajTeraz('Wygrywa Ola!', { limitMs: 5000 }), null);
  });
});

// fałszywy „python”: wypisuje (albo nie) gotowość i milczy na zawsze
function falszywyPython(nazwa, gotowy) {
  const p = path.join(os.tmpdir(), `bystrzak-${nazwa}-${process.pid}.sh`);
  fs.writeFileSync(p, '#!/bin/sh\n' + (gotowy ? "echo '{\"gotowy\": true}'\n" : '') + 'exec sleep 600\n', { mode: 0o755 });
  return p;
}
const zyje = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };

test('strażnik WILGI: proces bez gotowości ubity po LEKTOR_WILGA_START_MS; zawieszony po gotowości ubity po limicie kwestii', { timeout: 30000 }, async () => {
  const cichy = falszywyPython('cichy', false);
  await zEnv({ LEKTOR_WILGA_PY: cichy, LEKTOR_PY: '/nie/ma', LEKTOR_WILGA_START_MS: '300' }, async () => {
    const t0 = Date.now();
    const wynik = lektor.nagrajTeraz('Wygrywa Ola!', { limitMs: 5000 });
    await new Promise((r) => setTimeout(r, 100));
    const pid = lektor.pidNaZywo();
    assert.ok(pid && zyje(pid), 'proces wystartował');
    assert.equal(await wynik, null);
    assert.ok(Date.now() - t0 < 2000, 'strażnik startu zadziałał przed limitem kwestii');
    assert.equal(lektor.pidNaZywo(), null);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!zyje(pid), 'zawieszony proces ubity');
  });
  const zawieszony = falszywyPython('zawieszony', true);
  await zEnv({ LEKTOR_WILGA_PY: zawieszony, LEKTOR_PY: '/nie/ma' }, async () => {
    assert.equal(await lektor.nagrajTeraz('Wygrywa Ola!', { limitMs: 500 }), null);
    const pid = lektor.pidNaZywo();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(lektor.pidNaZywo(), null, 'stop() po limicie kwestii');
    assert.ok(pid == null || !zyje(pid));
    // następna kwestia startuje proces od nowa
    const druga = lektor.nagrajTeraz('Ola mówi: Hej.', { limitMs: 500 });
    await new Promise((r) => setTimeout(r, 100));
    const pid2 = lektor.pidNaZywo();
    assert.ok(pid2 && zyje(pid2), 'nowy proces');
    assert.equal(await druga, null);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(!zyje(pid2), 'i on ubity po limicie');
  });
  fs.unlinkSync(cichy); fs.unlinkSync(zawieszony);
});

test('Piper za wolny (synteza nie odpowiada): po limicie TV dostaje gotowe:true i pliki null', { timeout: 60000 }, async () => {
  let wywolania = 0;
  const srv = await uruchom({
    port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true,
    nagrajTeraz: () => { wywolania++; return new Promise(() => {}); }, limitLektoraMs: 400,
  });
  try {
    const { tv, tel } = await doKonca(srv);
    const s0 = tv.stan;
    if (s0.lektor.kwestie[0] === 'Wygrywa Ola!' && s0.lektor.gotowe === false) assert.equal(s0.lektor.pliki[0], null);
    const t0 = Date.now();
    const s1 = await tv.czekaj((s) => s.lektor.gotowe === true && s.lektor.kwestie[0] === 'Wygrywa Ola!', 5000);
    assert.equal(s1.lektor.pliki[0], null);
    assert.ok(Date.now() - t0 < 3000, 'limit zwalnia bramkę');
    assert.equal(wywolania, 1);
    tv.ws.close(); tel.ws.close();
  } finally {
    await srv.close();
  }
});

test('lektor_koniec z niewłączonego TV nie skraca pauzy; liczy się tylko ekran z głosem', { timeout: 60000 }, async () => {
  const srv = await uruchom({ port: 0, plik: PRZYKLAD, szybko: true, cicho: true, host: '127.0.0.1', pokoj: true });
  try {
    const glos = await klient(srv);
    glos.wyslij({ t: 'tv', klucz: srv.klucz, glos: true });
    const cichy = await klient(srv);
    cichy.wyslij({ t: 'tv', klucz: srv.klucz });
    const tel = await klient(srv);
    tel.wyslij({ t: 'dolacz', imie: 'Ola', awatar: '🦊' });
    await tel.czekaj(() => tel.witaj);
    await glos.czekaj((s) => s.gracze.length === 1);
    assert.equal(srv.gra.ekrany, 1, 'liczy się tylko TV z głosem');
    glos.wyslij({ t: 'start' });
    await glos.czekaj((s) => s.faza === 'zaczynamy');
    cichy.wyslij({ t: 'lektor_koniec', seq: srv.gra.lektor.seq });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(srv.gra.lektorKoniec, null, 'niewłączony ekran zignorowany');
    glos.wyslij({ t: 'lektor_koniec', seq: srv.gra.lektor.seq });
    await new Promise((r) => setTimeout(r, 100));
    assert.notEqual(srv.gra.lektorKoniec, null);
    glos.ws.close(); cichy.ws.close(); tel.ws.close();
  } finally {
    await srv.close();
  }
});
