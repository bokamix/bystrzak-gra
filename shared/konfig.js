// Bystrzak — stałe gry. Działa w Node (require) i w przeglądarce (<script src="/shared/konfig.js"> → window.BystrzakKonfig).
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.BystrzakKonfig = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const CZASY = {
    kategoria: 12000,          // wybór kategorii
    zaczynamy: 4000,           // (006) plansza „Zaczynamy!” po starcie gry
    poWyborzeKategorii: 4000,  // po wyborze kategorii faza kończy się szybciej (pokazanie wybranej); 006: min. 4 s
    czytanieBaza: 1500,        // czas fazy `pytanie` = clamp(baza + naZnak × długość, min, max)
    czytanieNaZnak: 90, // lektor w tempie 1.12: pomiar 004, max 104 ms/znak; 90 mieści kategorię + pytanie
    czytanieMin: 3000,
    czytanieMax: 12000,
    odpowiedz: 20000,
    odpowiedzLiczba: 25000,
    odpowiedzFinal: 30000,
    odkrycieMin: 7000,         // odkrycie = max(min, czas czytania kwestii + zapas)
    odkrycieZapas: 1500,
    ranking: 8000,
    zaklad: 15000,
    // (006) Czas odpowiedzi liczony od `pokazano` z telefonu gracza, ale start najwyżej o tyle po starcie fazy
    // (skalowane przez SZYBKO — to czas gry).
    pokazanoMax: 3000,
    // Czas zmierzony przez telefon (`czasMs`) przyjmujemy, gdy jest najwyżej o tyle krótszy od czasu serwera
    // (opóźnienie sieci). NIE skalowane przez SZYBKO — sieć nie przyspiesza.
    tolerancjaKlienta: 1500,
    // (008) Okno na przemowę zwycięzcy w fazie `koniec` (skalowane SZYBKO). Wiadomość przyjmujemy jeszcze
    // `tolerancjaKlienta` po terminie (telefon wysyła z końcem czasu, sieć ma opóźnienie).
    przemowa: 10000,
    // (007) Pułapki (w kodzie „przeszkadzajki”; skalowane SZYBKO, w migawce jako `ms`): mgła rzednie tyle, karuzela przestawia kafelki
    // co tyle, ślimak blokuje przyciski tyle (i tyle co najmniej wynosi czas odpowiedzi ofiary).
    mgla: 4000,
    karuzela: 1200,
    slimak: 2000,
    trzesienie: 3000, // (020) tyle od pokazania przycisków trzęsą się kafelki ofiary
    // (010, 012) Wybór ofiary przed pytaniem; gdy wszyscy zdecydowali (i lektor skończył) — jeszcze `poDecyzjach`.
    przeszkadzajki: 8000,
    // (019) Odliczanie 3-2-1 po wznowieniu pauzy (skalowane SZYBKO); nie wlicza się do czasu gry.
    odliczaniePauzy: 3000,
    poDecyzjach: 1000,
    // (010, 012) Plansza „kto kogo atakuje”: wpisy startują co naAtak, każdy trwa animacjaAtaku (pół losowania, pół
    // lotu), na koniec atakiCzytanie. Razem najwyżej atakiMax, także gdy TV czyta (wpisy wtedy gęstnieją).
    naAtak: 400,
    animacjaAtaku: 2000,
    atakiCzytanie: 2600,
    atakiMax: 8000,
    // (018) Mini-konkurencje między rundami: zapowiedź, gra (osobno dla rodzaju), wynik z podium, ranking po konkurencji.
    // Refleks: czerwone przez losowe refleksCzekajMin…Max, potem zielone na refleksOkno (od własnego pokazania).
    konkurencjaZapowiedz: 5000,
    refleksCzekajMin: 2000,
    refleksCzekajMax: 6000,
    refleksOkno: 3000,
    uloz: 20000,
    wiekszosc: 10000,
    konkurencjaWynik: 7000,
    rankingPoKonkurencji: 6000,
    // (022) Kto to napisał?: pisanie końca zdania, typowanie autora jednej karty, odsłona autora
    ktoPisz: 25000,
    ktoTypuj: 10000,
    ktoOdslona: 5000,
    // (022) Zapamiętaj: siatka na TV, pytanie na telefonach (od własnego pokazania), odsłona
    zapamietajPatrz: 3000,
    zapamietajPytanie: 8000,
    zapamietajOdslona: 4000,
  };

  // (018) Mini-konkurencje między rundami (TV, telefon, silnik). Treści Ułóż, Jak większość i Kto to napisał?:
  // pytania/konkurencje/*.json. (022) bezTresci = losowana bez pliku treści; minGraczy = najmniej graczy online;
  // punktyZaMiejsca = bonus 300/200/100 za podium (Kto to napisał? ma punkty z typowania, podium tylko pokazuje).
  const KONKURENCJE = {
    refleks: { ikona: '⚡', nazwa: 'Refleks', zasady: 'Czekaj na zielone i stuknij najszybciej, jak umiesz. Za wcześnie = −100!', bezTresci: true, punktyZaMiejsca: true },
    uloz: { ikona: '🔢', nazwa: 'Ułóż po kolei', zasady: 'Ustaw 4 rzeczy we właściwej kolejności. Liczy się trafność, potem czas.', punktyZaMiejsca: true },
    wiekszosc: { ikona: '👥', nazwa: 'Jak większość', zasady: 'Nie ma złych odpowiedzi. Punkty ma ten, kto wybierze jak większość.', punktyZaMiejsca: true },
    kto: { ikona: '🕵️', nazwa: 'Kto to napisał?', zasady: 'Dokończ zdanie, a potem zgaduj autorów. +100 za trafienie, autor +50 za każdego, kto go rozpozna.', minGraczy: 3 },
    zapamietaj: { ikona: '🧠', nazwa: 'Zapamiętaj', zasady: 'Patrz na telewizor i zapamiętaj 6 obrazków. Potem jedno pytanie, dwie tury.', bezTresci: true, punktyZaMiejsca: true },
  };

  // (022) Zapamiętaj: pula obrazków (siatka losuje 6), dwie tury.
  const ZAPAMIETAJ = {
    tur: 2,
    siatka: 6,
    opcji: 4,
    emoji: [
      '🍎', '🍌', '🍇', '🍓', '🍒', '🍍', '🥝', '🥕', '🌽', '🍄', '🌵', '🌻', '🌈', '⭐', '🌙', '⚡', '🔥', '💧',
      '🎈', '🎁', '🎄', '🔔', '🎸', '🎺', '🥁', '🎲', '🧩', '⚽', '🏀', '🎾', '🚗', '🚀', '🚲', '⛵', '🏠', '⏰',
      '📷', '💡', '🔑', '📚', '🎩', '👑', '👓', '🧦', '🍕', '🍩', '🍪', '🧁', '🍦', '☕', '🐙', '🦀', '🐢', '🦋',
      '🐝', '🐧', '🦉', '🐸', '🦊', '🐳', '⛄', '🧲',
    ],
  };

  // (007, 012) Pułapki. waga = szansa w losowaniu; obronna = Tarcza (nielosowana: jedna na gracza na całą grę).
  const PRZESZKADZAJKI = {
    mgla: { ikona: '☁️', nazwa: 'Mgła', opis: 'zasnuwa odpowiedzi mgłą', waga: 2 },
    karuzela: { ikona: '🎠', nazwa: 'Karuzela', opis: 'kafelki zamieniają się miejscami', waga: 2 },
    lustro: { ikona: '🪞', nazwa: 'Lustro', opis: 'odpowiedzi w lustrzanym odbiciu', waga: 2 },
    slimak: { ikona: '🐌', nazwa: 'Ślimak', opis: 'przyciski budzą się 2\u00a0s później', waga: 2 },
    // (020) przez CZASY.trzesienie kafelki trzęsą się i uciekają spod palca (sam telefon — serwer nic nie zmienia)
    trzesienie: { ikona: '🫨', nazwa: 'Trzęsienie', opis: 'kafelki trzęsą się i uciekają spod palca', waga: 2 },
    tarcza: { ikona: '🛡️', nazwa: 'Tarcza', opis: 'chroni cię w tym pytaniu', obronna: true },
  };

  // (010) Wpisy planszy ataków (silnik liczy z nich czas, TV i telefon je rysują): ataki w kolejności rzutów, potem
  // Tarcze, które nic nie zablokowały (te, które zadziałały, widać przy zablokowanym ataku).
  function wpisyAtakow(rzuty) {
    const ataki = rzuty.filter((r) => r.rodzaj !== 'tarcza');
    const same = rzuty.filter((r) => r.rodzaj === 'tarcza' && !ataki.some((a) => a.cel === r.cel));
    return ataki.concat(same);
  }

  /** (012) Ikony przewijane przy losowaniu na planszy ataków (TV i telefon); ostatnia = wylosowana. */
  function ikonyLosowania(rodzaj, przesuniecie) {
    const ataki = Object.keys(PRZESZKADZAJKI).filter((r) => !PRZESZKADZAJKI[r].obronna);
    const ikony = [];
    for (let i = 0; i < 8; i++) ikony.push(PRZESZKADZAJKI[ataki[(i + (przesuniecie || 0)) % ataki.length]].ikona);
    const cel = (PRZESZKADZAJKI[rodzaj] || {}).ikona || '?';
    return ikony.concat(cel);
  }

  const PUNKTY = {
    wyborBaza: 500,            // round(baza + szybkosc × pozostały / czasOdpowiedzi)
    wyborSzybkosc: 500,
    seriaZaKrok: 100,          // od 2. poprawnej z rzędu: +100 × (seria − 1)
    seriaMax: 300,
    liczbaMiejsca: [1000, 600, 300],
    liczbaDokladnie: 500,
    // (010) miejsce tylko w tolerancji: lata (jednostka „rok…”) ± tyle lat, reszta ± tyle % poprawnej, bez minimum
    liczbaTolerancjaLata: 5,
    liczbaTolerancjaProcent: 10,
    mnoznikOstatniejRundy: 2,
    // (018) bonus za miejsca 1–3 w konkurencji (bez mnożnika rundy i jokerów); falstart w Refleksie
    konkurencja: [300, 200, 100],
    falstart: -100,
    // (022) Kto to napisał?: za trafionego autora; autor za każdego, kto go poprawnie wskazał (zmiana użytkownika)
    ktoTrafienie: 100,
    ktoAutor: 50,
  };

  // (010) Pytania liczbowe: czy chodzi o rok („rok”, „rok p.n.e.”), tolerancja i teksty wspólne dla TV i telefonu.
  const czyLata = (jednostka) => /^rok/i.test(String(jednostka || '').trim());
  function tolerancjaLiczby(jednostka) {
    return czyLata(jednostka) ? { lata: PUNKTY.liczbaTolerancjaLata } : { procent: PUNKTY.liczbaTolerancjaProcent };
  }
  /** 1 rok, 2–4 lata, 5–21 lat, 22–24 lata; ułamki: „1,5 roku”. */
  function odmienLata(n) {
    if (!Number.isInteger(n)) return 'roku';
    if (n === 1) return 'rok';
    const d = n % 10;
    const s = n % 100;
    return d >= 2 && d <= 4 && (s < 12 || s > 14) ? 'lata' : 'lat';
  }
  // Dokładność do 6 miejsc: 7.32 − 7 ma być „0,32”, nie „0,3200000000000003”.
  const liczbaPl = (n) => Number(n.toFixed(6)).toLocaleString('pl-PL', { maximumFractionDigits: 6 });
  /** „4 lata obok” albo „16 obok” (jednostek innych niż lata nie odmieniamy). */
  function tekstRoznicy(roznica, jednostka) {
    return liczbaPl(roznica) + (czyLata(jednostka) ? ' ' + odmienLata(roznica) : '') + ' obok';
  }
  /** Powód wyniku z odkrycie.wyniki[]: „Dokładnie!”, „4 lata obok, najbliżej”, „9 lat obok, za daleko”. */
  function powodLiczby(w, jednostka) {
    if (w.roznica == null) return '';
    if (w.roznica === 0) return 'Dokładnie!';
    const czym = !w.wTolerancji ? 'za daleko' : w.miejsce === 1 ? 'najbliżej' : w.miejsce + '. miejsce';
    return tekstRoznicy(w.roznica, jednostka) + ', ' + czym;
  }

  // (015) Podium szybkości: czas liczy się z dokładnością do 0,1 s (tyle widać na ekranie — i tyle rozstrzyga remis).
  const dziesiate = (ms) => Math.round(Math.max(0, Number(ms) || 0) / 100);
  /** 1430 → „1,4 s” (TV i telefon). */
  function tekstCzasu(ms) {
    const d = dziesiate(ms);
    return Math.floor(d / 10) + ',' + (d % 10) + '\u00a0s';
  }

  // (011) Pokoje: kod, limity i sprzątanie. Czasów nie skaluje SZYBKO (to czas serwera, nie gry).
  const MIN = 60 * 1000;
  const POKOJE = {
    ALFABET: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', // bez mylących 0/O/1/I/L
    DLUGOSC_KODU: 4,
    MAX_POKOI: 50,
    PUSTY_MS: 30 * MIN,         // pokój bez żadnego połączenia
    MAX_WIEK_MS: 6 * 60 * MIN,  // najdłużej tyle od utworzenia, nawet gdy ktoś gra
    SPRZATANIE_MS: 30 * 1000,
    MAX_GNIAZD: 60,             // połączeń w jednym pokoju
    NOWE_NA_IP: { ile: 10, okres: 10 * MIN },
    OTWARTE_NA_IP: 10,          // tyle pokoi z jednego adresu może istnieć naraz
    GNIAZD_NA_IP: 100,          // połączeń z jednego adresu na cały serwer (impreza za jednym routerem)
    ZLE_KODY_NA_IP: { ile: 60, okres: MIN }, // RÓŻNYCH złych kodów; powtórka tego samego się nie liczy
    BEZ_ROLI_MS: 30 * 1000,     // gniazdo, które nie dołączyło i nie jest ekranem
    POCZEKALNIA: { ile: 20, ms: 3000 }, // ponad komplet: chwila na pokazanie klucza TV
    GRACZY_NA_GNIAZDO: 3,       // nowych graczy z jednego połączenia (zapas na podwójne „Dołącz”)
    ODSTEP_STANU_MS: 50,        // najczęściej co tyle migawka do jednego gniazda
    ODSTEP_STANU_SZYBKO_MS: 10,
    WIADOMOSCI: { naSekunde: 50, zapas: 150 }, // na gniazdo
    SYNTEZA_NARAZ: 2,           // ile Piperów naraz na cały serwer
    // kody zamknięcia WebSocket
    ZAMKNIECIE: { brak: 4004, bezRoli: 4008, pelny: 4013, limit: 4029 },
  };
  /** Kod wpisany przez człowieka → kanoniczny (wielkie litery) albo null. */
  function oczyscKod(x) {
    const s = String(x == null ? '' : x).trim().toUpperCase();
    return s.length === POKOJE.DLUGOSC_KODU && [...s].every((z) => POKOJE.ALFABET.includes(z)) ? s : null;
  }

  return {
    CZASY,
    POKOJE,
    oczyscKod,
    PUNKTY,
    PRZESZKADZAJKI,
    KONKURENCJE,
    ZAPAMIETAJ,
    MAX_KTO: 60, // (022) znaków w końcu zdania (Kto to napisał?)
    KTO_KART: 5, // (022) najwyżej tyle kart do typowania
    KONKURENCJE_WLACZONE: true, // (018) wyłącznik globalny; zestaw może je wyłączyć polem "konkurencje": false
    wpisyAtakow,
    ikonyLosowania,
    tolerancjaLiczby,
    odmienLata,
    tekstRoznicy,
    powodLiczby,
    dziesiate,
    tekstCzasu,
    MAX_PRZESZKADZAJEK_NA_CEL: 2, // (007) najwyżej tyle pułapek na jednego gracza w pytaniu
    RUNDY: 3,
    PYTAN_W_RUNDZIE: 4,
    OPCJI_KATEGORII: 3,
    RUNDA_PODWOJNA: 3,          // runda z mnożnikiem ×2
    SZYBKO_DZIELNIK: 10,        // SZYBKO=1 → wszystkie czasy / 10
    // (006) Po `lektor_koniec` z TV faza (zaczynamy/kategoria/pytanie/odkrycie/ranking/zaklad) trwa jeszcze co
    // najmniej tyle; czekanie na lektora najwyżej do planowanego końca + LIMIT (TV milczy/wyciszony). SZYBKO skraca.
    PAUZA_PO_LEKTORZE: 3500,
    LIMIT_CZEKANIA_NA_LEKTORA: 8000,
    MAX_IMIE: 16,
    MAX_PRZEMOWA: 80,           // (008) znaków w przemowie zwycięzcy
    // (021) Runda graczy: temat od gracza → pytanie z AI. Długość tematu, ile prób na gracza w grze (każda to do
    // 4 wywołań API), ile pytań ponad PYTAN_W_RUNDZIE może mieć runda graczy.
    MAX_TEMAT: 40,
    TEMATY_PROB_NA_GRACZA: 3,
    RUNDA_GRACZY_NADMIAR: 2,
    MAX_GRACZY: 20,
    DUCH_MS: 30000,             // gracz-duch (podwójne „Dołącz” z jednego telefonu) znika po 30 s offline
    MAX_CIEKAWOSTKA: 200,
    // Awatary graczy (telefon pokazuje je do wyboru; serwer akceptuje tylko te). (017) ~40 sztuk; dawna
    // szesnastka jest w środku listy — awatary zapamiętane w telefonach nadal są ważne.
    AWATARY: [
      '🐭', '🐱', '🐶', '🐰', '🐹', '🦊', '🐼', '🐨', '🐻', '🐯', '🦁', '🐮',
      '🐷', '🐸', '🐵', '🐔', '🐧', '🦉', '🦆', '🦩', '🐝', '🦋', '🐞', '🐢',
      '🦖', '🐲', '🐙', '🦀', '🐳', '🐬', '🦈', '🦄', '🦒', '🦓', '🦘', '🦔',
      '🦥', '🦦', '👽', '🤖', '👻', '🎅', '⛄',
    ],
    // Kolory graczy przydzielane po kolei przy dołączeniu.
    KOLORY: ['#ff5d5d', '#ffb347', '#ffe156', '#7ee081', '#4ecdc4', '#5aa9ff', '#a17bff', '#ff7bd5',
      '#c0ff4e', '#ff8a5b', '#56e0ff', '#e0a3ff'],
    // Odpowiedzi: kolor i kształt wg indeksu — takie same na TV i telefonie.
    KOLORY_ODPOWIEDZI: ['#e5484d', '#3e7bfa', '#f5b700', '#2fb36e', '#9b5de5', '#ff7a00'],
    KSZTALTY: ['▲', '●', '■', '◆', '★', '✚'],
  };
});
