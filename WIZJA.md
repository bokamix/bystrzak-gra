# Bystrzak — wizja

**Bystrzak** to imprezowy quiz na kanapę: główny ekran na telewizorze, gracze grają telefonami. Skanują kod QR,
wpisują imię i od razu grają — bez instalowania czegokolwiek. Prowadzi lektor (nagrany głos), który czyta pytania
i komentuje grę.

> Gra **nie jest** kopią żadnej
> istniejącej gry: własna nazwa, własny wygląd, własne nazwy mechanik, własne teksty lektora. Nie kopiujemy
> postaci, grafik, muzyki, nazw rund ani charakterystycznych mechanik konkretnych tytułów.

## Filary

1. **Zero tarcia na starcie.** QR → imię → grasz. Telefon zasypia albo traci Wi-Fi → wraca do gry sam (token).
2. **Telewizor jest sceną.** Duże litery, czytelne z kanapy (3–4 m), animacje, dźwięki, lektor. Telefon to pilot:
   proste, duże przyciski, nic do czytania poza tym, co trzeba.
3. **Pytania z AI.** Zestaw pytań to jeden plik JSON w `pytania/`, który użytkownik generuje z AI gotowym promptem
   (`pytania/PROMPT.md`) i sprawdza walidatorem. Lektor nagrywa się do nowego zestawu jednym poleceniem.
4. **Emocje do końca.** Bonus za szybkość, serie, jokery, ostatnia runda za podwójne punkty i finałowy zakład —
   ostatni gracz wciąż może wygrać.
5. **Działa lokalnie.** Jeden `npm start` na laptopie w domowej sieci. Bez kont, bez chmury, bez CDN.

## Przebieg gry

Lobby (QR, lista graczy) → 3 rundy po 4 pytania (przed każdą rundą wylosowany gracz wybiera
kategorię z 3) → ranking po każdej rundzie → runda 3 za podwójne punkty → finał „Zakład” (każdy stawia część punktów
na jedno pytanie) → podium.

## Czego nie robimy (MVP)

- Kont, logowania, rankingów online.
- Generowania pytań przez AI wewnątrz gry (użytkownik generuje plik sam).
