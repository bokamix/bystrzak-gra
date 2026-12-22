# Bystrzak na serwerze w internecie

Jeden kontener obsługuje wiele gier naraz. Każda gra to pokój z 4-znakowym kodem. Nadaje się każdy hosting, który
uruchamia obraz Dockera i przepuszcza WebSocket.

> **Obraz nie był jeszcze budowany** (zad. 011 i 014: demon Dockera nie działał). Pierwsze `docker build` jest więc
> testem: na końcu samo sprawdza sumy modelu WILGI i nagrywa próbne zdanie, a przy błędzie się przerywa.

> **Licencja lektora: WILGA (lion-ai/wilga) jest na CC BY-NC 4.0 — tylko do użytku niekomercyjnego.** Dotyczy to
> modelu w obrazie i nagrań w `public/lektor/`. Bystrzak jest projektem niekomercyjnym (decyzja z 2026-12-19); przed
> jakimkolwiek użyciem komercyjnym trzeba zmienić lektora (np. z powrotem na Pipera, CC0).

## Uruchomienie

```sh
docker build -t bystrzak .
docker run -d --name bystrzak --restart unless-stopped -p 3300:3300 -v bystrzak-logi:/data/logi \
  -e PUBLIC_URL=https://gra.example.com/ -e ZAUFANE_PROXY=1 -e PYTANIA=pytania/wielki.json bystrzak
curl http://localhost:3300/zdrowie      # {"ok":true,"pokoje":0}
```

Przed kontenerem stoi proxy z HTTPS (hosting zwykle ma własne).

## Wymagania hostingu

- **Dokładnie jedna instancja.** Gry są w pamięci: druga instancja nie zna pokoi pierwszej. Wyłącz autoskalowanie
  i usypianie przy braku ruchu.
- **Restart albo wdrożenie kończy trwające gry.** Gracze zobaczą „Ta gra już się skończyła”. Wdrażaj, gdy
  `/zdrowie` pokazuje 0 pokoi.
- **WebSocket** na `/ws`, z limitem bezczynności proxy powyżej 10 s (serwer pinguje co 10 s).
- **RAM: 1 GB**, a przy `LEKTOR_NARAZ=1` powinno wystarczyć 512 MB. Dysk: `/tmp` (lektor na żywo) i log gier w
  `/data/logi` (wolumen, patrz „Logi gier”).
- Sprawdzanie stanu: `GET /zdrowie` → 200.

## Zmienne

| Zmienna | Kiedy | Znaczenie |
|---|---|---|
| `PUBLIC_URL` | zalecana | adres gry w QR i na TV, np. `https://gra.example.com/` |
| `ZAUFANE_PROXY` | za proxy **wymagana** | liczba proxy przed serwerem, zwykle `1`. Bez niej wszyscy gracze mają dla limitów ten sam adres, więc cały serwer zmieści tylko 100 połączeń. Wartość inna niż liczba (np. `true`) zatrzymuje start |
| `PORT` | gdy hosting narzuca | domyślnie 3300 |
| `PYTANIA` | opcjonalna | zestaw; `pytania/przyklad.json` (domyślny) albo `pytania/wielki.json` (oba mają nagrania) |
| `LEKTOR_NARAZ` | mało RAM | ile syntez naraz na cały serwer, domyślnie 2 |
| `LOGI_DIR` | opcjonalna | katalog logu gier; lokalnie `logi/` w repo, w obrazie `/data/logi` |
| `LOGI_DNI` | opcjonalna | ile dni trzymać pliki logu, domyślnie 14 |
| `LOGI` | opcjonalna | `0` wyłącza log gier |
| `COMMIT` | opcjonalna | skrót commitu do logu startu (w obrazie nie ma gita) |
| `ANTHROPIC_API_KEY` | dla rundy graczy | (021) klucz Claude API; bez niego runda graczy jest wyłączona (telefony nie pokazują pola tematu). Nigdy w repo ani w logach |
| `BYSTRZAK_AI` | opcjonalna | `0` wyłącza rundę graczy mimo klucza; `1` włącza ją bez `ANTHROPIC_API_KEY` — klient bierze wtedy profil z `ant auth login` |

**Runda graczy (021).** Gracze w rundzie 1 wpisują temat, serwer w tle robi z niego pytanie przez Claude API (model
`claude-opus-5-5`, effort `low`, structured outputs, potem osobne wywołanie weryfikujące na ślepo). Orientacyjny koszt:
temat = 2 wywołania (przy niezgodności weryfikacji 4), łącznie zwykle ~2–4 tys. tokenów wejścia i ~1–3 tys. wyjścia,
czyli ok. **0,03–0,08 USD za temat** (cennik $4 / $20 za 1 mln tokenów); gra z 8 graczami ≈ 0,3–0,6 USD. Dokładne
zużycie i koszt każdego tematu są w logu (`temat_ai`: `usage`, `kosztUsd`). Na serwer najwyżej 3 tematy naraz, każdy gracz
ma najwyżej 3 próby na grę. Zły klucz (401/403) wyłącza funkcję do restartu serwera. Wzór: `.env.example`.

- **Bez `PUBLIC_URL`**, ale z `ZAUFANE_PROXY`, adres bierze się z nagłówków `X-Forwarded-Proto` i `X-Forwarded-Host`
  (albo `Host`) żądania, które tworzy pokój.
- **Nie ustawiaj `ZAUFANE_PROXY`, gdy serwer stoi w internecie bez proxy:** każdy mógłby wtedy podać zmyślony adres
  i ominąć limity. Przy dwóch proxy (np. CDN przed hostingiem) ustaw `2`.

Tunel do szybkich testów, np. ngrok: `ZAUFANE_PROXY=1 npm start`, wtedy QR ma od razu adres tunelu.

## Limity

Stałe w `shared/konfig.js` (`POKOJE`): 50 pokoi, 60 połączeń w pokoju. Z jednego adresu IP: 100 połączeń naraz na
cały serwer, 10 otwartych gier, 10 nowych gier na 10 minut i 60 różnych złych kodów na minutę. Pokój znika po 30 minutach
bez połączeń i najpóźniej po 6 godzinach. Gdy impreza za jednym routerem ma ponad 100 urządzeń, zwiększ `GNIAZD_NA_IP`.

Pomiar na Macu, jeden zalewany pokój (60 połączeń po 50 wiadomości/s przez 10 s):

| | przed scalaniem | po |
|---|---|---|
| obciążenie rdzenia | 100% | 21–24% |
| wysyłane dane | ok. 200 MB/s | 5–7 MB/s |
| odpowiedź w sąsiednim pokoju, najdłużej | brak przez całe 10 s | 9 ms |

## Logi gier

Serwer zapisuje pełny przebieg każdej gry, żeby dało się odtworzyć np. „czemu ktoś, kto odpowiedział później, dostał więcej
punktów”.

- **Gdzie:** `LOGI_DIR/RRRR-MM-DD.jsonl`, jeden plik na dzień (data lokalna serwera). Lokalnie `logi/` w repo (w `.gitignore`),
  w obrazie `/data/logi`. Podłącz wolumen, inaczej log znika z kontenerem:
  `docker run … -v bystrzak-logi:/data/logi bystrzak`. Pliki starsze niż `LOGI_DNI` (14) są usuwane przy starcie i raz na dobę.
  Plik dzienny ma limit 200 MB, potem do północy tylko ostrzeżenie na konsoli. Błąd zapisu nie zatrzymuje gry.
- **Format:** jedna linia JSON = jedno zdarzenie `{ts, pokoj?, nr?, typ, …}`; `nr` = numer pytania w grze. Uwaga: zdarzenia
  przed pytaniem (`kategoria`, `rzut`, `ataki`, faza `przeszkadzajki`, ranking) niosą jeszcze `nr` poprzedniego pytania;
  pułapki danego pytania są w jego zdarzeniu `wyniki` (`pulapki`). Najważniejsze typy:
  `start_serwera` (wersja, commit, zmienne bez sekretów), `pokoj_utworzony`/`pokoj_zamkniety` (powód), `polaczenie`,
  `gracz_dolaczyl`/`gracz_wrocil`/`gracz_rozlaczony`, `ekran`, `wiadomosc` (każda wiadomość od klienta z wynikiem),
  `faza` (z, do, ile trwała), `kategoria`, `pytanie` (z poprawną odpowiedzią), `ataki` (wylosowane pułapki), `pokazano`,
  `odpowiedz`, `joker`, `zaklad`, `wyniki` (rozbicie punktów każdego gracza), `koniec_gry` (ranking), `blad_petli`,
  `blad_lektora`, `blad_serwera`.
- **Czasy w `odpowiedz` i `wyniki`** (ms, względem startu fazy odpowiedzi na serwerze): `odebrano` — kiedy serwer dostał
  odpowiedź; `startGracza` — własny start gracza (`pokazano`, najwyżej +3 s); `czasSerwera` = odebrano − start;
  `czasKlienta` — co zmierzył telefon; `klientPrzyjety`; `czasMs` — czas, od którego liczy się bonus; `slimakPodbil`.
  Dlatego gracz, który odpowiedział później zegarowo, może mieć krótszy czas: jego telefon później pokazał odpowiedzi.
- **Spam:** teksty z wiadomości klientów są przycinane do 300 znaków; wpisy `wiadomosc` o odrzuconych wiadomościach, złe JSON-y
  i wiadomości bez roli trafiają do logu najwyżej 20 razy na gniazdo w oknie 60 s, potem jedno `tlumie_wiadomosci` na okno.
  Przyjęte wiadomości i zdarzenia silnika (także odmowy `pokazano`/`odpowiedz` z powodem) logują się zawsze.
- **Sekrety:** klucz TV i tokeny graczy nigdy nie trafiają do logu. Adresy IP są skrócone (IPv4 bez ostatniej liczby, IPv6
  do /64). Imiona i treść przemowy zwycięzcy zostają.
- **Czytanie:**

  ```sh
  npm run logi                       # lista pokoi w logach
  npm run logi -- ABCD               # przebieg gier pokoju ABCD: tabela dla każdego pytania
  npm run logi -- ABCD --wszystko    # z fazami, powrotami i zakładami
  npm run logi -- ABCD --plik logi/2026-12-19.jsonl
  docker exec bystrzak node scripts/logi.js ABCD
  ```

  Wiersz tabeli: gracz │ odpowiedź │ ok │ czas │ odebrano │ start │ serwer │ telefon │ punkty = rozbicie, np.
  `1595 = (500 baza + 497 szybkość + 300 seria) × 2 runda` (+ uwagi: Ślimak, podwójna, czas telefonu odrzucony). Surowe
  zdarzenia: `grep '"pokoj":"ABCD"' logi/*.jsonl`.

## Lektor

Pytania i stałe kwestie to gotowe nagrania z repo, nic się nie generuje od nowa. Na żywo powstają tylko imię i przemowa
zwycięzcy. Obraz ma tę samą WILGĘ (0.3.0, głos `zosia`), model (rewizja repozytorium przypięta, pliki sprawdzane sumą
SHA-256) i filtry co nagrania. WILGA działa w jednym procesie Pythona na serwer: startuje przy pierwszej kwestii na
żywo (ładowanie modelu ok. 1–1,5 s), potem kwestia trwa ok. 0,1–0,3 s; po 10 min bez pracy proces znika. Gdy synteza
nie zdąży w 8 s, TV czyta głosem przeglądarki.

Pipera w obrazie nie ma: jest w kodzie tylko jako rezerwa dla instalacji bez WILGI (`LEKTOR_PY`), a obraz sprawdza
WILGĘ przy budowaniu, więc rezerwa byłaby martwym ciężarem (~100 MB).

## Zmierzone zużycie

Pomiar z 2026-12-16 **lokalnie na Macu (Apple Silicon), nie w kontenerze**, zestaw `wielki.json`:

| Co | RAM (RSS) |
|---|---|
| serwer bez gier | 62 MB |
| 50 gier naraz, w każdej TV i 6 graczy | 82–89 MB |
| proces WILGI po syntezie (014, 2026-12-19; jeden na serwer, znika po 10 min bezczynności) | ok. 185 MB |
| (do 014) jedna synteza Pipera (szczyt, ok. 0,7 s) | ok. 315 MB |

Z WILGĄ syntezy nie mnożą procesów (jeden proces, kwestie po kolei), więc najgorszy przypadek to ok. 280 MB
(serwer + WILGA). Dawniej, przy 2 Piperach naraz, ok. 720 MB. 50 gier zajęło ok. 2% jednego rdzenia. Po pierwszym
uruchomieniu obrazu sprawdź `docker stats` i uzupełnij tabelę.
