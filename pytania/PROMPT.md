# Własny zestaw pytań z AI

## Krok po kroku

1. **Wygeneruj** — skopiuj prompt poniżej do dowolnego czatu AI, podmień `TEMAT` i `LICZBA`, zapisz odpowiedź jako
   `pytania/moj-zestaw.json` (sam JSON, bez komentarzy).
2. **Sprawdź** — `npm run sprawdz -- pytania/moj-zestaw.json`. Błędy (❌) popraw; ostrzeżenia (⚠️) nie blokują gry.
   Przejrzyj też fakty — AI potrafi się mylić z pełnym przekonaniem.
3. **Nagraj lektora** — `npm run lektor -- pytania/moj-zestaw.json` (Piper, lokalnie; nagrywa tylko brakujące
   kwestie, ~1 min na 200 kwestii; wymagania w README, sekcja „Lektor”). Bez tego kroku gra użyje głosu przeglądarki.
   Po poprawkach treści pytań uruchom ponownie; stare nagrania usuwa `npm run lektor -- --sprzataj`.
4. **Graj** — `npm start -- pytania/moj-zestaw.json` (albo `node server.js pytania/moj-zestaw.json`).

Pełna gra potrzebuje co najmniej **13 pytań** (3 rundy × 4 + finał), ale lepiej **40–60** z **6–8 kategorii**
(min. 5–6 pytań na kategorię) — wtedy wybór kategorii ma sens, a kolejne gry się nie powtarzają.

## Prompt

````text
Przygotuj zestaw pytań do imprezowego quizu po polsku.
Temat: TEMAT (np. "wiedza ogólna", "lata 90.", "Harry Potter", "nasza rodzina i podróże").
Liczba pytań: LICZBA (najlepiej 48), w 6–8 kategoriach, po co najmniej 6 pytań na kategorię.

Zasady:
- Tylko prawdziwe, sprawdzalne fakty z jedną jednoznaczną odpowiedzią. Unikaj rekordów i rankingów, które
  mogą się zmienić, danych „aktualnych na dziś” i spornych „pierwszych/największych”.
- Pytania krótkie (najlepiej do 120 znaków), zrozumiałe na głos, bez skrótów i symboli, które trudno przeczytać.
- Mieszanka typów: ok. 70% "wybor", 15% "prawda_falsz", 15% "liczba".
- "wybor": 4 odpowiedzi (dozwolone 2–6), jedna poprawna, błędne wiarygodne, ale bezspornie błędne;
  "poprawna" to indeks poprawnej odpowiedzi liczony od 0 (kolejność i tak zostanie potasowana).
- "prawda_falsz": twierdzenie, "poprawna" to true albo false.
- "liczba": odpowiedź to jedna bezsporna liczba (np. rok, liczba sztuk); opcjonalnie "jednostka" (np. "rok", "m", "km").
- "trudnosc": 1 (łatwe), 2 (średnie), 3 (trudne) — mieszanka; dodaj kilka trudnych pytań typu "wybor" (trafiają do finału).
- "ciekawostka": jedno zdanie (do 200 znaków), zabawne lub zaskakujące, też prawdziwe.
- Bez powtórzeń pytań.

Zwróć WYŁĄCZNIE poprawny JSON (bez komentarzy i bez tekstu przed/po) w dokładnie takim formacie:

{
  "tytul": "Krótki tytuł zestawu",
  "opis": "Jedno zdanie o zestawie",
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
````
