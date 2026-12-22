// Bystrzak — nagrania lektora. Wszystkie kwestie gry (stałe + z zestawów pytań, shared/lektor-teksty.js) nagrywa
// lokalnym TTS WILGA (lion-ai/wilga, głos `zosia`, licencja CC BY-NC 4.0 — tylko niekomercyjnie; decyzja 2026-12-19)
// do public/lektor/<skrót>.mp3 i scala wspólny manifest lektor/manifest.json: { v:1, voice, sol, x: { "<tekst>": "plik.mp3" } }.
// Manifest jest POZA public/ (nie idzie przez HTTP): klucze to teksty, a „Poprawna odpowiedź: X.” istnieje tylko dla
// poprawnej odpowiedzi. Nazwa pliku = skrót z tajną solą (losowaną raz, zapisaną w manifeście), więc z tekstu kandydata
// nie da się wyliczyć nazwy. Serwer dokleja do stan.lektor w migawce TV `pliki` (równoległe do `kwestie`),
// public/lektor.js gra je na TV; czego brak — głos przeglądarki (speechSynthesis pl-PL).
//
// Użycie:  npm run lektor -- [pytania/zestaw.json …]   (bez plików: wszystkie pytania/*.json)
//   --plan      tylko wypisz, co trzeba nagrać (i jak tekst zostanie przeczytany po oczyszczeniu)
//   --check     kod wyjścia 1, gdy brakuje nagrań dla podanych zestawów
//   --all       nagraj kwestie podanych zestawów od nowa
//   --sprzataj  usuń z manifestu i z dysku nagrania nieużywane przez żaden zestaw w pytania/
//   --tekst     wypisz, jak WILGA zamieni kwestie na słowa (sprawdzanie wymowy liczb; nic nie nagrywa)
// Wymagania (jednorazowo, poza repo):
//   pip3 install --user wilga==0.3.0   (model ~24 MB pobiera się sam przy pierwszym użyciu, cache huggingface)
//   ffmpeg z libmp3lame (brew install ffmpeg)
// Zmienne: LEKTOR_WILGA_PY (python z wilgą; domyślnie szukany), LEKTOR_WILGA_MODEL (katalog z model.onnx i config.json,
// np. w obrazie Dockera), LEKTOR_FFMPEG. Rezerwa lektora na żywo, gdy WILGI brak: Piper (LEKTOR_PY, LEKTOR_CACHE).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { wszystkieKwestie, kwestieKonkurencji } = require('../shared/lektor-teksty');
const { wczytajKatalog } = require('../shared/konkurencje');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'lektor');
const MANIFEST = path.join(ROOT, 'lektor', 'manifest.json');
const PYTANIA = path.join(ROOT, 'pytania');

// ---------------- WILGA (silnik główny) ----------------
const GLOS = 'zosia';
const VOICE = 'wilga-' + GLOS;
// Czysty głos (decyzja użytkownika, 014): bez zmiany wysokości i pogłosu. Zostaje: przycięcie ciszy, wyrównanie
// głośności (rms: pomocnik ustawia RMS mowy na 0,05, ffmpeg dodaje stałe +8 dB) i limiter. Mono 24 kHz (natywne dla
// WILGI) 48 kbps. Jednoprzebiegowy loudnorm odpadł: krótkie kwestie wychodziły ~5 dB ciszej.
const SYN = { speed: 1.1, pitch_range: 1.5, sentence_gap: 0.12, rms: 0.05 }; // wesoła zosia (decyzja użytkownika 2026-12-19)
const FX = 'highpass=f=60,'
  + 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.04,areverse,'
  + 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,areverse,'
  + 'volume=8dB,alimiter=limit=0.89';
const ENC = ['-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '48k'];
const PROC = JSON.stringify(['wilga-0.3.0', GLOS, SYN, FX, ENC]); // zmiana = nowe nazwy plików

// ---------------- Piper (tylko rezerwa lektora na żywo, gdy WILGI brak) ----------------
const PIPER_VOICE = 'pl_PL-darkman-medium';
const PIPER_SYN = { length_scale: 1.12, noise_scale: 0.5, noise_w_scale: 0.333 };
const PIPER_FX = 'rubberband=pitch=0.92,highpass=f=80,lowpass=f=9000,'
  + 'silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.04,areverse,'
  + 'silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.06,areverse,apad=pad_dur=0.15,aecho=0.8:0.5:35|60:0.15|0.08,volume=1.4,alimiter=limit=0.89';
const PIPER_ENC = ['-ac', '1', '-ar', '22050', '-c:a', 'libmp3lame', '-b:a', '48k'];

// ---------------- wymowa ----------------
// WILGA sama zamienia liczby, daty, lata, jednostki, %, °C, skróty (p.n.e., tys., mln) na słowa z odmianą — lepiej niż
// nasze przepisywanie pod espeak (porównanie w zad. 014: „42 przecinek 195 kilometra” psuło jej odmianę). Dla niej
// poprawiamy tylko to, czego nie robi: zakresy „38–45” → „38 do 45”, „w latach 1919–1924” → „w latach od … do …”, „p.n.e.” w środku zdania (bez kropki, która
// dla WILGI kończy zdanie), jednostkę po „tys./mln/mld” („150 mln km” → „150 mln kilometrów”).
// Przepisywanie pod espeak (liczbyNaSlowa) zostaje dla Pipera — rezerwy lektora na żywo.
const U = ['', 'jeden', 'dwa', 'trzy', 'cztery', 'pięć', 'sześć', 'siedem', 'osiem', 'dziewięć'];
const HUND = ['', 'sto', 'dwieście', 'trzysta', 'czterysta', 'pięćset', 'sześćset', 'siedemset', 'osiemset', 'dziewięćset'];
const O_U = ['', 'pierwszy', 'drugi', 'trzeci', 'czwarty', 'piąty', 'szósty', 'siódmy', 'ósmy', 'dziewiąty'];
const O_TEEN = ['dziesiąty', 'jedenasty', 'dwunasty', 'trzynasty', 'czternasty', 'piętnasty', 'szesnasty', 'siedemnasty', 'osiemnasty', 'dziewiętnasty'];
const O_TENS = ['', '', 'dwudziesty', 'trzydziesty', 'czterdziesty', 'pięćdziesiąty', 'sześćdziesiąty', 'siedemdziesiąty', 'osiemdziesiąty', 'dziewięćdziesiąty'];
const O_HUND = ['', 'setny', 'dwusetny', 'trzechsetny', 'czterechsetny', 'pięćsetny', 'sześćsetny', 'siedemsetny', 'osiemsetny', 'dziewięćsetny'];
const O_THOUS = ['', 'tysięczny', 'dwutysięczny', 'trzytysięczny'];

function przypadek(slowo, p) { // p: 'mian' | 'dop' | 'miejsc' (rodzaj męski: rok, dzień)
  if (p === 'mian') return slowo;
  const rdzen = slowo.endsWith('i') ? slowo : slowo.slice(0, -1); // drugi → drugi-, piąty → piąt-
  if (p === 'dop') return rdzen + (slowo.endsWith('i') ? 'ego' : 'ego');
  return rdzen + (slowo.endsWith('i') ? 'm' : 'ym');
}

// Liczebnik porządkowy 1..3999 („tysiąc dziewięćset dwudziesty pierwszy”); odmieniają się tylko końcowe człony.
function porzadkowy(n, p = 'mian') {
  if (!(n >= 1 && n <= 3999)) return null;
  const t = Math.floor(n / 1000), h = Math.floor((n % 1000) / 100), r = n % 100;
  const przod = [], kon = [];
  if (t && (h || r)) przod.push(t === 1 ? 'tysiąc' : U[t] + ' tysiące');
  else if (t) kon.push(O_THOUS[t]);
  if (h && r) przod.push(HUND[h]);
  else if (h) kon.push(O_HUND[h]);
  if (r >= 10 && r < 20) kon.push(O_TEEN[r - 10]);
  else if (r) {
    if (Math.floor(r / 10)) kon.push(O_TENS[Math.floor(r / 10)]);
    if (r % 10) kon.push(O_U[r % 10]);
  }
  return [...przod, ...kon.map((s) => przypadek(s, p))].join(' ');
}

// Formy jednostek: [1, 2–4, 5+, ułamek]
const JEDNOSTKI = {
  '°C': ['stopień Celsjusza', 'stopnie Celsjusza', 'stopni Celsjusza', 'stopnia Celsjusza'],
  km: ['kilometr', 'kilometry', 'kilometrów', 'kilometra'],
  m: ['metr', 'metry', 'metrów', 'metra'],
  cm: ['centymetr', 'centymetry', 'centymetrów', 'centymetra'],
  mm: ['milimetr', 'milimetry', 'milimetrów', 'milimetra'],
  kg: ['kilogram', 'kilogramy', 'kilogramów', 'kilograma'],
  g: ['gram', 'gramy', 'gramów', 'grama'],
  t: ['tona', 'tony', 'ton', 'tony'],
  l: ['litr', 'litry', 'litrów', 'litra'],
  h: ['godzina', 'godziny', 'godzin', 'godziny'],
  min: ['minuta', 'minuty', 'minut', 'minuty'],
  s: ['sekunda', 'sekundy', 'sekund', 'sekundy'],
  '%': ['procent', 'procent', 'procent', 'procent'],
};
function formaJednostki(liczba, j) {
  const f = JEDNOSTKI[j];
  if (/,/.test(liczba)) return f[3];
  const n = Number(liczba.replace(/\s/g, ''));
  if (n === 1) return f[0];
  const d = n % 10, dd = n % 100;
  return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? f[1] : f[2];
}

const MIESIACE = 'stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia';
const L = 'A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż';
const LICZBA = '\\d{1,3}(?: \\d{3})+|\\d+(?:,\\d+)?'; // „30 000”, „42195”, „42,195”
const JEDN_RE = Object.keys(JEDNOSTKI).map((j) => j.replace(/[%°]/g, (c) => '\\' + c)).join('|');

function liczbyNaSlowa(s) { // pod espeak (Piper)
  return s
    // zakres „38–45” → „38 do 45”
    .replace(/(\d)\s*[–—-]\s*(\d)/g, '$1 do $2')
    // „9 listopada” → „dziewiątego listopada”
    .replace(new RegExp(`\\b(\\d{1,2}) (${MIESIACE})\\b`, 'g'), (m, n, mies) => (porzadkowy(+n, 'dop') || n) + ' ' + mies)
    // „w 1908 roku”, „po 1945 roku” → miejscownik; „z 1896 roku”, „około 2560 roku” → dopełniacz
    .replace(new RegExp(`(^|[^${L}])(w|we|po) (\\d{1,4}) roku\\b`, 'gi'), (m, a, w, n) => `${a}${w} ${porzadkowy(+n, 'miejsc') || n} roku`)
    .replace(new RegExp(`(^|[^${L}])(z|ze|około|od|do|sprzed|koło) (\\d{1,4}) roku\\b`, 'gi'), (m, a, w, n) => `${a}${w} ${porzadkowy(+n, 'dop') || n} roku`)
    // „przyjęto w 1921”, „w 2014.” (rok bez słowa „roku”) → miejscownik
    .replace(new RegExp(`(^|[^${L}])(w) (1\\d{3}|20\\d{2})(?![\\d,]| ?(?:${JEDN_RE}|tys|mln)(?![${L}]))`, 'g'), (m, a, w, n) => `${a}${w} ${porzadkowy(+n, 'miejsc')}`)
    // „rok 1410” → „rok tysiąc czterysta dziesiąty”
    .replace(/\b(rok) (\d{1,4})(?![\d,])/gi, (m, r, n) => `${r} ${porzadkowy(+n, 'mian') || n}`)
    // jednostki po liczbie
    .replace(new RegExp(`(${LICZBA}) ?(${JEDN_RE})(?![${L}])`, 'g'), (m, n, j) => `${n} ${formaJednostki(n, j)}`)
    // ułamek „42,195” → „42 przecinek 195”
    .replace(/(\d),(\d)/g, '$1 przecinek $2');
}

function poprawkiWilgi(s) {
  return s
    // zakres lat: „w latach 1919–1924” → „w latach od 1919 do 1924” (z myślnikiem WILGA myli przypadek pierwszego roku)
    .replace(/\b(lat|latach) (\d{3,4})[–—-](\d{3,4})(?!\d)/g, '$1 od $2 do $3')
    // zakres liczb: „38–45 minutach” → „38 do 45 minutach”
    .replace(/(^|[^\d])(\d{1,3})[–—-](\d{1,3})(?!\d)/g, '$1$2 do $3')
    // „p.n.e.” w środku zdania: kropka skrótu przed wielką literą to dla WILGI koniec zdania
    .replace(new RegExp(`p\\.n\\.e\\.(?= [A-ZĄĆĘŁŃÓŚŹŻ])`, 'g'), 'przed naszą erą')
    // „150 mln km”: po tys./mln/mld jednostka w dopełniaczu liczby mnogiej (WILGA zostawia skrót)
    .replace(new RegExp(`\\b(tys\\.|mln|mld) (${JEDN_RE})(?![${L}])`, 'g'), (m, s, j) => `${s} ${JEDNOSTKI[j][2]}`);
}

// Wspólne oczyszczenie: bez symboli czytanych dziwnie.
const oczysc = (x) => String(x || '')
  .replace(/[†‡•·◆■▲►›‹»«*_#~^|<>[\]{}]/g, ' ')
  .replace(/\s+[–—-]\s+/g, ', ')
  .replace(/…/g, '.')
  .replace(/[„”"“]/g, '')
  .replace(/\s+/g, ' ').trim();
// Tekst do syntezy WILGĄ (nagrania i lektor na żywo).
const clean = (x) => poprawkiWilgi(oczysc(x));
// Tekst do syntezy Piperem (rezerwa na żywo): dawne poprawki liczb pod espeak.
const cleanPiper = (x) => liczbyNaSlowa(oczysc(x));

const plikDla = (tekst, sol) => crypto.createHash('sha256').update(sol + '\n' + PROC + '\n' + clean(tekst)).digest('hex').slice(0, 16) + '.mp3';

// ---------------- zestawy i manifest ----------------
function wczytajZestaw(plik) {
  const { wczytajPlik } = require('../shared/pytania');
  const w = wczytajPlik(plik);
  if (w.zestaw) return w.zestaw;
  // zestaw z błędami (np. za mało pytań) — i tak nagraj, co się da
  try { return JSON.parse(fs.readFileSync(plik, 'utf8')); } catch (e) {
    throw new Error(`nie mogę wczytać ${plik}: ${(w.bledy || [e.message]).join('; ')}`);
  }
}

function wszystkieZestawy() {
  if (!fs.existsSync(PYTANIA)) return [];
  return fs.readdirSync(PYTANIA).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(PYTANIA, f));
}

function wczytajManifest() {
  try {
    const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    if (m && typeof m.x === 'object') return { v: 1, voice: VOICE, sol: typeof m.sol === 'string' ? m.sol : null, x: m.x };
  } catch (e) { /* brak albo zepsuty */ }
  return { v: 1, voice: VOICE, sol: null, x: {} };
}

function zapiszManifest(man) {
  const posort = {};
  for (const k of Object.keys(man.x).sort()) posort[k] = man.x[k];
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify({ v: 1, voice: VOICE, sol: man.sol, x: posort }, null, 1) + '\n');
}

const jestPlik = (f) => typeof f === 'string' && /^[\w-]+\.mp3$/.test(f) && fs.existsSync(path.join(OUT, f));

// Dla serwera: mapa tekst → plik mp3 (tylko istniejące pliki). Nie uruchamia syntezy.
function mapaPlikow() {
  const { x } = wczytajManifest();
  const out = {};
  for (const [t, f] of Object.entries(x)) if (jestPlik(f)) out[t] = f;
  return out;
}

// Dla serwera: teksty zestawu bez nagrania (manifest + plik na dysku).
function brakiLektora(zestaw) {
  const m = mapaPlikow();
  return wszystkieKwestie(zestaw).concat(kwestieKonkurencji(wczytajKatalog())).filter((t) => !m[t]);
}

// Teksty do (prze)nagrania: brak wpisu, brak pliku albo plik z innymi parametrami obróbki/oczyszczania.
function doNagrania(teksty, man, wszystko) {
  return teksty.filter((t) => wszystko || !man.sol || man.x[t] !== plikDla(t, man.sol) || !jestPlik(man.x[t]));
}

// ---------------- programy ----------------
// Python z WILGĄ: LEKTOR_WILGA_PY, inaczej pierwszy istniejący z listy. Na Macu shim /usr/bin/python3 z CommandLineTools
// bywa zepsuty (posix_spawn), więc najpierw interpreter z frameworka CLT, który ma pakiety użytkownika (~/Library/Python).
const PY_KANDYDACI = [
  '/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/3.9/Resources/Python.app/Contents/MacOS/Python',
  '/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3',
];
function pythonWilgi() {
  if (process.env.LEKTOR_WILGA_PY) return process.env.LEKTOR_WILGA_PY;
  return PY_KANDYDACI.find((p) => fs.existsSync(p)) || 'python3';
}
// -E: bez PYTHONPATH/PYTHONHOME z otoczenia. (Nie -I: WILGA bywa zainstalowana w pakietach użytkownika, pip --user.)
const argsWilgi = (...a) => ['-E', path.join(__dirname, 'lektor-wilga.py'), ...a];

const CACHE = process.env.LEKTOR_CACHE || path.join(os.homedir(), '.cache', 'deepcopy-oko');
function pythonPipera() {
  if (process.env.LEKTOR_PY) return process.env.LEKTOR_PY;
  const v = path.join(CACHE, 'venv', 'bin', 'python');
  return fs.existsSync(v) ? v : null;
}
function ffmpeg() {
  if (process.env.LEKTOR_FFMPEG) return process.env.LEKTOR_FFMPEG;
  return fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';
}

// ---------------- nagrywanie wsadowe ----------------
function wilgaWsad(teksty, tmp, sol, tylkoTekst) {
  const jobs = teksty.map((t, i) => ({ text: clean(t), out: path.join(tmp, i + '.wav'), f: plikDla(t, sol), t }));
  fs.writeFileSync(path.join(tmp, 'jobs.json'), JSON.stringify({ voice: GLOS, opcje: SYN, jobs }));
  const args = tylkoTekst ? argsWilgi('--tekst', path.join(tmp, 'jobs.json')) : argsWilgi(path.join(tmp, 'jobs.json'));
  const r = spawnSync(pythonWilgi(), args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('wilga: błąd (python: ' + pythonWilgi() + '; ustaw LEKTOR_WILGA_PY)');
  return jobs;
}
function nagraj(teksty, man) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lektor-'));
  try {
    const jobs = wilgaWsad(teksty, tmp, man.sol, false);
    jobs.forEach((j, i) => {
      const e = spawnSync(ffmpeg(), ['-v', 'error', '-y', '-i', j.out, '-af', FX, ...ENC, path.join(OUT, j.f)], { stdio: 'inherit' });
      if (e.status !== 0) throw new Error('ffmpeg: błąd przy „' + j.t + '”');
      man.x[j.t] = j.f;
      if ((i + 1) % 200 === 0) { zapiszManifest(man); console.log(`mp3: ${i + 1}/${jobs.length}`); }
    });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// ---------------- synteza na żywo (008: imię zwycięzcy, przemowa) ----------------
// WILGA w jednym długo żyjącym procesie Pythona (model ładowany raz, przy pierwszej kwestii): linie JSON na stdin/stdout.
// Proces znika po BEZCZYNNOSC_MS bez pracy (oddaje RAM). Gdy WILGA nie wstanie (brak Pythona/pakietu/modelu), przez
// PRZERWA_MS używamy Pipera jak przed 014 (jeśli jest), a gdy i jego brak — null → TV czyta głosem przeglądarki.
// nagrajTeraz zwraca Promise<ścieżka mp3 | null>, nigdy nie odrzuca. Plik ląduje w `katalog` (domyślnie
// os.tmpdir()/bystrzak-lektor) pod losową nazwą; sprzątanie należy do wołającego.
const KATALOG_NA_ZYWO = path.join(os.tmpdir(), 'bystrzak-lektor');
const bezEmoji = (s) => String(s || '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu, ' ');
const BEZCZYNNOSC_MS = 10 * 60 * 1000;
const PRZERWA_MS = 60 * 1000;

const wilgaZywo = {
  proc: null, gotowy: null, czekaja: new Map(), nr: 0, zepsutaDo: 0, zegarBezczynnosci: null, ostatniaOdp: 0,

  // Promise<boolean>: proces gotowy do pracy
  start() {
    if (this.gotowy) return this.gotowy;
    if (Date.now() < this.zepsutaDo) return Promise.resolve(false);
    const { spawn } = require('child_process');
    this.gotowy = new Promise((ok) => {
      let p;
      try {
        p = spawn(pythonWilgi(), argsWilgi('--serwer', GLOS, JSON.stringify(SYN)), { stdio: ['pipe', 'pipe', 'ignore'] });
      } catch (e) { return this._padl(null, ok); }
      this.proc = p;
      let bufor = '';
      // strażnik startu: proces, który nie zgłosi gotowości w START_MS (zawieszony import, zły „python”), ubijamy
      // i przez PRZERWA_MS nie próbujemy — kwestie idą do rezerwy
      const startMs = Number(process.env.LEKTOR_WILGA_START_MS) || 15000;
      const straznik = setTimeout(() => {
        if (this.proc !== p) return;
        this.stop();
        this.zepsutaDo = Date.now() + PRZERWA_MS;
        ok(false);
      }, startMs);
      straznik.unref();
      p.on('error', () => { clearTimeout(straznik); this._padl(p, ok); });
      p.on('exit', () => { clearTimeout(straznik); this._padl(p, ok); });
      p.stdin.on('error', () => {}); // EPIPE po śmierci procesu — obsłuży 'exit'
      p.stdout.setEncoding('utf8'); // znaki wielobajtowe na granicy porcji
      p.stdout.on('data', (d) => {
        bufor += d;
        let i;
        while ((i = bufor.indexOf('\n')) >= 0) {
          const linia = bufor.slice(0, i);
          bufor = bufor.slice(i + 1);
          let m;
          try { m = JSON.parse(linia); } catch (e) { continue; }
          this.ostatniaOdp = Date.now();
          if (m.gotowy) { clearTimeout(straznik); ok(true); continue; }
          const z = this.czekaja.get(m.id);
          if (!z) continue;
          this.czekaja.delete(m.id);
          z.wynik(!!m.ok);
        }
        this._pilnujBezczynnosci();
      });
      // proces nie trzyma serwera przy życiu (testy, Ctrl+C)
      p.unref(); p.stdout.unref(); if (p.stdin.unref) p.stdin.unref();
    });
    return this.gotowy;
  },

  _padl(p, ok) {
    if (p && p !== this.proc) return ok(false); // stary proces po stop()
    const bylGotowy = this.ostatniaOdp > 0 && this.proc;
    this.proc = null;
    this.gotowy = null;
    if (!bylGotowy) this.zepsutaDo = Date.now() + PRZERWA_MS; // nie wstał — nie próbuj co chwilę
    this.ostatniaOdp = 0;
    for (const z of this.czekaja.values()) z.wynik(false);
    this.czekaja.clear();
    ok(false);
  },

  _pilnujBezczynnosci() {
    clearTimeout(this.zegarBezczynnosci);
    this.zegarBezczynnosci = setTimeout(() => { if (!this.czekaja.size) this.stop(); }, BEZCZYNNOSC_MS);
    this.zegarBezczynnosci.unref();
  },

  // Zatrzymuje proces i zapomina stan (także „zepsuta”) — następna kwestia uruchomi WILGĘ od nowa.
  stop() {
    clearTimeout(this.zegarBezczynnosci);
    const p = this.proc;
    this.proc = null;
    this.gotowy = null;
    this.zepsutaDo = 0;
    this.ostatniaOdp = 0;
    for (const z of this.czekaja.values()) z.wynik(false);
    this.czekaja.clear();
    if (p) { try { p.kill('SIGKILL'); } catch (e) { /* nic */ } }
  },

  // Promise<boolean>: WAV zapisany w `wav`. Strażnik zawieszenia: gdy kwestia czeka dłużej niż `limitMs`, proces
  // uznajemy za zawieszony — stop() (czekające dostają false), następna kwestia uruchomi WILGĘ od nowa.
  syntezuj(tekst, wav, limitMs = 8000) {
    return new Promise((ok) => {
      const id = ++this.nr;
      const proc = this.proc;
      const zegar = setTimeout(() => { if (this.czekaja.has(id) && this.proc === proc) this.stop(); }, limitMs);
      zegar.unref();
      this.czekaja.set(id, { wynik: (w) => { clearTimeout(zegar); ok(w); } });
      try { proc.stdin.write(JSON.stringify({ id, text: tekst, out: wav }) + '\n'); } catch (e) { this.czekaja.delete(id); clearTimeout(zegar); ok(false); }
    });
  },
};
process.on('exit', () => wilgaZywo.stop());

function nagrajTeraz(tekst, o = {}) {
  const { spawn } = require('child_process');
  const limitMs = o.limitMs || 8000;
  const katalog = o.katalog || KATALOG_NA_ZYWO;
  return new Promise((resolve) => {
    let tmp = null;
    let proc = null;
    let cel = null;
    let zrobione = false;
    const koniec = (wynik) => {
      if (zrobione) return;
      zrobione = true;
      clearTimeout(zegar);
      if (proc) { try { proc.kill('SIGKILL'); } catch (e) { /* nic */ } }
      // tmp kasujemy z opóźnieniem tylko, gdy WILGA może jeszcze pisać spóźniony WAV (proces jej nie ubijamy)
      if (tmp) { const t = tmp; setTimeout(() => fs.rm(t, { recursive: true, force: true }, () => {}), wynik ? 0 : limitMs).unref(); }
      if (!wynik && cel) fs.rm(cel, { force: true }, () => {}); // niedokończony mp3 po limicie/błędzie ffmpeg
      resolve(wynik);
    };
    const zegar = setTimeout(() => koniec(null), limitMs);
    if (o.sygnal) { // (011) pokój zamknięty albo nowa gra — nie ma dla kogo kończyć
      if (o.sygnal.aborted) return koniec(null);
      o.sygnal.addEventListener('abort', () => koniec(null), { once: true });
    }
    const uruchomP = (cmd, args, dalej) => {
      if (zrobione) return;
      try { proc = spawn(cmd, args, { stdio: 'ignore' }); } catch (e) { return koniec(null); }
      proc.on('error', () => koniec(null));
      proc.on('exit', (kod) => { proc = null; if (zrobione) return; if (kod !== 0) return koniec(null); dalej(); });
    };
    const doMp3 = (wav, fx, enc) => uruchomP(ffmpeg(), ['-v', 'error', '-y', '-i', wav, '-af', fx, ...enc, cel], () => {
      koniec(fs.existsSync(cel) ? cel : null);
    });
    const piper = (wav) => { // rezerwa: dzisiejszy Piper (bez WILGI)
      const py = pythonPipera();
      const mdl = path.join(CACHE, PIPER_VOICE + '.onnx');
      const czysty = cleanPiper(bezEmoji(tekst));
      if (!py || !czysty || !fs.existsSync(mdl) || !fs.existsSync(mdl + '.json')) return koniec(null);
      fs.writeFileSync(path.join(tmp, 'jobs.json'), JSON.stringify({ model: mdl, syn: PIPER_SYN, jobs: [{ text: czysty, out: wav }] }));
      uruchomP(py, ['-I', path.join(__dirname, 'lektor-tts.py'), path.join(tmp, 'jobs.json')], () => doMp3(wav, PIPER_FX, PIPER_ENC));
    };
    try {
      const czysty = clean(bezEmoji(tekst));
      if (!czysty) return koniec(null);
      fs.mkdirSync(katalog, { recursive: true });
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lektor-zywo-'));
      const wav = path.join(tmp, 'a.wav');
      cel = path.join(katalog, crypto.randomBytes(16).toString('hex') + '.mp3');
      const t0 = Date.now();
      const silnik = process.env.LEKTOR_SILNIK; // 'piper' wymusza rezerwę (testy, porównania)
      if (silnik === 'piper') return piper(wav);
      wilgaZywo.start().then((jest) => {
        if (zrobione) return;
        if (!jest) return piper(wav);
        wilgaZywo.syntezuj(czysty, wav, Math.max(1, limitMs - (Date.now() - t0))).then((ok) => {
          if (zrobione) return;
          if (!ok || !fs.existsSync(wav)) return koniec(null);
          doMp3(wav, FX, ENC);
        });
      });
    } catch (e) {
      koniec(null);
    }
  });
}

function main() {
  const args = process.argv.slice(2);
  const flaga = (f) => args.includes(f);
  const pliki = args.filter((a) => !a.startsWith('--'));
  const zestawy = pliki.length ? pliki.map((p) => path.resolve(p)) : wszystkieZestawy();
  // (018) treści mini-konkurencji (pytania/konkurencje/) są wspólne dla wszystkich zestawów — zawsze do nagrania
  const teksty = [...new Set(zestawy.flatMap((p) => wszystkieKwestie(wczytajZestaw(p))).concat(kwestieKonkurencji(wczytajKatalog())))];
  const man = wczytajManifest();
  const todo = doNagrania(teksty, man, flaga('--all'));
  const nazwa = zestawy.map((p) => path.relative(process.cwd(), p) || p).join(' ');

  if (flaga('--plan')) {
    console.log(`kwestie: ${teksty.length}, do nagrania: ${todo.length} (${nazwa})`);
    for (const t of todo) console.log(`  ${clean(t)}`);
    return;
  }
  if (flaga('--tekst')) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lektor-'));
    try { wilgaWsad(teksty, tmp, '', true); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    return;
  }
  if (flaga('--check')) {
    if (todo.length) {
      console.error(`lektor: brak aktualnych nagrań dla ${todo.length} z ${teksty.length} kwestii — uruchom: npm run lektor -- ${nazwa}`);
      process.exit(1);
    }
    console.log(`lektor: komplet nagrań (${teksty.length} kwestii)`);
    return;
  }

  fs.mkdirSync(OUT, { recursive: true });
  if (!man.sol) man.sol = crypto.randomBytes(16).toString('hex'); // tajna sól: raz, przy pierwszym nagraniu
  if (todo.length) {
    console.log(`nagrywam ${todo.length} z ${teksty.length} kwestii…`);
    nagraj(todo, man);
  }
  let usuniete = 0;
  if (flaga('--sprzataj')) {
    const uzywane = new Set(wszystkieZestawy().flatMap((p) => wszystkieKwestie(wczytajZestaw(p))).concat(kwestieKonkurencji(wczytajKatalog())));
    for (const t of Object.keys(man.x)) if (!uzywane.has(t)) delete man.x[t];
    const pliki2 = new Set(Object.values(man.x));
    for (const f of fs.readdirSync(OUT)) {
      if (f.endsWith('.mp3') && !pliki2.has(f)) { fs.unlinkSync(path.join(OUT, f)); usuniete++; }
    }
  }
  zapiszManifest(man);
  const mp3 = fs.readdirSync(OUT).filter((f) => f.endsWith('.mp3'));
  const kb = mp3.reduce((a, f) => a + fs.statSync(path.join(OUT, f)).size, 0) / 1024;
  console.log(`gotowe: ${teksty.length} kwestii (nowych nagrań ${todo.length}${flaga('--sprzataj') ? `, usuniętych plików ${usuniete}` : ''}); `
    + `w public/lektor/ ${mp3.length} plików, ${(kb / 1024).toFixed(1)} MB`);
}

// Czy WILGA działa tym Pythonem (synchronicznie, do testów i diagnostyki — nie w pętli gry).
function jestWilga() {
  const r = spawnSync(pythonWilgi(), ['-E', '-c', 'import wilga'], { stdio: 'ignore' });
  return r.status === 0;
}
const zatrzymajNaZywo = () => wilgaZywo.stop();
// Do testów: pid procesu WILGI na żywo (null, gdy nie działa).
const pidNaZywo = () => (wilgaZywo.proc ? wilgaZywo.proc.pid : null);

module.exports = {
  brakiLektora, mapaPlikow, nagrajTeraz, zatrzymajNaZywo, pidNaZywo, jestWilga, pythonWilgi,
  clean, cleanPiper, porzadkowy, plikDla, VOICE, MANIFEST, KATALOG_NA_ZYWO,
};
if (require.main === module) {
  try { main(); } catch (e) { console.error('lektor:', e.message); process.exit(1); }
}
