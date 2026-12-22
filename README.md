# Bystrzak

Imprezowy quiz na kanapę: pytania na telewizorze, gracze odpowiadają telefonami (QR → imię → grasz),
prowadzi lektor. Działa lokalnie w domowej sieci, bez kont i chmury, albo na serwerze w internecie
([`docs/HOSTING.md`](docs/HOSTING.md)). Wizja: [`WIZJA.md`](WIZJA.md),
architektura i protokół: [`docs/PROTOKOL.md`](docs/PROTOKOL.md).

## Start

Wymagany Node 22+.

```sh
npm install
npm start                         # zestaw przykładowy (pytania/przyklad.json), port 3300
npm start -- pytania/moj.json     # własny zestaw (albo: node server.js pytania/moj.json)
```

Serwer wypisze dwa adresy:

- **📺 TV** — `http://localhost:3300/tv`: otwórz w przeglądarce na komputerze podłączonym do telewizora, kliknij
  „Włącz ekran” (odblokowuje dźwięk) i naciśnij **F** (pełny ekran). Każde otwarcie `/tv` tworzy nową grę z własnym
  kodem (`/tv/KOD`); odświeżenie strony wraca do tej samej.
- **📱 Telefony** — zeskanuj QR z ekranu albo wejdź na adres w sieci LAN i wpisz 4-znakowy kod gry. Telefony muszą być
  w tej samej sieci Wi-Fi.

Na jednym serwerze może trwać kilka gier naraz. Grą steruje tylko ekran, który ją stworzył; `/tv/KOD` otwarte w innej
przeglądarce to podgląd. Pusta gra znika po 30 minutach, każda najpóźniej po 6 godzinach.

Zmienne środowiskowe: `PORT` (domyślnie 3300), `PYTANIA` (plik zestawu), `PUBLIC_URL` (adres w QR, gdy automatyczny
jest zły, np. `PUBLIC_URL=http://192.168.1.20:3300/`), `ZAUFANE_PROXY=1` (za proxy albo tunelem typu ngrok),
`SZYBKO=1` (czasy ~10× krótsze — do testów).

## Jak się gra

Lobby (kod QR, lista graczy) → 3 rundy po 4 pytania → ranking po każdej rundzie → runda 3 za podwójne punkty →
finał „Zakład” → podium. Przed każdą rundą wylosowany gracz wybiera kategorię z trzech.

- Szybciej = więcej punktów (500–1000), seria poprawnych odpowiedzi daje bonus. Po każdym pytaniu telewizor pokazuje
  podium trzech najszybszych poprawnych odpowiedzi (🥇🥈🥉 z czasem), a telefon — twoje miejsce albo czas.
- Pytania liczbowe: wygrywa najbliższy wynik, trafienie w punkt daje premię.
- Jokery (każdy raz na grę): **×2** — podwaja punkty za pytanie; **50/50** — usuwa dwie błędne odpowiedzi.
- **Pułapki:** przed każdym pytaniem (poza finałem) wskazujesz na telefonie ofiarę, a gra losuje, co poleci: Mgła,
  Karuzela, Lustro, Ślimak albo Trzęsienie (przez 3 s kafelki trzęsą się i uciekają spod palca). Zamiast rzutu możesz raz na grę podnieść **Tarczę**, która blokuje wszystko w tym pytaniu.
  Telewizor pokazuje potem, kto kogo atakuje.
- Finał: każdy stawia część swoich punktów — dobra odpowiedź dodaje stawkę, zła ją odejmuje.
- Grę zaczyna przycisk na TV albo pierwszy gracz (VIP) na telefonie. Można dołączyć w trakcie.
- Telefon zasnął albo zgubił Wi-Fi? Wróci do gry sam (token w przeglądarce).

## Sterowanie na TV

| Klawisz | Działanie |
|---|---|
| Spacja / Enter | dalej (pomija czekanie w bieżącej fazie; w lobby — start) |
| M | wycisz / włącz dźwięk |
| F | pełny ekran |

Po zakończeniu gry TV może zacząć **nową grę** z tymi samymi osobami (punkty od zera).

## Własne pytania

Zestaw to jeden plik JSON w `pytania/`. Najprościej wygenerować go z AI gotowym promptem —
instrukcja i prompt: [`pytania/PROMPT.md`](pytania/PROMPT.md). W skrócie:

```sh
npm run sprawdz -- pytania/moj.json   # walidator: błędy po polsku z numerem pytania
npm run lektor -- pytania/moj.json    # nagranie kwestii lektora (WILGA)
npm start -- pytania/moj.json
```

## Lektor

Kwestie prowadzącego (stałe + treść pytań, odkrycia i ciekawostki z zestawu) są nagrane z góry lokalnym TTS
**WILGA** ([lion-ai/wilga](https://huggingface.co/lion-ai/wilga), głos `zosia`) i grane na TV. **Licencja WILGI:
CC BY-NC 4.0 — tylko niekomercyjnie** (Bystrzak jest projektem niekomercyjnym). Oba zestawy mają nagrania w repo
(`public/lektor/*.mp3`, manifest `lektor/manifest.json`). Nowy zestaw = jedno polecenie:

```sh
npm run lektor -- pytania/moj.json   # nagrywa tylko brakujące kwestie (bez plików: wszystkie pytania/*.json)
npm run lektor -- --check pytania/moj.json   # kod 1, gdy czegoś brakuje
npm run lektor -- --plan pytania/moj.json    # tylko pokaż, co i jak zostanie przeczytane
npm run lektor -- --sprzataj                 # usuń nagrania nieużywane przez żaden zestaw w pytania/
npm run lektor -- --all pytania/moj.json     # nagraj od nowa
```

- Wymagania (jednorazowo): `pip3 install --user wilga==0.3.0` (Python 3.9+, model ok. 24 MB pobiera się sam przy
  pierwszym użyciu) i `ffmpeg` (`brew install ffmpeg`). Python skrypt szuka sam (na Macu najpierw interpreter
  z CommandLineTools, bo shim `/usr/bin/python3` bywa zepsuty); inny: `LEKTOR_WILGA_PY`. Model z dysku zamiast cache
  huggingface: `LEKTOR_WILGA_MODEL=<katalog z model.onnx i config.json>`. ffmpeg: `LEKTOR_FFMPEG`.
- Czysty głos: bez zmiany wysokości i pogłosu; skrypt przycina ciszę, wyrównuje głośność i ogranicza szczyty.
- Imię zwycięzcy i przemowę WILGA czyta na żywo (jeden proces Pythona na serwer, ok. 0,1–0,3 s na kwestię). Bez WILGI
  serwer próbuje Pipera (`LEKTOR_PY`, `LEKTOR_CACHE`, jak przed zad. 014), a bez niego TV czyta głosem przeglądarki.
- Kwestii bez nagrania TV czyta głosem przeglądarki (pl-PL); serwer ostrzega o brakach przy starcie.
- Manifest (tekst → plik) zostaje na serwerze — nazwy mp3 są solone, żeby z ekranu nie dało się podejrzeć odpowiedzi.
- Liczby, daty, lata, jednostki i skróty (p.n.e., tys., mln) WILGA czyta sama z odmianą. Skrypt poprawia tylko zakresy
  („38–45” → „38 do 45”, „w latach 1919–1924” → „w latach od 1919 do 1924”), „p.n.e.” w środku zdania i jednostkę po
  „mln/tys.”. Podgląd: `npm run lektor -- --tekst pytania/moj.json`.

## Dla programistów

```sh
npm test            # node:test — silnik, walidator, serwer i pokoje (prawdziwy WebSocket, SZYBKO)
npm run e2e         # pełna gra w Chrome z drugim pokojem obok, potem zachowanie stron przy limitach i wygasłej grze
node scripts/zrzuty-pokoje.js [katalog]   # zrzuty strony startowej, lobby, podglądu i złego kodu
```

- `server.js` — HTTP, WebSocket i lista pokoi (`uruchom({ port, plik, szybko, pokoj: true })` do testów);
  `serwer/` — pokój, limity, kolejka syntezy.
- `shared/silnik.js` — czysta maszyna stanów gry (zegar i losowanie wstrzykiwane).
- `shared/konfig.js` — czasy, punktacja, awatary, kolory (działa też jako `<script src="/shared/konfig.js">`).
- `shared/pytania.js` — walidacja i normalizacja zestawu; `shared/lektor-teksty.js` — wszystkie kwestie lektora.
- `public/` — strona startowa, ekrany TV i telefonu, `public/pokoj.js` — kod, token i klucz pokoju w przeglądarce, `public/lektor.js` — odtwarzanie lektora.
