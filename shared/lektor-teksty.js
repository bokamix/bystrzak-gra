// Bystrzak — wszystkie kwestie lektora. Zbiór jest zamknięty i znany z góry (nagrania WILGĄ robi scripts/lektor.js):
// stałe kwestie hosta (STALE, warianty losowane) + kwestie z zestawu pytań (kategorie, treść, odkrycie, ciekawostka).
// Bez imion graczy i bez liczb zależnych od przebiegu gry.
// Node: require('./shared/lektor-teksty'); przeglądarka: window.BystrzakLektorTeksty.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.BystrzakLektorTeksty = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const STALE = {
    powitanie: [
      'Witajcie w Bystrzaku! Zeskanujcie kod telefonem i wpiszcie imię.',
      'Dobry wieczór, bystre głowy! Kod na ekranie, telefony w dłoń.',
      'Tu Bystrzak, quiz, w którym kanapa staje się areną. Dołączajcie!',
    ],
    startGry: [
      'Zaczynamy! Telefony w dłoń, szare komórki w gotowość.',
      'Startujemy! Niech wygra najbystrzejszy, a reszta niech się dobrze bawi.',
      'No to jedziemy! Szybkie palce, bystre głowy i zero litości.',
    ],
    wyborKategoriiLos: [
      'Kategorię na start wybiera osoba wylosowana przez Bystrzaka.',
      'Los wskazał, kto wybiera pierwszą kategorię. Bez presji!',
    ],
    runda1: [
      'Runda pierwsza. Rozgrzewka, ale punkty liczą się naprawdę.',
      'Pierwsza runda! Na spokojnie, to dopiero początek.',
    ],
    runda2: [
      'Runda druga. Robi się ciekawie!',
      'Druga runda! Kto prowadzi, niech się nie przyzwyczaja.',
    ],
    runda3: [
      'Runda trzecia, a w niej punkty podwójne! Wszystko może się zmienić.',
      'Ostatnia runda i podwójne punkty! Teraz albo nigdy.',
    ],
    wyborKategorii: [
      'Losowy gracz wybiera kategorię.',
      'Bystrzak losuje, kto teraz wybiera kategorię.',
      'Los zdecydował, kto teraz wybiera kategorię. Wybieraj mądrze!',
    ],
    czasMinal: [
      'Czas minął!',
      'Koniec czasu!',
      'Stop! Odkładamy telefony.',
    ],
    wszyscyOdpowiedzieli: [
      'Wszyscy odpowiedzieli. Sprawdźmy!',
      'Komplet odpowiedzi. Zobaczmy, kto miał rację.',
      'Wszyscy gotowi? To odkrywamy!',
    ],
    ranking: [
      'Zobaczmy, jak wygląda tabela.',
      'Czas na ranking. Kto na fali, a kto w dołku?',
      'Spójrzcie na tabelę. Jeszcze nic nie jest przesądzone.',
    ],
    zapowiedzFinalu: [
      'Wielki finał! Jedno pytanie, a stawkę wybieracie sami. Ile postawicie?',
      'Czas na Zakład! Trafisz, zyskujesz stawkę. Pomylisz się, tracisz ją.',
      'Finał! Obstawcie, ile punktów ryzykujecie. Pomyłka kosztuje tyle samo.',
    ],
    pytanieFinalowe: [
      'Oto pytanie finałowe.',
      'Pytanie za wszystkie pieniądze, których nie ma. Uwaga!',
      'Ostatnie pytanie. Powodzenia!',
    ],
    // (010, 012) wybór ofiary przed pytaniem — raz na rundę
    wyborPrzeszkadzajek: [
      'Czas na pułapki! Komu utrudnicie życie?',
      'Pułapki w dłoń! W kogo rzucacie?',
      'Komu przeszkodzicie? Wybierajcie po cichu.',
    ],
    // (010, 012) na planszy ataków: zwykły komentarz raz na rundę / zawsze, gdy zadziałała Tarcza
    przeszkadzajki: [
      'Ktoś tu gra nieczysto!',
      'Uwaga, lecą pułapki!',
      'Oho, ktoś komuś utrudnia życie!',
    ],
    tarcza: [
      'Tarcza w górę! Nic z tego.',
      'Odbite! Tarcza zadziałała.',
    ],
    // (018) mini-konkurencje między rundami: zapowiedź (po jednej porcji na konkurencję) i wynik z podium
    konkurencjaRefleks: [
      'Konkurencja: Refleks! Gdy ekran zrobi się zielony, stukajcie od razu. Kto stuknie za wcześnie, traci punkty.',
      'Czas na Refleks! Czekajcie na zielone i stukajcie najszybciej, jak umiecie. Falstart kosztuje!',
    ],
    konkurencjaUloz: [
      'Konkurencja: Ułóż po kolei! Ustawcie cztery rzeczy we właściwej kolejności. Liczy się trafność, potem czas.',
      'Czas na Ułóż po kolei! Cztery elementy i tylko jedna dobra kolejność. Kto szybciej, ten wyżej.',
    ],
    konkurencjaWiekszosc: [
      'Konkurencja: Jak większość! Tu nie ma złych odpowiedzi. Punkty zgarnia ten, kto myśli jak reszta.',
      'Czas na Jak większość! Zgadnijcie, co wybierze większość z was. Szybcy dostają więcej.',
    ],
    // (022) Kto to napisał? i Zapamiętaj: zapowiedzi, start typowania, siatka na TV
    konkurencjaKto: [
      'Konkurencja: Kto to napisał? Dokończcie zdanie na telefonach, a potem zgadujcie, kto jest autorem!',
      'Czas na Kto to napisał? Piszcie po cichu, potem szukamy autorów. Kto zostanie rozpoznany, też dostaje punkty!',
    ],
    konkurencjaZapamietaj: [
      'Konkurencja: Zapamiętaj! Patrzcie na telewizor, obrazki znikną po trzech sekundach.',
      'Czas na Zapamiętaj! Sześć obrazków i tylko chwila, żeby je zapamiętać.',
    ],
    ktoTypuj: [
      'Kto to napisał? Typujcie!',
      'Zgadnijcie, kto jest autorem!',
    ],
    zapamietajPatrz: [
      'Patrzcie uważnie!',
      'Zapamiętujcie!',
    ],
    konkurencjaWynik: [
      'Oto najlepsi w tej konkurencji!',
      'Bonusowe punkty trafiają na podium. Brawo!',
      'Zobaczmy, kto zgarnia bonus!',
    ],
    koniec: [
      'To już koniec! Brawa dla zwycięzcy i dla wszystkich bystrzaków!',
      'Koniec gry! Gratulacje dla podium, a reszta ma rewanż w zanadrzu.',
      'I po wszystkim! Dziękuję za grę, było naprawdę bystro.',
    ],
  };

  // Liczba w tekście: całkowita bez separatorów, ułamek z przecinkiem.
  function formatLiczby(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return String(n);
    return Number.isInteger(n) ? String(n) : String(n).replace('.', ',');
  }

  function zKropka(t) {
    const s = String(t).trim();
    return /[.!?…]$/.test(s) ? s : s + '.';
  }

  // Czy pytanie to prawda/fałsz (surowe albo znormalizowane) i jaka jest odpowiedź (true/false).
  function prawdaFalsz(q) {
    if (q.typ === 'prawda_falsz') return { jest: true, prawda: !!q.poprawna };
    if (q.pf) return { jest: true, prawda: q.poprawna === 0 };
    return { jest: false };
  }

  // Tekst poprawnej odpowiedzi do pokazania (TV, odkrycie.tekstPoprawnej).
  function tekstPoprawnej(q) {
    const pf = prawdaFalsz(q);
    if (pf.jest) return pf.prawda ? 'Prawda' : 'Fałsz';
    if (q.typ === 'liczba') {
      const j = typeof q.jednostka === 'string' ? q.jednostka.trim() : '';
      return formatLiczby(q.poprawna) + (j && j !== 'rok' ? ' ' + j : '');
    }
    return String(q.odpowiedzi[q.poprawna]).trim();
  }

  function kwestiaKategorii(nazwa) {
    return `Kategoria: ${String(nazwa).trim()}.`;
  }

  function kwestiaPytania(q) {
    return String(q.pytanie).trim();
  }

  function kwestiaOdkrycia(q) {
    const pf = prawdaFalsz(q);
    if (pf.jest) return pf.prawda ? 'To prawda!' : 'To fałsz!';
    if (q.typ === 'liczba') {
      const j = typeof q.jednostka === 'string' ? q.jednostka.trim() : '';
      const n = formatLiczby(q.poprawna);
      if (j === 'rok') return `Poprawna odpowiedź: rok ${n}.`;
      return `Poprawna odpowiedź: ${n}${j ? ' ' + j : ''}.`;
    }
    return 'Poprawna odpowiedź: ' + zKropka(q.odpowiedzi[q.poprawna]);
  }

  function kwestiaCiekawostki(q) {
    return typeof q.ciekawostka === 'string' && q.ciekawostka.trim() ? q.ciekawostka.trim() : null;
  }

  // (008) Kwestie z imionami — syntezowane na żywo (nie ma ich w wszystkieKwestie()).
  function listaImion(imiona) {
    const a = imiona.map((x) => String(x).trim()).filter(Boolean);
    return a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' i ' + a[a.length - 1];
  }
  function kwestiaZwyciezcy(imiona) {
    const a = Array.isArray(imiona) ? imiona : [imiona];
    return (a.length > 1 ? 'Wygrywają ' : 'Wygrywa ') + listaImion(a) + '!';
  }
  function kwestiaPrzemowy(imie, tekst) {
    return `${String(imie).trim()} mówi: ${zKropka(tekst)}`;
  }

  // (022) Zapamiętaj: pytanie czytane przez lektora (na ekranie krócej: „Co było na polu 3?”)
  const PORZADKOWE = ['pierwszym', 'drugim', 'trzecim', 'czwartym', 'piątym', 'szóstym'];
  const ZAPAMIETAJ_NIE = 'Którego nie było?';
  function kwestiaZapamietaj(typ, pozycja) {
    if (typ === 'nie') return ZAPAMIETAJ_NIE;
    const p = PORZADKOWE[pozycja];
    return p ? `Co było na ${p} polu?` : null;
  }

  function wszystkieStale() {
    const out = [];
    for (const k of Object.keys(STALE)) out.push(...STALE[k]);
    out.push(ZAPAMIETAJ_NIE, ...PORZADKOWE.map((_, i) => kwestiaZapamietaj('pozycja', i)));
    return out;
  }

  // Komplet tekstów, które silnik może wstawić do stan.lektor.kwestie dla danego zestawu
  // (zestaw surowy z pliku albo znormalizowany). Bez duplikatów, kolejność stabilna.
  function wszystkieKwestie(zestaw) {
    const out = new Set(wszystkieStale());
    const pytania = (zestaw && Array.isArray(zestaw.pytania)) ? zestaw.pytania : [];
    for (const q of pytania) {
      if (!q || typeof q !== 'object') continue;
      if (typeof q.kategoria === 'string' && q.kategoria.trim()) out.add(kwestiaKategorii(q.kategoria));
      if (typeof q.pytanie === 'string' && q.pytanie.trim()) out.add(kwestiaPytania(q));
      try { out.add(kwestiaOdkrycia(q)); } catch (e) { /* błędne pytanie — pomijamy */ }
      const c = kwestiaCiekawostki(q);
      if (c) out.add(c);
    }
    return [...out];
  }

  // (018) Treść konkurencji czytana na starcie gry: polecenie Ułóż albo pytanie Jak większość.
  function kwestiaKonkurencji(rodzaj, tresc) {
    if (!tresc || typeof tresc !== 'object') return null;
    if (rodzaj === 'uloz' && typeof tresc.polecenie === 'string' && tresc.polecenie.trim()) return 'Ułóż: ' + zKropka(tresc.polecenie);
    if (rodzaj === 'wiekszosc' && typeof tresc.pytanie === 'string' && tresc.pytanie.trim()) return zKropka(tresc.pytanie);
    // (022) początek zdania do dokończenia (teksty graczy lektor nigdy nie czyta)
    if (rodzaj === 'kto' && typeof tresc.zdanie === 'string' && tresc.zdanie.trim()) return 'Dokończcie zdanie: ' + zKropka(tresc.zdanie);
    return null;
  }
  /** (018) Kwestie z treści konkurencji ({ uloz: [], wiekszosc: [], kto: [] }) — do nagrania razem z zestawami. */
  function kwestieKonkurencji(tresci) {
    const out = new Set();
    for (const r of ['uloz', 'wiekszosc', 'kto']) {
      for (const t of (tresci && Array.isArray(tresci[r]) ? tresci[r] : [])) {
        const k = kwestiaKonkurencji(r, t);
        if (k) out.add(k);
      }
    }
    return [...out];
  }

  // (021) Zapowiedź rundy graczy. Poza STALE: zdarza się tylko z działającym AI, więc nie wymaga nagrań z góry —
  // silnik oznacza ją `naZywo` i serwer syntezuje ją jak pytania z AI.
  const RUNDA_GRACZY = [
    'Runda graczy! Pytania na wasze tematy, prosto z głowy Bystrzaka.',
    'Teraz runda graczy! Wy daliście tematy, ja dorzucam pytania.',
  ];

  return {
    STALE, RUNDA_GRACZY, wszystkieStale, wszystkieKwestie, kwestiaKonkurencji, kwestieKonkurencji, kwestiaZapamietaj,
    kwestiaKategorii, kwestiaPytania, kwestiaOdkrycia, kwestiaCiekawostki,
    tekstPoprawnej, formatLiczby, kwestiaZwyciezcy, kwestiaPrzemowy,
  };
});
