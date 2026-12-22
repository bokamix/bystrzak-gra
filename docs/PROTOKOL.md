# Bystrzak — architektura i protokół (WIĄŻĄCE dla wykonawców)

Zmiana czegokolwiek w tym pliku = decyzja koordynatora.

## Stos i pliki

- Node 22, CommonJS, bez bundlera i frameworków front-endowych. Zależności: `ws`, `qrcode`, (021) `@anthropic-ai/sdk`
  (tylko `serwer/ai.js`). Dev: `puppeteer-core`.
- `server.js` — HTTP (statyczne pliki z `public/`), WebSocket `/ws?pokoj=<KOD>`, lista pokoi, ładowanie zestawu pytań.
  (011) `serwer/pokoj.js` — jeden pokój: gra, gniazda, klucz TV, QR, lektor na żywo, zegary; `serwer/limity.js` — limity
  i adres klienta za proxy; `serwer/kolejka.js` — wspólna kolejka syntezy.
  - `PORT` (domyślnie **3300**), zestaw: `node server.js pytania/x.json` albo `PYTANIA=…` (domyślnie `pytania/przyklad.json`).
  - `PUBLIC_URL` nadpisuje adres dla QR; domyślnie `http://<pierwszy IPv4 z sieci LAN>:<PORT>/` (za proxy: „po 011”).
  - `SZYBKO=1` skraca wszystkie czasy ~10× (testy).
  - Na starcie wypisuje: adres TV (`http://localhost:PORT/tv`), adres dla telefonów, liczbę pytań, ostrzeżenia
    walidatora oraz ostrzeżenie, gdy lektor nie ma nagrań dla zestawu („uruchom: npm run lektor -- <plik>”).
- Trasy HTTP (011): `/` → `public/start.html`, `/tv` i `/tv/<KOD>` → `public/tv.html`, `/p/<KOD>` → `public/telefon.html`,
  `/p/<KOD>/qr.svg` → QR pokoju, `POST /pokoj` → nowy pokój, `/zdrowie`, `/info.json` → `{ joinUrl }` (adres strony
  startowej), reszta → pliki z `public/` (w tym `/lektor/*.mp3`, `/lektor/manifest.json`)
  oraz `/shared/*.js` (wspólne moduły dla przeglądarki).
- `shared/konfig.js` — stałe gry (czasy, punktacja, liczba rund). `shared/silnik.js` — czysta maszyna stanów gry
  (bez I/O; zegar i losowanie wstrzykiwane — testowalna). `shared/pytania.js` — wczytanie, walidacja, normalizacja
  zestawu. `shared/lektor-teksty.js` — wszystkie kwestie lektora (stałe i z pytań).
- Moduły w `shared/` działają w Node i w przeglądarce (UMD: `module.exports` albo `window.Bystrzak*`), jeśli klient
  ich potrzebuje.

## Zestaw pytań (`pytania/*.json`)

```json
{
  "tytul": "Wieczór z wiedzą",
  "opis": "opcjonalnie",
  "pytania": [
    { "kategoria": "Geografia", "typ": "wybor", "trudnosc": 2,
      "pytanie": "Jaka jest stolica Australii?",
      "odpowiedzi": ["Sydney", "Canberra", "Melbourne", "Perth"], "poprawna": 1,
      "ciekawostka": "Canberrę zbudowano jako kompromis między Sydney a Melbourne." },
    { "kategoria": "Nauka", "typ": "prawda_falsz", "trudnosc": 1,
      "pytanie": "Błyskawica jest gorętsza niż powierzchnia Słońca.", "poprawna": true,
      "ciekawostka": "Kanał wyładowania ma nawet 30 000 °C." },
    { "kategoria": "Historia", "typ": "liczba", "trudnosc": 2,
      "pytanie": "W którym roku odbyła się bitwa pod Grunwaldem?", "poprawna": 1410, "jednostka": "rok" }
  ]
}
```

- `typ`: `wybor` (2–6 odpowiedzi, `poprawna` = indeks), `prawda_falsz` (`poprawna`: true/false; normalizowane do
  `wybor` z odpowiedziami `["Prawda","Fałsz"]`), `liczba` (`poprawna`: liczba, opcjonalnie `jednostka`).
- `trudnosc` 1–3 (opcjonalna, domyślnie 2), `ciekawostka` opcjonalna (≤ 200 znaków).
- **Kolejność odpowiedzi `wybor` z ≥3 odpowiedziami jest tasowana przy starcie gry** (AI lubi dawać poprawną jako
  pierwszą), `prawda_falsz` — nie.
- Walidator: `node scripts/sprawdz-pytania.js <plik>` — czytelne błędy po polsku z numerem pytania, kod wyjścia 1
  przy błędach; ostrzeżenia (za mało pytań na pełną grę, za mało kategorii, duplikaty) nie blokują.
- Pełna gra potrzebuje: 3 rundy × 4 pytania + 1 finałowe. Przy mniejszym zestawie silnik skraca grę.

## Przebieg (fazy silnika)

`lobby` → `zaczynamy` → [`kategoria` → (`przeszkadzajki` → `ataki` → `pytanie` → `odpowiedz` → `odkrycie`) × 4 → `ranking`] × 3 → `zaklad` → `pytanie` →
`odpowiedz` → `odkrycie` (finał) → `koniec`. (010) `przeszkadzajki` i `ataki` bywają pomijane — patrz „Uzupełnienia po 012”.

| Faza | Czas (konfig) | Co się dzieje |
|---|---|---|
| `lobby` | — | gracze dołączają; start: przycisk na TV albo VIP (pierwszy gracz) na telefonie; min. 1 gracz |
| `zaczynamy` | 4 s (006) | plansza „Zaczynamy!” po starcie, lektor: kwestia `startGry` |
| `kategoria` | 12 s | wybierający (023: losowy gracz online, niezależnie od punktów; najpierw ci, którzy w tej grze jeszcze nie wybierali, nigdy ten sam dwa razy z rzędu przy ≥ 2 graczach) wybiera 1 z 3 kategorii; brak wyboru → losowa |
| `przeszkadzajki` | 8 s (012) | tajny wybór ofiary albo Tarcza; koniec ~1 s po decyzji wszystkich online; pomijana, gdy online jest < 2 graczy |
| `ataki` | `min(0,4 s × (wpisy − 1) + 4,6 s, 8 s)` (012) | losowanie pułapek i plansza „kto kogo atakuje”; tylko gdy ktoś zdecydował |
| `pytanie` | czas czytania: `clamp(1500 + 65 ms × długość treści, 3000, 12000)` | TV pokazuje pytanie i odpowiedzi, lektor czyta; telefony czekają |
| `odpowiedz` | 20 s (`liczba` 25 s, finał 30 s) — **na gracza, od jego `pokazano`** (006) | gracze odpowiadają; koniec wcześniej, gdy odpowiedzą wszyscy **online** (albo pozostałym minął własny termin); najpóźniej `max(startGracza) + czas` |
| `odkrycie` | `max(7000, czas czytania kwestii odkrycia + 1500)` | poprawna odpowiedź, rozkład głosów, kto ile zdobył, ciekawostka |
| `ranking` | 8 s | tabela po rundzie |
| `zaklad` | 15 s | każdy stawia 0…max(punkty, 0); brak = 0 |
| `koniec` | — | podium; TV może `nowa_gra` (te same osoby, punkty od zera) |

TV wysyła `dalej` → silnik od razu kończy bieżącą fazę (host pomija czekanie).
Gracz może dołączyć w trakcie gry (startuje z 0 punktów).

## Punktacja

- `wybor` poprawnie: `round(500 + 500 × pozostałyCzas / czasOdpowiedzi)`; źle/brak: 0 i seria = 0.
- Seria (kolejne poprawne): od 2. z rzędu `+100 × (seria − 1)`, najwyżej +300.
- `liczba`: ranking po |odpowiedź − poprawna| wśród odpowiedzi **w tolerancji** (010: lata — `jednostka` zaczyna się od
  „rok” — ±5; pozostałe ±10% poprawnej, bez minimum; dokładna zawsze; poza tolerancją 0 pkt): 1. miejsce 1000, 2. 600, 3. 300, dalej 0;
  trafienie dokładne +500; remis odległości = to samo miejsce. Seria liczy się tylko przy miejscu 1.
- Runda 3: wszystko ×2 (`mnoznik: 2`).
- Jokery (każdy raz na grę): `podwojna` — punkty tego pytania ×2 (włączasz w fazie `pytanie` albo `odpowiedz`
  przed odpowiedzią); `polowa` — usuwa u tego gracza 2 błędne odpowiedzi (tylko `wybor` z ≥4 odpowiedziami,
  w fazie `odpowiedz` przed odpowiedzią). Jokery nie działają w finale.
- Finał: poprawnie `+zaklad`, źle/brak `−zaklad`. Typ pytania finałowego: `wybor`, najlepiej `trudnosc: 3`.
- Zmianę punktów z ostatniego pytania silnik trzyma w `gracz.zmiana`.

## WebSocket `/ws` (JSON, pole `t` = typ)

**Klient → serwer**

| Od | Wiadomość | Uwagi |
|---|---|---|
| TV | `{t:'tv', klucz?, glos?}` | rejestracja ekranu (może być kilka); bez poprawnego `klucz` — podgląd („po 011”) |
| TV | `{t:'start'}`, `{t:'dalej'}`, `{t:'nowa_gra'}` | sterowanie hosta, tylko ekran z kluczem (011) |
| TV | `{t:'lektor_koniec', seq}` | (006) TV skończył czytać porcję `seq` (albo jej nie czyta — np. przed „Włącz ekran”); zasady w „Uzupełnienia po 006” |
| telefon | `{t:'dolacz', imie, awatar, token?}` | imię 1–16 znaków (przycięte), awatar = emoji z `konfig.AWATARY`; token z `localStorage` → powrót do tego samego gracza |
| telefon | `{t:'profil', imie?, awatar?}` | (017) zmiana nicku i/lub awatara, tylko w `lobby`; patrz „Uzupełnienia po 017” |
| telefon | `{t:'start'}` | tylko VIP w lobby |
| telefon | `{t:'kategoria', nr}` | tylko wybierający, faza `kategoria` |
| telefon | `{t:'pokazano', nr}` | (006) telefon narysował przyciski odpowiedzi; `nr` = `stan.nrWGrze`; raz na pytanie, faza `odpowiedz`; odrzucone bez `blad` |
| telefon | `{t:'odpowiedz', nr, czasMs?}` / `{t:'odpowiedz', liczba, czasMs?}` | raz na pytanie, faza `odpowiedz`; `czasMs` (006) = czas od pokazania do tapnięcia zmierzony na telefonie |
| telefon | `{t:'joker', rodzaj:'podwojna'|'polowa'}` | zasady wyżej |
| telefon | `{t:'zaklad', kwota}` | faza `zaklad`, można zmieniać do końca fazy |
| telefon | `{t:'przemowa', tekst}` | (008) tylko autor przemowy w fazie `koniec`, raz, w oknie 10 s; patrz „Uzupełnienia po 008” |
| telefon | `{t:'rzut', cel}` | (012) pułapka w gracza `cel`, faza `przeszkadzajki`, jedna decyzja na pytanie; patrz „Uzupełnienia po 012” |
| telefon | `{t:'tarcza'}` | (012) Tarcza zamiast rzutu, raz na grę, faza `przeszkadzajki` |

Błędne/niedozwolone wiadomości są ignorowane (serwer może odesłać `{t:'blad', tekst}`), nigdy nie wywracają serwera.

**Serwer → klient**

- `{t:'witaj', id, token}` — telefonowi po `dolacz`.
- `{t:'stan', stan}` — **pełny migawkowy stan** po każdej zmianie (i co ~5 s jako heartbeat). Klient rysuje
  wyłącznie z migawki, więc powrót po rozłączeniu = po prostu nowa migawka.

```js
stan = {
  faza, teraz /* ms serwera, do korekty zegara */, koniecFazy /* ms serwera albo null */, dlugoscFazy /* ms */,
  zestaw: { tytul }, joinUrl, vip /* id */,
  gracze: [{ id, imie, awatar, kolor, punkty, zmiana, seria, online, odpowiedzial, jokery: { podwojna, polowa } /* true = jeszcze dostępny */ }],
       // posortowani malejąco po punktach
  runda: { nr, z, mnoznik } | null, pytanieNr /* 1..4 w rundzie */, pytanWRundzie,
  kategoria: { wybierajacy, opcje: ['Historia', …], wybrana /* nr albo null */ } | null,
  pytanie: { typ, kategoria, tresc, odpowiedzi /* [] albo null przy liczbie */, jednostka, final: bool, trudnosc } | null,
  odkrycie: { poprawna /* nr albo liczba */, tekstPoprawnej, ciekawostka, rozklad /* liczba głosów na odpowiedź */,
              wyniki: [{ id, odp, poprawnie, punkty, czasMs }] } | null,   // TYLKO w fazie odkrycie
  lektor: { seq, kwestie: ['…'] },   // seq rośnie przy każdej nowej porcji kwestii do przeczytania
  ja: { id, odpowiedz /* nr|liczba|null */, ukryte /* nr usunięte przez polowe */, podwojnaTeraz, zaklad, wybieram } // tylko w migawce telefonu
}
```

**Poprawna odpowiedź nigdy nie trafia do klientów przed fazą `odkrycie`.**

## Lektor

- Silnik przy wejściu w fazę ustawia `stan.lektor = { seq: +1, kwestie: [...] }` z tekstami z
  `shared/lektor-teksty.js`. TV czyta kwestie po kolei, gdy `seq` się zmieni (nowe `seq` przerywa poprzednie).
- Kwestie są **tylko** ze zbioru znanego z góry: stałe kwestie hosta (warianty losowane) + z każdego pytania:
  `kwestiaPytania(q)` (treść pytania), `kwestiaOdkrycia(q)` („Poprawna odpowiedź: …”), ciekawostka.
  Bez imion graczy (nie da się ich nagrać) — wyjątek od 008: ogłoszenie zwycięzcy i przemowa, syntezowane na żywo.
- Manifest nagrań `lektor/manifest.json` (`{ v:1, voice, sol, x: { "<tekst>": "plik.mp3" } }`) leży **poza
  `public/`** i nie jest serwowany przez HTTP — klucze-teksty ujawniałyby poprawne odpowiedzi („Poprawna odpowiedź: X.”
  istnieje tylko dla poprawnej). Pliki `public/lektor/<skrót>.mp3`: skrót z tajną solą `sol` (losowana raz), więc
  z tekstu kandydata nie da się wyliczyć nazwy pliku.
- Serwer w migawce **tylko dla TV** (gniazdo po `{t:'tv'}`) dokleja `stan.lektor.pliki: [nazwa|null, …]` równoległe
  do `kwestie` (`null` = brak nagrania). Telefony i gniazda przed `tv`/`dolacz` dostają `lektor` bez `pliki`.
- `public/lektor.js` — `window.Lektor = { init(), powiedz(kwestie, pliki?), stop(), wycisz(bool), onMowi(fn), mowi }`:
  TV woła `Lektor.powiedz(stan.lektor.kwestie, stan.lektor.pliki)`; gra `/lektor/<pliki[i]>`, a gdy `null`/brak
  argumentu albo plik się nie odtworzy — `speechSynthesis` pl-PL. Pauza ~0,3 s między kwestiami, nowe `powiedz`
  przerywa poprzednie, `wycisz(true)` ucisza natychmiast. `onMowi(fn)` → `fn(true|false)` (np. przyciemnianie
  efektów, gdy lektor mówi); zwraca funkcję wypisującą. `powiedz` zwraca Promise (koniec albo przerwanie).
- `npm run lektor -- pytania/x.json` nagrywa brakujące kwestie lokalnym TTS WILGA (głos `zosia`,
  CC BY-NC 4.0 — tylko niekomercyjnie; do 014 był Piper `pl_PL-darkman-medium`) do `public/lektor/` i scala manifest.
- Przeglądarka blokuje dźwięk bez kliknięcia: TV ma duży przycisk „Włącz ekran” na start (odblokowuje audio).

## Telefony a połączenie

- Token gracza w `localStorage`, osobny dla pokoju (011: `bystrzak.pokoje`). Rozłączenie → automatyczne ponowne łączenie z narastającą
  przerwą (0,5 s → 5 s) i `dolacz` z tokenem. Serwer oznacza gracza `online:false`, nie usuwa go.
- Zegar: klient liczy przesunięcie `teraz − Date.now()` z każdej migawki i z niego pokazuje odliczanie.

## Uzupełnienia po 001 (wiążące, zgodne wstecz)

- `package.json`: `npm test` = `node --test "test/*.test.js"`. `server.js` eksportuje `uruchom({port, plik, szybko, publicUrl, cicho, host})` → `{port, joinUrl, gra, close()}` (do testów e2e).
- `shared/konfig.js` (`window.BystrzakKonfig`): `CZASY`, `PUNKTY`, `AWATARY`, `KOLORY`, `KOLORY_ODPOWIEDZI`, `KSZTALTY` — kolory/kształty odpowiedzi brać stąd (TV i telefon).
- `pytanie.prawdaFalsz: bool` (typ zostaje `wybor`).
- `kategoria`: w fazie `kategoria`; w `zaklad` = `{wybierajacy:null, opcje:[kategoria finału], wybrana:0}`; poza tym `null`.
- W `zaklad` `gracze[].odpowiedzial` = „postawił zakład”. Od `zaklad` do końca `runda` = `null`, `pytanieNr` = 0. Finał rozpoznajesz po `pytanie.final`.
- `odkrycie.wyniki` obejmuje wszystkich graczy (`odp:null`, `czasMs:null` = brak odpowiedzi); dla `liczba` `rozklad` = `null`, `poprawnie` = 1. miejsce.
- `ja.ukryte` zawsze tablica, `ja.zaklad` = `null` do postawienia, `ja.wybieram` = gracz wybiera kategorię.
- `{t:'odpowiedz', liczba}` przyjmuje też tekst („2,5”). Serwer odsyła `{t:'blad', tekst}` przy niedozwolonej akcji; `dolacz` z nieznanym tokenem bez imienia → `blad` (telefon pokazuje formularz). Gniazdo przed `dolacz` dostaje migawkę widoku TV.
- `dalej` w lobby = `start`; `nowa_gra` tylko w `koniec`.
- Lektor: klucze stałych kwestii `LT.STALE`: `powitanie, startGry, wyborKategoriiLos, runda1, runda2, runda3, wyborKategorii, czasMinal, wszyscyOdpowiedzieli, ranking, zapowiedzFinalu, pytanieFinalowe, koniec`; funkcje `kwestiaKategorii, kwestiaPytania, kwestiaOdkrycia, kwestiaCiekawostki, tekstPoprawnej, wszystkieStale(), wszystkieKwestie(zestaw)`.
- `server.js` na starcie robi `require('./scripts/lektor')` i woła `brakiLektora(zestaw)` (tablica brakujących tekstów), jeśli moduł ją eksportuje; skrypt musi chronić CLI przez `require.main === module`.
- (004) `scripts/lektor.js` eksportuje też `mapaPlikow()` (tekst → istniejący plik mp3); serwer czyta ją raz w `uruchom()` i z niej wylicza `stan.lektor.pliki` dla TV.

## Uzupełnienia po 006 (wiążące, zgodne wstecz)

**Uczciwy czas** (decyzja użytkownika 2026-12-15):
- Telefon po narysowaniu przycisków fazy `odpowiedz` (`requestAnimationFrame`) wysyła `{t:'pokazano', nr: stan.nrWGrze}`
  i zapamiętuje `performance.now()`; przy odpowiedzi dosyła `czasMs` (od pokazania do tapnięcia).
- Serwer: `startGracza = min(startOdpowiedzi + 3000, max(startOdpowiedzi, odebranie 'pokazano'))`; bez `pokazano` —
  `startOdpowiedzi`. `czasSerwera = odebranieOdpowiedzi − startGracza`. `czasMs` klienta przyjęty, gdy mieści się
  w `[czasSerwera − 1500, czasSerwera]`, inaczej `czasSerwera`. Bonus `wybor` i `odkrycie.wyniki[].czasMs` liczone z tego czasu.
- Gracz ma pełne `czasOdpowiedzi` od własnego `startGracza`; odpowiedź po własnym terminie jest odrzucana.
  `koniecFazy` rośnie do `max(startGracza) + czasOdpowiedzi` (≤ start + 3 s + czas); `dlugoscFazy` się nie zmienia.
- Stałe: `CZASY.pokazanoMax` 3000 (skalowane `SZYBKO`), `CZASY.tolerancjaKlienta` 1500 (nieskalowane — sieć).
- Migawka: `nrWGrze` (numer pytania w całej grze, 1…, finał też; 0 poza pytaniem), `czasOdpowiedzi` (ms, tylko w fazie
  `odpowiedz`, inaczej `null`); `ja.koniecOdpowiedzi` (własny termin, ms serwera, tylko w `odpowiedz`), `ja.pokazano` (bool).
- Pasek czasu telefonu liczy od własnego pokazania (najwyżej do `ja.koniecOdpowiedzi`); TV pokazuje czas do końca fazy.

**Odpowiedzi tylko na telefonach** (decyzja użytkownika): TV w fazach `pytanie` i `odpowiedz` pokazuje samo pytanie
(duże, wycentrowane), kategorię, zegar, rząd graczy i podpowiedź „Odpowiadaj na telefonie”; kafelki odpowiedzi dopiero
w `odkrycie`. Migawka bez zmian (odpowiedzi nadal w `stan.pytanie.odpowiedzi` — telefony ich potrzebują).

**Pauza po lektorze** (decyzja użytkownika: „3–4 sekundy po dialogu”):
- TV po przeczytaniu porcji kwestii (`Lektor.powiedz` → Promise) wysyła `{t:'lektor_koniec', seq}`; gdy nie czyta
  (ekran nieodblokowany, brak kwestii) — od razu.
- Fazy `zaczynamy`, `kategoria`, `ataki` (010), `pytanie`, `odkrycie`, `ranking`, `zaklad` nie kończą się wcześniej niż
  `lektor_koniec + PAUZA_PO_LEKTORZE` (3500 ms), ale najpóźniej `planowany koniec + LIMIT_CZEKANIA_NA_LEKTORA` (8000 ms),
  gdy TV milczy. Faza `odpowiedz` nie czeka. Bez podłączonego TV — jak dotąd. `SZYBKO` skraca obie stałe. `dalej` z TV
  pomija czekanie.
- Gdy faza czeka na lektora, `koniecFazy` może być chwilę w przeszłości (zegar pokazuje 0); po `lektor_koniec`
  dostaje nową wartość.
- `server.js` przekazuje silnikowi liczbę ekranów: `gra.ustawEkrany(n)`.
- Po wyborze kategorii faza trwa `CZASY.poWyborzeKategorii` = 4000 ms (było 2500).
- Nowa faza `zaczynamy` (`CZASY.zaczynamy` 4000 ms) między `lobby` a pierwszą `kategoria`; `runda` = `null`.

## Uzupełnienia po 008 (wiążące, zgodne wstecz)

**Przemowa zwycięzcy** (decyzja użytkownika 2026-12-15):
- Wejście w `koniec`: zwycięzcy = wszyscy z najwyższą liczbą punktów. Lektor: `LT.kwestiaZwyciezcy(imiona)` —
  „Wygrywa Ola!” / „Wygrywają Ola i Kuba!”. Przemowę pisze **jeden** autor: pierwszy zwycięzca online w kolejności
  tabeli (remis punktów → kolejność dołączenia). Żaden zwycięzca online → bez przemowy (lektor od razu: ogłoszenie + `koniec`).
- Okno: `CZASY.przemowa` = 10000 ms (skalowane `SZYBKO`); wiadomość przyjmowana jeszcze `CZASY.tolerancjaKlienta`
  po `doKiedy` (telefon wysyła z końcem czasu). TV `dalej` w `koniec` zamyka okno, ale najwcześniej 3 s (skalowane)
  po jego otwarciu — podwójna Spacja z finałowego `odkrycie` nie odbiera przemowy.
- Telefon → serwer: `{t:'przemowa', tekst}` — tylko autor, tylko raz, tylko w oknie. Tekst czyszczony
  (`Gra.oczyscPrzemowe`): znaki sterujące/niewidoczne → spacja, linki `http(s)://…` i `www.…` usunięte, białe znaki
  zwinięte, przycięcie do `MAX_PRZEMOWA` = 80 znaków (code pointy). Pusty po czyszczeniu = brak przemowy (`tekst: null`).
- Po przemowie (albo końcu okna) i po przeczytaniu ogłoszenia przez TV (`lektor_koniec`; bez TV od razu; najpóźniej
  `doKiedy + LIMIT_CZEKANIA_NA_LEKTORA`) lektor: `["<imię> mówi: <tekst>", wariant koniec]` (bez tekstu — sam wariant).
- Migawka: `stan.przemowa = { autor, zwyciezcy: [id], doKiedy, tekst|null, trwa }` przez **całą** fazę `koniec`
  (`trwa` = okno otwarte; po nim zostaje, żeby TV/telefony pokazywały treść), poza `koniec` i bez przemowy `null`.
  `ja.piszePrzemowe` (bool) = ten gracz ma teraz otwarte okno.

**Lektor na żywo** (zmienia „Bez imion graczy” z sekcji Lektor — tylko dla kwestii oznaczonych):
- Silnik oznacza kwestie spoza zbioru nagrań: `gra.lektor.naZywo: [bool]` równoległe do `kwestie` (tylko po stronie
  serwera, nie w migawce). Dziś: ogłoszenie zwycięzcy i przemowa.
- `scripts/lektor.js` eksportuje `nagrajTeraz(tekst, {limitMs=8000, katalog, sygnal}) → Promise<ścieżka|null>`: (014) ta
  sama WILGA (głos `zosia`), `SYN`/`FX`/`ENC` co nagrania, w jednym długo żyjącym procesie Pythona (model ładowany przy
  pierwszej kwestii, proces znika po 10 min bezczynności); nigdy nie odrzuca, nie blokuje pętli gry; plik
  `os.tmpdir()/bystrzak-lektor/<losowe 32 hex>.mp3`. WILGA niedostępna (`LEKTOR_WILGA_PY` niedziałający) → rezerwa
  Piper jak przed 014 (`LEKTOR_PY`), a bez niego `null`.
- Serwer syntezuje kwestie `naZywo` po zmianie `seq` i serwuje je **tylko** pod `/lektor/zywo-<hex>.mp3` (wyszukanie
  w mapie wydanych nazw, reszta 404). Sprząta swoje pliki przy powrocie do `lobby` (`nowa_gra`) i w `close()`;
  spóźnione wyniki z poprzedniej gry kasuje. `uruchom()` przyjmuje (do testów) `nagrajTeraz` (zamiennik syntezy)
  i `limitLektoraMs` (domyślnie 8000).
- Migawka TV: `stan.lektor.gotowe` (bool). `false` = synteza kwestii z bieżącego `seq` jeszcze trwa — TV nie zaczyna tej
  porcji, dopóki nie dostanie `gotowe: true` (najpóźniej po 8 s; wtedy `pliki[i] = null` → speechSynthesis).

**Ekrany z głosem** (poprawka po 006):
- TV rejestruje się `{t:'tv', glos: bool}`; po „Włącz ekran” wysyła ponownie `{t:'tv', glos:true}` (także po ponownym
  połączeniu). `gra.ustawEkrany(n)` liczy tylko ekrany z `glos`; `lektor_koniec` z ekranu bez `glos` jest ignorowany,
  a niewłączony TV go nie wysyła. Bez żadnego ekranu z głosem fazy nie czekają na lektora.

## Uzupełnienia po 007 (wiążące, zgodne wstecz)

> **Karty na ręce, rozdawanie i pole `karta` w `rzut` usunęło 012** (sekcja niżej), moment rzucania zmieniło 010. Aktualne są
> tu efekty, ich stałe, limit 2 na ofiarę oraz `stan.rzuty` i `ja.przeszkadzajki`.

**Przeszkadzajki** (decyzja użytkownika 2026-12-15, zad. 007):
- `konfig.PRZESZKADZAJKI` — `mgla` ☁️, `karuzela` 🎠, `lustro` 🪞, `slimak` 🐌, (020) `trzesienie` 🫨 (ataki) i `tarcza` 🛡️ (`obronna`);
  pola `ikona, nazwa, opis, waga` (waga = szansa w losowaniu, Tarcza jej nie ma). `MAX_PRZESZKADZAJEK_NA_CEL` 2.
- Atak: `cel` = id innego gracza (także offline), najwyżej 2 ataki na jeden cel w pytaniu (liczą się też zablokowane).
  Tarcza blokuje wszystkie ataki na tego gracza w tym pytaniu, także rzucone wcześniej. Atak w gracza z Tarczą jest przyjęty.
- Efekty (tylko na telefonie ofiary, w fazie `odpowiedz`): Mgła — nakładka rzednie przez `ms` (4 s); Karuzela — kafelki
  jeżdżą po okręgu co `ms` (1,2 s) z kolorem i kształtem, na klawiaturze `liczba` mieszają się cyfry; Lustro — teksty
  odpowiedzi / cyfry w lustrzanym odbiciu; Ślimak — przyciski budzą się po `ms` (2 s) od pokazania. `pokazano` telefon wysyła od razu (także przy ślimaku).
- Ślimak na serwerze: czas odpowiedzi ofiary = `max(czasMs, CZASY.slimak)` → zabiera bonus za szybkość, nie odpowiedź.
- Stałe: `CZASY.mgla` 4000, `CZASY.karuzela` 1200, `CZASY.slimak` 2000 (skalowane `SZYBKO`).
- Migawka: `stan.rzuty: [{od, cel, rodzaj,
  zablokowane}]` (bieżące pytanie, w fazach `ataki` (010)/`pytanie`/`odpowiedz`/`odkrycie`, inaczej `[]`; Tarcza = wpis z `cel = od`),
  `ja.przeszkadzajki: [{rodzaj, od, ms}]` — działające na mnie (bez zablokowanych), tylko
  w fazie `odpowiedz`; `ms` = czas efektu (null dla lustra).
- TV: ikony pułapek przy ofierze (zablokowane przekreślone) i złota tarcza.

**Telefon po własnym terminie** (poprawka po 006): gdy minie `ja.koniecOdpowiedzi` (albo własny pasek), kafelki/klawiatura
są przygaszone i nieklikalne, napis „Czas minął”; telefon nie wysyła już `odpowiedz`.

## Uzupełnienia po 010 (wiążące, zgodne wstecz)

> Karty, pas, czasy obu faz i lektora zmieniło 012 (sekcja niżej).

**Przeszkadzajki przed pytaniem** (decyzja użytkownika, zad. 010): każde pytanie poza finałem zaczyna się od
`przeszkadzajki`, potem `ataki`, dopiero potem `pytanie`. W obu nowych fazach `stan.pytanie` = `null`, a `pytanieNr`
to już numer nadchodzącego pytania.

- **`przeszkadzajki`**: gdy każdy gracz online zdecydował, kończy się po `CZASY.poDecyzjach` (1 s), ale nie ucina lektora
  w pół zdania. Offline nie blokuje. Nie należy do faz z pauzą 3,5 s po lektorze.
- **Tajność:** do końca fazy `stan.rzuty` = `[]` (dla wszystkich). Inni widzą tylko `gracze[].zdecydowal` (bool; poza tą
  fazą `false`).
- `ja.pelneCele: [id]` — gracze z kompletem ataków (niedostępni jako cel), bez wskazania atakujących; nigdy nie zawiera
  mnie, a po mojej decyzji jest puste.
- **`ataki`:** tylko gdy był rzut. Wpisy planszy liczy `konfig.wpisyAtakow(stan.rzuty)`: ataki w kolejności rzucania,
  potem Tarcze, które nic nie zablokowały. `stan.krokAtaku` (ms; poza fazą `null`) = odstęp między startami wpisów.
  TV odświeżony w trakcie liczy opóźnienia animacji od początku fazy (`koniecFazy − dlugoscFazy`).
- W `pytanie`/`odpowiedz` `rzut` i `tarcza` są odrzucane. TV pokazuje przy ofierze ikonę z małym awatarem atakującego.
- Lektor: `STALE.wyborPrzeszkadzajek` przy pierwszym wyborze w rundzie; przy kolejnych pusta porcja (nowe `seq`,
  `kwestie: []`), która ucisza poprzednią.

**Uczciwe punkty za `liczba`** (decyzja użytkownika, dodatek do 010):
- Reguła: `Gra.rozsadnie(odp, poprawna, jednostka)`, stałe `PUNKTY.liczbaTolerancjaLata` (5) i `liczbaTolerancjaProcent`
  (10). „lat” to długość, nie data, więc obowiązuje 10%. Odpowiedź poza tolerancją zeruje serię.
- Migawka: `pytanie.tolerancja` = `{lata: 5}` | `{procent: 10}` (`null` poza `liczba`) — telefon pisze z tego „Liczy się do
  5 lat różnicy”, bez progu w jednostkach, bo zdradzałby wartość. Dla `liczba` `odkrycie.wyniki[]` ma też `roznica`
  (`null` bez odpowiedzi), `wTolerancji` i `miejsce` (tylko wśród odpowiedzi w tolerancji, inaczej `null`).
- Teksty wspólne dla TV i telefonu: `konfig.powodLiczby(wynik, jednostka)`, `tekstRoznicy`, `odmienLata`.

## Uzupełnienia po 011 (wiążące)

**Pokoje** (decyzja użytkownika, zad. 011; zastępuje „jeden pokój na serwer”). Pokój = osobna instancja `Gra`. Silnik o pokojach
nie wie. Wdrożenie: `docs/HOSTING.md`. Stałe: `konfig.POKOJE` (nie skaluje ich `SZYBKO`).

- **Kod:** 4 znaki z `POKOJE.ALFABET` (bez 0/O/1/I/L), wielkość liter bez znaczenia (`konfig.oczyscKod`).
- **`POST /pokoj`** z nagłówkiem `X-Bystrzak` (blokuje tworzenie z obcych stron) → 201 `{kod, klucz}`; 429 limit na IP
  (tempo `NOWE_NA_IP` albo `OTWARTE_NA_IP` istniejących pokoi; przy drugim najpierw ustępuje własny pokój bez graczy, od
  minuty bez połączeń), 503 komplet pokoi, 403 brak nagłówka; błędy mają `{blad}` z tekstem do pokazania. Strona `/tv` woła to sama
  i zmienia adres na `/tv/<KOD>`. Samo pobranie `/tv` (podgląd linku, robot) pokoju nie tworzy.
- **Strony `/tv/<KOD>` i `/p/<KOD>` są takie same dla dobrego i złego kodu.** O pokoju mówi dopiero WebSocket.
- **Zamknięcie WebSocket** (`POKOJE.ZAMKNIECIE`): 4004 — nie ma pokoju albo wygasł (klient **nie** łączy się ponownie,
  pokazuje „Nie ma takiej gry”); 4013 — komplet połączeń w pokoju i 4029 — za dużo połączeń z tego adresu IP
  (`GNIAZD_NA_IP`, cały serwer) albo złych kodów, wtedy także przy dobrym kodzie; 4008 — gniazdo bez roli; 1001 — serwer
  się zamyka.
- **Ponawianie:** przerwa rośnie 0,5 s → 1 → 2 → 4 → 5 s, a po 4013/4029 do 30 s. Zeruje ją dopiero pierwsza migawka, nie
  otwarcie gniazda (odmowa przychodzi już po otwarciu). Wspólny kod: `BystrzakPokoj.przerwy()`.
- **Złe kody:** limit liczy **różne** kody z adresu IP; powtórka tego samego liczy się raz na minutę.
- **Gniazdo bez roli** (ani `dolacz`, ani `tv`) jest zamykane po `BEZ_ROLI_MS` z kodem 4008. Telefon z formularzem nie łączy
  się wtedy sam; robi to „Graj!” (albo powrót do karty).
- **Komplet a TV:** ponad limit (pokoju albo adresu IP) gniazdo trafia na `POCZEKALNIA.ms` do poczekalni: nie dostaje
  migawki i wchodzi tylko, gdy jego pierwsza wiadomość to `{t:'tv', klucz}` z dobrym kluczem. Inaczej 4013/4029.
- **Jedno gniazdo** tworzy najwyżej `GRACZY_NA_GNIAZDO` nowych graczy; powrót tokenem się nie liczy.
- **Rozsyłanie:** jedno gniazdo dostaje migawkę najwyżej co `ODSTEP_STANU_MS` (50 ms; w SZYBKO 10 ms). Pierwsza zmiana
  po przerwie idzie od razu, następne scalają się w jedną. Autor udanej akcji dostaje migawkę zawsze od razu. `tv` oraz
  `dolacz` bez zmian nie są rozsyłane. Czasy (`pokazano`, odpowiedź, `lektor_koniec`) liczą się od odebrania wiadomości.
- **Klucz TV:** 128 bitów, dostaje go tylko twórca, nigdy nie jest w adresie, HTML ani migawce. Po `{t:'tv', klucz}` serwer
  odsyła `{t:'ekran', steruje: bool}`. Ekran bez klucza to podgląd: migawki jak TV, ale bez `lektor.pliki`
  i `lektor.gotowe`, nie liczy się w `ustawEkrany`, a każda jego akcja dostaje `blad`. Podgląd jest niemy.
- **Migawka:** `stan.kod` (dokleja serwer), `stan.joinUrl` = `<adres>/p/<KOD>`.
- **`localStorage`:** `bystrzak.pokoje` = `{KOD: {t, token?, klucz?}}` (wpisy starsze niż 24 h są usuwane), wspólne
  `bystrzak.imie` i `bystrzak.awatar`. Obsługa: `public/pokoj.js` (`window.BystrzakPokoj`).
- **Sprzątanie:** 30 min bez połączenia (także podglądu) albo 6 h od utworzenia. Pokój, którego pętla rzuca błędem 20 razy
  z rzędu, jest zamykany; pozostałe grają dalej.
- **Limit wiadomości** na gniazdo: `POKOJE.WIADOMOSCI`; nadmiar jest odrzucany, uporczywy zamyka gniazdo.
- **Adres publiczny:** `PUBLIC_URL` → nagłówki żądania tworzącego pokój (tylko z `ZAUFANE_PROXY`) → LAN. `ZAUFANE_PROXY` =
  liczba proxy; adres klienta to wpis `X-Forwarded-For` o tym numerze od końca (port jest
  odcinany). Wartość inna niż liczba to błąd startu. Za proxy `/info.json` podaje adres publiczny (albo `null`), nie LAN.
- **Synteza na żywo:** jedna kolejka na serwer (`SYNTEZA_NARAZ` 2, zmienna `LEKTOR_NARAZ`). 8 s liczy się od wstawienia do
  kolejki. Zamknięcie pokoju i `nowa_gra` przerywają trwającą syntezę (`nagrajTeraz(tekst, {limitMs, sygnal})`).
- **Cache:** `/lektor/<16 hex>.mp3` — `immutable`; `/lektor/zywo-*` — `no-store`; reszta `no-cache`.
- **`uruchom()`** zwraca `{port, joinUrl, pokoje, nowyPokoj(), sprzataj(), close()}`, a z opcją `pokoj: true` (albo `{kod, klucz}`)
  także gotowy pokój: `{pokoj, gra, kod, klucz}`. Opcje do testów: `limity`, `teraz`.

## Uzupełnienia po 012 (wiążące)

**Losowe pułapki** (decyzja użytkownika, zad. 012; zastępuje karty na ręce z 007 i pas z 010). W interfejsie i lektorze mówimy
„pułapki”; w kodzie, fazach i polach zostaje `przeszkadzajki`.

- **`przeszkadzajki`** (`CZASY.przeszkadzajki` 8 s) jest przed każdym pytaniem poza finałem; pomijana, gdy online jest < 2 graczy.
  Każdy gracz podejmuje najwyżej jedną decyzję: `{t:'rzut', cel}` albo `{t:'tarcza'}`. Kto nic nie wybierze, nie rzuca.
  Gracz dołączający w trakcie też rzuca; faza czeka na jego decyzję, chyba że wszyscy już zdecydowali i biegnie ostatnia sekunda.
  Wynik rzutu (trafione albo Tarcza) telefon pokazuje dopiero w chwili uderzenia na TV (¾ `animacjaAtaku` od startu wpisu).
- **Losowanie** dzieje się dopiero przy wejściu w `ataki`, w kolejności rzutów (`_losujPulapke`, wagi z konfigu, wstrzykiwany
  rng): bez rodzaju, który już leci na tę ofiarę, i bez ostatniego wylosowanego przez tego rzucającego (pytania bez rzutu
  tego nie zerują, nowa gra tak). W fazie wyboru pułapka nie istnieje nawet na serwerze, więc nie ma czego podejrzeć.
- **Tarcza:** jedna na gracza na całą grę (`nowa_gra` oddaje). `gracze[].tarcza` (bool) = ma ją jeszcze; jawne, ale
  podniesiona w bieżącym wyborze do `ataki` nadal wygląda na niewykorzystaną. `ja.tarczaTeraz` (bool, tylko w fazie wyboru) =
  właśnie ją podnoszę. W `stan.rzuty` to nadal wpis `{rodzaj: 'tarcza', cel = od}`.
- `ja.rzut` = `{cel}` | `null` (tylko w fazie wyboru). Usunięte: `gracze[].karty`, `ja.karty`, `ja.pas`, `{t:'pas'}`, `MAX_KART`.
- **`ataki`:** wpisy startują co `stan.krokAtaku` (`CZASY.naAtak` 400 ms, gęściej przy wielu), każdy trwa `stan.animacjaAtaku`
  (2000 ms; poza fazą `null`): pierwsza połowa to losowanie (ikony z `konfig.ikonyLosowania`), druga lot i trafienie. Na końcu
  `CZASY.atakiCzytanie` (2600 ms). Razem 4,6–5,4 s przy 1–3 wpisach, najwyżej `CZASY.atakiMax` (8 s). Ten limit obowiązuje
  też czekanie na lektora (wyjątek od „po 006”): pauza 3,5 s po kwestii jest, o ile mieści się w 8 s.
- **Lektor:** `wyborPrzeszkadzajek` raz na rundę; na planszy najwyżej jedna kwestia: `tarcza` zawsze, gdy coś zablokowała, w
  przeciwnym razie `przeszkadzajki` raz na rundę. Poza tym pusta porcja.
- **Telefon:** przez 400 ms po każdej zmianie układu ekranu wyboru tapnięcia są ignorowane.

## Uzupełnienia po 013 (wiążące, zgodne wstecz)

**Rozbicie punktów.** `odkrycie.wyniki[]` ma nowe pole `rozbicie` (obiekt, zawsze obecny; UI nie musi go używać). Są w nim
tylko składniki, które dotyczą:

| pole | znaczenie |
|---|---|
| `baza` | `wybor`, poprawnie: `PUNKTY.wyborBaza` |
| `szybkosc` | `wybor`, poprawnie: `round(baza + szybkosc × pozostały / czasOdpowiedzi) − baza` |
| `miejsce` | `liczba` w tolerancji: `PUNKTY.liczbaMiejsca[miejsce − 1]` |
| `dokladnie` | `liczba` trafiona co do joty: `PUNKTY.liczbaDokladnie` |
| `seria` | bonus serii (od 2. poprawnej z rzędu) |
| `mnoznik` | mnożnik ostatniej rundy, gdy ≠ 1 |
| `podwojna` | `2`, gdy gracz użył jokera `podwojna` w tym pytaniu (także przy złej odpowiedzi) |
| `stawka` | finał: `+kwota` albo `−kwota` (inne pola wtedy nie występują) |

`punkty === Gra.sumaRozbicia(rozbicie)` = `stawka` w finale, inaczej `(baza + szybkosc + miejsce + dokladnie + seria) × mnoznik × podwojna`
(brak pola = 0, brak mnożnika = 1). Punktacja się nie zmieniła; brak odpowiedzi albo zła = `{}` (ewentualnie z mnożnikami).

**Log gry** (`serwer/logi.js`, opis i czytanie: `docs/HOSTING.md`). Silnik dostaje opcję `naZdarzenie(typ, dane)` i woła ją
przy przejściu fazy, wyborze kategorii, pytaniu, `pokazano`, odpowiedzi (przyjętej i odrzuconej, z powodem), planszy ataków,
jokerze, zakładzie, wynikach pytania i końcu gry; dane mają `nr` (= `nrWGrze`), gdy jest pytanie. Silnik dalej nie robi I/O,
a wyjątek z obserwatora jest połykany. Pokój dopisuje połączenia, graczy, każdą wiadomość od klienta (bez `klucz` i `token`)
z wynikiem `zmiana`/`blad` i błędy pętli/lektora. `uruchom({logi: {katalog, dni, maxBajtow}})` włącza zapis; bez opcji nie ma
pliku (testy). `node server.js` loguje domyślnie do `logi/` (`LOGI=0` wyłącza, `LOGI_DIR`, `LOGI_DNI`).
`Pokoj.podlacz(ws, nadmiar, ip)` — trzeci argument: adres klienta (w logu skrócony).

## Uzupełnienia po 015 (wiążące, zgodne wstecz)

**Podium najszybszych** (decyzja użytkownika, zad. 015). `odkrycie.podium` (nowe pole; poza finałem zawsze tablica,
w finale `null`) = wszystkie **poprawne** odpowiedzi od najlepszej:

| typ | wpis | kolejność i `miejsce` |
|---|---|---|
| `wybor` | `{ id, miejsce, czasMs }` | rosnąco po `czasMs` (ten sam czas, który liczy punkty, z `pokazano` i Ślimakiem); `miejsce` z dokładnością do 0,1 s (`konfig.dziesiate`), remis = to samo miejsce (1, 1, 3) |
| `liczba` | `{ id, miejsce, czasMs, odp, roznica }` | tylko odpowiedzi w tolerancji; `miejsce` = miejsce punktowe (`wyniki[].miejsce`); przy tej samej odległości szybszy stoi wyżej, ale z tym samym miejscem |

W obrębie remisu decyduje dokładny `czasMs`, potem kolejność odpowiedzi. Nikt nie trafił → `[]`. Silnik dokłada `podium` też
do zdarzenia `wyniki` w logu. Czas na ekranie: `konfig.tekstCzasu(ms)` → „1,4 s”.

- **TV:** w `odkrycie` panel po prawej („Najszybsi”, przy `liczba` „Najbliżej”): pierwsze trzy wpisy na stopniach
  (🥇/🥈/🥉 według `miejsce`), wchodzą od 3. do 1. w ciągu ~2,5 s, krótka fanfara, gdy ktoś ma `miejsce` 1. Pod spodem reszta
  poprawnych (`wybor`) w kolejności czasu; przy `liczba` lista obok pokazuje odpowiedzi spoza podium. Pusta lista = bez panelu.
- **Telefon:** na ekranie wyniku „🥈 2. najszybszy (1,8 s)” (`liczba`: „🥈 2. miejsce na podium”), a poza podium przy `wybor`
  „Twój czas: 4,2 s”.
- Lektor bez nowych kwestii.

> **Pułapkę Kleks usunęło 020** — zastąpiło ją Trzęsienie (sekcja „Uzupełnienia po 020”).

## Uzupełnienia po 020 (wiążące, zgodne wstecz)

**Pułapka Trzęsienie** (`konfig.PRZESZKADZAJKI.trzesienie`, 🫨, waga jak reszta; zastępuje Kleksa z 015). Losowana
i limitowana jak inne (max 2 na ofiarę, bez dwóch takich samych na ofierze, Tarcza blokuje). `ja.przeszkadzajki` ma
`{rodzaj:'trzesienie', od, ms}`, `ms` = `CZASY.trzesienie` (3 s, skalowane SZYBKO); serwer nic nie zmienia w punktacji.
Telefon ofiary w `odpowiedz`, przez `ms` od pokazania przycisków (przebudowa ekranu nie wydłuża trzęsienia):
- `wybor`: kafelki drżą i co ~0,7 s przeskakują o kilka–kilkanaście px (z lekkim obrotem); czasem kafelek odskakuje spod
  palca w chwili dotknięcia (najwyżej 2 razy na pytanie) — tapnięcie, które po odskoku nie trafia już w kafelek, nic nie
  wybiera. Trafienie liczy się normalnie, kliknięć nic nie blokuje.
- `liczba`: trzęsie się cała klawiatura (bez ucieczek), żeby dało się wpisać liczbę.
- Na starcie wibracja (`navigator.vibrate`); `prefers-reduced-motion` — tylko łagodne przesunięcia, bez drżenia i odskoków.

## Uzupełnienia po 016 (wiążące, zgodne wstecz)

**Kategoria obowiązkowa rundy 1 — USUNIĘTA w 023** (użytkownik: „kategoria świąteczna już nie musi być
obowiązkowa”). Pole zestawu `pierwszaKategoria` jest ignorowane (walidator go nie sprawdza i nie przenosi), migawka nie
ma już `runda.obowiazkowa`, zdarzenie logu `kategoria` — pola `obowiazkowa` (stare logi mogą je mieć). Bez śniegu
i czapki. „Święta” to zwykła kategoria w wyborze.

## Uzupełnienia po 017 (wiążące, zgodne wstecz)

**Awatary.** `konfig.AWATARY` ma ~40 emoji (m.in. 🐭); dawne 16 nadal na liście, więc zapamiętane w telefonach są ważne.

**Zmiana nicku i awatara w lobby:** `{t:'profil', imie?, awatar?}` od telefonu gracza. Przynajmniej jedno pole.
- Tylko w fazie `lobby` (także po `nowa_gra`); w innej fazie `blad` „…tylko przed startem gry”.
- `imie`: jak w `dolacz` (białe znaki zwinięte, przycięte do `MAX_IMIE`), puste → `blad`. **Nie może być zajęte** przez
  innego gracza (porównanie bez wielkości liter) → `blad` „To imię jest już zajęte.”. `dolacz` zostaje bez tej reguły.
- `awatar`: tylko z `konfig.AWATARY`, inaczej `blad`. Dwóch graczy może mieć ten sam awatar (jak w `dolacz`).
- Najpierw walidacja całości — błąd niczego nie zmienia. Id, token, kolor, VIP i punkty bez zmian.
- Silnik zgłasza zdarzenie `profil` `{ id, przed:{imie, awatar}, imie, awatar }` (log 013); migawka idzie do wszystkich.
- Telefon po przyjęciu zapisuje nowe imię i awatar w `localStorage` (`bystrzak.imie`, `bystrzak.awatar`), więc powrót z tokenem
  (`dolacz` niesie zapisane imię i awatar) zachowuje zmianę.
- **Telefon:** w lobby pod „Jesteś w grze!” nick + przycisk „Zmień ✏️” → ekran edycji (pole nicku, siatka awatarów, „Anuluj” /
  „Zapisz ✓”); przy `blad` edycja zostaje otwarta; po starcie gry znika. **TV:** karta gracza w lobby przy zmianie imienia
  lub awatara krótko błyska, awatar wskakuje z obrotem.

## Uzupełnienia po 019 (wiążące, zgodne wstecz)

**Pauza gry.** Nowe wiadomości (TV albo VIP = `stan.vip`; od innych graczy odrzucone z `blad`):

| od | wiadomość | znaczenie |
|---|---|---|
| TV, VIP | `{t:'pauza'}` | zatrzymuje grę; każda faza poza `lobby` i `koniec`; w trakcie odliczania — z powrotem do pauzy (ten sam `od`) |
| TV, VIP | `{t:'wznow'}` | startuje odliczanie 3-2-1 (`CZASY.odliczaniePauzy` 3000, skalowane `SZYBKO`); gra rusza po nim |

- Migawka: `stan.pauza = null | { kto: 'tv'|id, od, wznowienie: null|ms, odliczanie }` (ms serwera; `wznowienie` = koniec
  odliczania) oraz `stan.pauzaMs` (suma zakończonych pauz w tym pokoju). `stan.teraz` zostaje prawdziwym czasem serwera.
- **Zegar gry stoi** od `pauza.od` do końca odliczania: klienci liczą pozostały czas z `pauza.od` zamiast „teraz”
  (`koniecFazy`, `ja.koniecOdpowiedzi`), odliczanie 3-2-1 z prawdziwego czasu. Po odliczaniu serwer w jednym miejscu
  (`Gra._przesunCzas`) przesuwa o długość pauzy wszystkie znaczniki: `koniecFazy`, `koniecPlan`, `poczatekFazy`,
  `startOdpowiedzi`, `pokazano` graczy, `lektorKoniec`. Nowe pola czasowe silnika trzeba tam dopisać.
- W pauzie i w odliczaniu silnik przyjmuje tylko `pauza`/`wznow`, `pokazano` i `lektor_koniec` (oba z czasem `pauza.od`);
  `odpowiedz`, `rzut`, `tarcza`, `joker`, `zaklad`, `kategoria`, `dalej` — odrzucone. Rozłączenie gracza nic nie kończy.
- Telefon mierzy czas lokalnie: przyrost `stan.pauzaMs` dodaje do własnego startu (`pokazanie.t0`), więc `czasMs` jest bez
  pauzy. W pauzie nie wysyła `pokazano` (dopiero po wznowieniu). Zasłona zakrywa cały ekran (pytanie i odpowiedzi ukryte);
  VIP ma ⏸ w pasku i „▶ Gramy dalej” na zasłonie.
- TV: „⏸ Pauza” w prawym dolnym rogu (pasek podpowiedzi; nie zasłania zegara), klawisz `P` (i `Esc` poza pełnym
  ekranem); zasłona prawie nieprzezroczysta z rozmyciem, „kto zatrzymał”, odliczanie. Lektor: `Lektor.wstrzymaj()` /
  `Lektor.wznow()` — nagranie staje w miejscu, synteza przeglądarki powtarza bieżącą kwestię; Promise z `powiedz` czeka,
  więc `lektor_koniec` przychodzi po dokończeniu.
- Log (013): `pauza` `{kto, faza}` i `wznow` `{kto (kto wznowił), pauzowal, dlugosc (ms, z odliczaniem), faza}`.
- Pokój w pauzie nie wygasa szybciej: `PUSTY_MS` liczy tylko czas bez żadnego połączenia.

## Uzupełnienia po 018 (wiążące, zgodne wstecz)

**Mini-konkurencje między rundami** (decyzja użytkownika, zad. 018). Po rankingu rund 1…(rundy−1), gdy online ≥ 2:
`ranking` → `konkurencja` (zapowiedź, `CZASY.konkurencjaZapowiedz`, pauza po lektorze) → `konkurencja_gra` → `konkurencja_wynik`
(`CZASY.konkurencjaWynik`, pauza po lektorze) → `ranking` (`CZASY.rankingPoKonkurencji`, bez lektora) → `kategoria`.

- Rodzaje: `konfig.KONKURENCJE` (`refleks` ⚡, `uloz` 🔢, `wiekszosc` 👥: `ikona, nazwa, zasady`). Losowane bez powtórzeń w grze
  (potem od nowa, bez dwóch tych samych z rzędu); treść bez powtórzeń w pokoju. Bez treści danego rodzaju nie jest losowany.
- Treści: `pytania/konkurencje/*.json` — `{rodzaj:'uloz', zadania:[{polecenie, elementy[4] we właściwej kolejności, podpisy?[4]}]}`,
  `{rodzaj:'wiekszosc', pytania:[{pytanie, opcje[2–4]}]}`; walidacja `shared/konkurencje.js` i `scripts/sprawdz-pytania.js`.
  `uruchom({konkurencje})` (treści albo `false`), `new Gra({konkurencje})` (brak = wyłączone). Zestaw: `"konkurencje": false` wyłącza.
- Punkty: miejsca 1–3 → `PUNKTY.konkurencja` [300, 200, 100] (remis = to samo miejsce), bez mnożnika i jokerów; falstart
  `PUNKTY.falstart` (−100). Rozbicie: `{konkurencja}` albo `{falstart}` (`Gra.sumaRozbicia` je zna).
- **Refleks:** `konkurencja_gra` dwa razy: `etap:'czekaj'` (losowo `refleksCzekajMin…Max`; w migawce `koniecFazy: null`,
  `dlugoscFazy: 0`), potem `etap:'teraz'` (`refleksOkno`). Miejsca po czasie (ms). Falstart: tapnięcie w `czekaj` albo z `zielone:false`.
- **Ułóż:** `CZASY.uloz`; elementy pomieszane (nigdy ułożone), permutacja tajna do wyniku. Miejsca: więcej na swoim miejscu, potem
  czas (0,1 s); 0 trafionych = bez miejsca. **Jak większość:** `CZASY.wiekszosc`; wygrywają opcje z największą liczbą głosów
  (remis = wszystkie), miejsca po czasie (0,1 s).
- Czas jak w 006: te same `startOdpowiedzi`, `czasOdpowiedzi`, `pokazano`, `pokazanoMax`, `tolerancjaKlienta`. Koniec wcześniej, gdy
  wszyscy online zagrali (albo minął im termin); offline nie blokuje.
- Telefon → serwer: `{t:'konkurencja', k: konkurencja.nr, pokazano:true}`, `{…, tap:true, zielone, czasMs?}`,
  `{…, kolejnosc:[4 numery pokazanych], czasMs?}`, `{…, nr, czasMs?}`.
- Migawka: `stan.konkurencja = {nr, rodzaj, ikona, nazwa, zasady, etap: zapowiedz|czekaj|teraz|gra|wynik, polecenie, elementy,
  pytanie, opcje, czas, wynik}` (treść od startu gry; poza fazami `null`); `wynik = {podium:[{id, miejsce, czasMs, punkty, trafione?}],
  wyniki:[{id, odp, czasMs, falstart, miejsce, punkty, rozbicie, trafione?}], rozklad, zwycieskie, ulozenie:{elementy, podpisy, pokazane}}`.
  `ja.konkurencja = {zagrane, falstart, odp, czasMs, pokazano, koniec}`; `gracze[].odpowiedzial` = zagrał. `runda` jest ustawiona.
- Lektor: `STALE.konkurencjaRefleks|Uloz|Wiekszosc` (zapowiedź), `konkurencjaWynik`; na starcie gry `LT.kwestiaKonkurencji`
  (polecenie Ułóż / pytanie); `LT.kwestieKonkurencji(tresci)` nagrywa `scripts/lektor.js` zawsze razem z zestawami.
- Log: `konkurencja`, `konkurencja_pokazano`, `konkurencja_akcja`, `konkurencja_wyniki` (z rozbiciem); `npm run logi` je pokazuje.

## Uzupełnienia po 021 (wiążące, zgodne wstecz)

**Runda graczy** (decyzja użytkownika, zad. 021): gracze wpisują tematy, AI robi z nich pytania, przedostatnia runda
jest z tych pytań. Bez AI na serwerze gra działa jak dotąd.

- **Telefon → serwer:** `{t:'temat', tekst}`. Tekst czyszczony jak przemowa (`Gra.oczyscTemat`: sterujące, linki, `<` `>`),
  do `MAX_TEMAT` = 40 znaków. Przyjmowany, gdy `stan.ai.zbieranie`: AI włączone, gra ma ≥ 3 rundy, od `zaczynamy` do końca
  ostatniej fazy przed rundą graczy (przy 3 rundach: przez rundę 1, jej ranking i konkurencję z 018), nie w pauzie. Jeden temat na gracza;
  nowy dopiero po `odrzucony`/`blad`, najwyżej `TEMATY_PROB_NA_GRACZA` (3) prób na grę. Odmowa → `blad` z tekstem.
- **Migawka:** `stan.ai = { wlaczone, zbieranie }` (zawsze); `ja.temat = { tekst, stan, mozeZnowu } | null`, `stan`:
  `czeka` | `gotowe` | `odrzucony` (temat nieodpowiedni albo pytanie nie przeszło weryfikacji — „Wybierz inny temat”) |
  `blad` (API/timeout) | `spoznione` (nie zdążyło przed rundą graczy) | `pominiety` (nie wylosowany). Treść
  wygenerowanego pytania nie trafia do klientów przed jego fazą `pytanie`.
- **Silnik** (bez I/O): `wezNoweTematy()` → `[{nr, id, tekst}]` (serwer generuje), `wynikTematu(nr, {stan:'gotowe', pytanie}
  | {stan:'odrzucony'|'blad', powod})`, `ustawAI(bool)`; opcja konstruktora `ai` (domyślnie false). `nr` tematu rośnie
  przez całe życie pokoju — wynik sprzed `nowa_gra` nic nie zmienia. Pytanie z AI dostaje `nr` = `ai-<nr tematu>`,
  `kategoria` = temat gracza, przechodzi przez `normalizujPytanie` i tasowanie odpowiedzi.
- **Runda graczy** = runda `plan.rundy − 1`, gdy `plan.rundy ≥ 3`. Przy wejściu: tematy `czeka` → `spoznione`; gdy ≥ 2
  `gotowe` — losowo najwyżej `naRunde + RUNDA_GRACZY_NADMIAR` (6) pytań w losowej kolejności (reszta `pominiety`), faza
  `kategoria` bez wyboru: `kategoria = {wybierajacy:null, opcje:['Runda graczy'], wybrana:0}`, czas `poWyborzeKategorii`,
  `{t:'kategoria'}` odrzucane; `runda.graczy = true` i `runda.tematy = [{id, imie, awatar, tekst}]` (tylko w tej rundzie),
  `pytanWRundzie` = liczba tych pytań. Pula zestawu zostaje nietknięta. Mniej niż 2 gotowe → zwykły wybór, a gotowe pytanie
  dochodzi na koniec tej rundy. Mnożnik i punktacja bez zmian; autor tematu też odpowiada.
- `runda.graczy` (bool) jest zawsze w `runda`; `pytanie.temat = {id, imie, awatar, tekst} | null`.
- **Lektor:** zapowiedź `LT.RUNDA_GRACZY` (poza `STALE`) oraz treść, odkrycie i ciekawostka pytania z AI są oznaczone
  `naZywo`. Serwer syntezuje je w tle zaraz po wygenerowaniu pytania (`nagrajTeraz`, limit 120 s), więc w rundzie zwykle
  są gotowe; kwestia `naZywo`, która ma nagranie z manifestu (np. „To prawda!”), gra nagranie.
- **AI** (`serwer/ai.js`, SDK `@anthropic-ai/sdk`): `stworzAI({klient, sdk?, naraz=3})` → `{wlaczone, generuj(temat,
  {sygnal}), wylacz()}`; `zEnv()` → generator albo `null` (`BYSTRZAK_AI=0`, albo brak `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN`
  bez `BYSTRZAK_AI=1`). `client.beta.messages.create`, model `claude-opus-5-5`, `output_config: {effort:'low', format:
  json_schema}`, `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`, timeout 60 s, `maxRetries: 1`; temat
  tylko w wiadomości użytkownika, w `<temat>` (bez `<` `>`). Sprawdza `stop_reason` (`refusal` → odrzucony, `max_tokens` →
  nieudana próba), walidacja (`sprawdz` + 4 odpowiedzi, długości 140/40/200, bez `liczba`), weryfikacja na ślepo;
  (odpowiedzi w losowej kolejności); niezgodność → jedna ponowna generacja, potem `odrzucony`. 401/403, a także inny trwały
  błąd (4xx poza 408/429), zanim jakiekolwiek wywołanie się udało → `wylacz()` (cały serwer, do restartu); sieć, timeout,
  429 i 5xx nie wyłączają. Kwestia syntezowana w tle, która nie zdążyła, po `limitLektoraMs` przechodzi na głos przeglądarki.
- **Serwer:** `uruchom({ai})` — generator tylko z opcji (testy nigdy nie wołają API); `node server.js` bierze `zEnv()`.
- **Log (013):** zdarzenia silnika `temat` `{id, tekst, proba, temat}`, `temat_wynik`; pokój: `temat_start`, `temat_ai`
  `{temat, id, tekst, stan, powod, ms, proby, wywolania, usage, kosztUsd, weryfikacja}`, `ai_wylaczone`. Zdarzenie
  `pytanie` ma `ai` i `temat`, `kategoria` ma `graczy`.
- **Telefon:** dok na dole ekranu poza `#ekran` (wpisany tekst przeżywa zmianę ekranu), tylko gdy gracz czeka (zaczynamy,
  ataki, odkrycie, ranking, kategoria bez wyboru, po swojej odpowiedzi): „💡 Wymyśl temat pytania” → arkusz z polem
  (40 znaków) „Wyślij ✓” / „Nie teraz” (chowa zaproszenie do końca gry), potem status tematu. **TV/telefon:** plansza
  „Runda graczy!” 🎤 z tematami, przy pytaniu „Temat od: 🐭 Ola”.

## Uzupełnienia po 022 (wiążące, zgodne wstecz)

**Dwie nowe konkurencje w puli 018** (decyzja użytkownika): `kto` 🕵️ „Kto to napisał?” i `zapamietaj` 🧠 „Zapamiętaj”.
Ten sam przebieg faz co w 018; `konkurencja_gra` przechodzi przez kilka **etapów** (każdy z własnym `koniecFazy`).

- `KONKURENCJE[rodzaj]` dostaje flagi: `minGraczy` (kto: 3 online, inaczej nie jest losowany), `bezTresci` (zapamietaj:
  nie potrzebuje pliku treści), `punktyZaMiejsca` (zapamietaj; refleks/uloz/wiekszosc też — miejsca 1–3 → 300/200/100).
  `konkurencje.dostepneRodzaje(tresci, online)` uwzględnia obie. Nowe `CZASY`: `ktoPisz` 25 s, `ktoTypuj` 10 s, `ktoOdslona` 5 s,
  `zapamietajPatrz` 3 s, `zapamietajPytanie` 8 s, `zapamietajOdslona` 4 s. `ZAPAMIETAJ = {tur:2, siatka:6, opcji:4, emoji:[~60]}`,
  `MAX_KTO` 60 znaków, `KTO_KART` 5.
- **Kto:** etapy `pisz` (koniec zdania, max 60 znaków, jedno wysłanie albo pominięcie; `<>` → spacja, przycięty) → dla każdej
  karty `typuj` → `odslona`. Karty = losowe wpisy z tekstem, najwyżej `KTO_KART`; 0 wpisów → od razu `konkurencja_wynik`.
  Kandydaci = wszyscy gracze z końca pisania; siebie nie można wskazać. **Punkty:** zgadujący `PUNKTY.ktoTrafienie` (+100) za
  trafienie; **autor `PUNKTY.ktoAutor` (+50) za każdego, kto go poprawnie rozpoznał**. Rozbicie `{trafienia, autor}`
  (`Gra.sumaRozbicia` je zna). Podium (`punktyZaMiejsca` false) tylko pokazuje najlepszych (`punkty` = suma), bez dodatkowych punktów.
  Autor karty też „typuje” (dowolną osobę) jako zmyłka: `odp.udawane: true`, bez punktów, nie liczy się do `typy` — żeby lista
  gotowych na TV nie zdradzała autora.
- **Zapamiętaj:** `ZAPAMIETAJ.tur` tur, każda: `patrz` (siatka 6 emoji tylko na TV) → `pytanie` (4 opcje na telefonie: tura 1
  losowo „Którego NIE było?” albo „Co było na polu N?”, tura 2 drugi typ) → `odslona`. Ranking: trafienia, potem suma czasów
  trafionych odpowiedzi (0,1 s); 0 trafień = bez miejsca; podium 300/200/100.
- **Krok:** `stan.konkurencja.krok` rośnie przy każdym oknie odpowiedzi; telefon dokleja `krok` do `pokazano` i akcji, serwer
  odrzuca niezgodny (spóźniona akcja z poprzedniej karty/tury). Brak `krok` = bez sprawdzania (zgodność z 018).
- Telefon → serwer: `{t:'konkurencja', k, krok, tekst}` albo `{…, pomin:true}` (pisz), `{…, na:id}` (typuj), `{…, nr, czasMs?}`
  (pytanie Zapamiętaj).
- Migawka `stan.konkurencja` dodatkowo: `krok`, `punktyZaMiejsca`, `zdanie` (kto), `karta {nr, z, tekst, autor, typy:[{id, na,
  trafil}]}` (`autor`/`typy` = `null` w `typuj`), `kandydaci` (id), `tura {nr, z, typ:'nie'|'pozycja', pozycja, siatka, opcje,
  dobra, odpowiedzi:[{id, odp, dobrze, czasMs}]}` — siatka tylko w `patrz`/`odslona`, `typ`/`opcje` od `pytanie`, `dobra`
  i `odpowiedzi` tylko w `odslona` (indeks dobrej opcji to `dobra`, nie `poprawna` — ten klucz w migawce jest tylko w odkryciu). `wynik.karty` (wszystkie karty z autorami), `wynik.tury` (siatka, typ, pozycja, opcje,
  dobra); `podium[]`/`wyniki[]` mają `trafione`, a kto też `rozpoznali`. `ja.konkurencja`: `mojaKarta` (tylko autor, w
  `typuj`/`odslona`), `mojTekst`, `napisane`.
- Pauza (019) działa w każdym etapie (przesuwa te same znaczniki czasu).
- Treść: `pytania/konkurencje/kto.json` — `{rodzaj:'kto', zdania:[początek zdania ≤60 znaków, kończy się „…”]}`.
- Lektor: `STALE.konkurencjaKto|konkurencjaZapamietaj` (zapowiedź), `ktoTypuj`, `zapamietajPatrz`; `LT.kwestiaZapamietaj(typ,
  pozycja)` (w `wszystkieStale()`); `kwestiaKonkurencji('kto', {zdanie})` czyta początek zdania. **Teksty graczy nigdy nie są czytane.**
- Log: `kto_karty` (karty z autorami), `zapamietaj_tura`; `konkurencja_wyniki` ma `karty`/`tury`; `npm run logi` je pokazuje.
