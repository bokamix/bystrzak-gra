# Baza pytań — jak agenci tworzą pytania

Pytania leżą w `pytania/baza/<slug-kategorii>.json` — każdy plik to poprawny zestaw (format: `docs/PROTOKOL.md`),
jedna kategoria na plik. Gotowy zestaw do gry składa `node scripts/scal-pytania.js` → `pytania/wielki.json`.

## Przebieg (koordynator)

1. **Autor** (model haiku) dostaje 3–6 kategorii i liczbę pytań na kategorię,
   pisze pliki `pytania/baza/<slug>.json`, sprawdza je walidatorem.
2. **Weryfikator** (model haiku — inny agent niż autor) dla każdego pliku:
   odpowiada na każde pytanie **zasłaniając pole `poprawna`** (skrypt `node scripts/pytania-na-slepo.js <plik>`),
   porównuje swoją odpowiedź z kluczem i ocenia jednoznaczność. Pytania sporne / błędne / wieloznaczne usuwa albo
   poprawia (tylko gdy jest pewien), wszystko zapisuje w `pytania/baza/_raport-<slug>.md`.
3. Koordynator: `node scripts/sprawdz-pytania.js` na każdym pliku, `node scripts/scal-pytania.js`, przegląd raportów,
   commit. Nagrania: `npm run lektor -- pytania/wielki.json` (lokalnie).

## Zasady jakości (wiążące dla autora i weryfikatora)

- **Tylko fakty pewne i stabilne.** Bez rankingów („najpopularniejszy”, „największy producent”), bez rekordów
  i statystyk, które się zmieniają, bez „obecnie/aktualnie”, bez sporów naukowych/historycznych, bez dat urodzin
  osób mniej znanych. Gdy masz cień wątpliwości — wybierz inne pytanie.
- **Jedna poprawna odpowiedź.** Dystraktory wiarygodne, tej samej kategorii (same miasta, same lata), ale
  bezspornie błędne. Bez „wszystkie powyższe”, bez podchwytliwych przeczeń („Które NIE…” najwyżej 1 na 15).
- **Po polsku**, poprawnie, krótko: pytanie ≤ 140 znaków, odpowiedź ≤ 40 znaków, ciekawostka ≤ 200 znaków
  i też prawdziwa (lektor ją czyta).
- **Na imprezę:** zabawne, zaskakujące, „o, nie wiedziałem!”. Mieszanka trudności: ~40% `1`, ~40% `2`, ~20% `3`.
  Typy: ~70% `wybor` (4 odpowiedzi), ~15% `prawda_falsz`, ~15% `liczba` (liczby całkowite albo z jednostką,
  pytanie musi jasno mówić, w jakiej jednostce).
- `jednostka` w formie pasującej do liczby z odpowiedzi — lektor czyta „Poprawna odpowiedź: <liczba> <jednostka>”:
  „6 odnóży”, „8 ramion”, „42 zęby”, „5 litrów”, „1 księżyc” (nie „6 odnóża”). Lata: `"jednostka": "rok"`.
- Liczby w treści cyframi (lektor sam je rozwinie), bez skrótów typu „ok.”, „tzw.” w treści pytania.
- Bez polityki bieżącej, tragedii, treści obraźliwych.
