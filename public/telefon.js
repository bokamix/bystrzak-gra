// Bystrzak — telefon gracza. Rysuje wyłącznie z migawki `stan` (docs/PROTOKOL.md).
(function () {
  'use strict';

  const K = window.BystrzakKonfig;
  const P = window.BystrzakPokoj;
  const KLUCZ = { imie: 'bystrzak.imie', awatar: 'bystrzak.awatar' }; // wspólne dla wszystkich gier
  // (011) Token gracza jest osobny dla pokoju.
  const KOD = P.kodZAdresu();
  const token = () => P.daj(KOD, 'token');
  const ustawToken = (t) => P.ustaw(KOD, 'token', t);
  let koniecPokoju = false;     // zły kod albo gra wygasła — nie łączymy się więcej
  const $ = (id) => document.getElementById(id);

  // ───────────────────────── narzędzia ─────────────────────────

  function pamiec(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) { /* tryb prywatny Safari */ }
    return null;
  }

  function el(tag, cls, tekst) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (tekst != null) e.textContent = tekst;
    return e;
  }

  function przycisk(cls, tekst, gdyTap) {
    const b = el('button', cls, tekst);
    b.type = 'button';
    if (gdyTap) b.addEventListener('click', (e) => { e.preventDefault(); gdyTap(b, e); });
    return b;
  }

  const fmt = (n) => String(Math.round(n)).replace('-', '−').replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const zeZnakiem = (n) => (n > 0 ? '+' : '') + fmt(n);
  const wibruj = (ms) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* nic */ } };

  function rozmiarTekstu(t) {
    const n = String(t || '').length;
    if (n <= 10) return 'r-xl';
    if (n <= 18) return 'r-l';
    if (n <= 30) return 'r-m';
    if (n <= 48) return 'r-s';
    return 'r-xs';
  }

  // ───────────────────────── stan klienta ─────────────────────────

  let ws = null;
  const przerwy = P.przerwy();
  let uspiony = false;          // (011) serwer zamknął gniazdo czekające na formularzu; połączy „Graj!”
  let timerPolacz = null;
  let ostatniaWiadomosc = 0;
  let stan = null;
  let offset = 0;               // teraz serwera − Date.now()
  let dolaczony = false;        // dostaliśmy `witaj` na bieżącym gnieździe
  let czekamNaWitaj = false;
  let chceDolaczyc = false;
  let pokazFormularz = !token();
  let ponowPoPowrocie = false;  // po ponownym `witaj` dośle odpowiedź, jeśli zginęła
  let widok = { klucz: null, aktualizuj: null };

  let wyslane = null;           // { klucz, odp } — odpowiedź wysłana na to pytanie (optymistycznie)
  const jokerWyslany = {};      // rodzaj → klucz pytania
  let blokadaStartu = 0;
  // (017) Edycja nicku/awatara w lobby: { imie, awatar, wyslane } — poza ekranem, żeby przebudowa (np. po `blad`)
  // nie gubiła tego, co gracz wpisał. null = zwykły ekran lobby.
  let profil = null;
  // (006) Kiedy TEN telefon narysował przyciski odpowiedzi: { klucz, t0 (performance.now), gniazdo, czeka }.
  // Trzymane pod kluczem pytania, nie widoku — joker „pół na pół” przebudowuje ekran, ale nie zeruje czasu.
  let pokazanie = null;

  // (019) Zegar gry: w pauzie (i w odliczaniu) stoi na chwili jej startu; `perf()` to samo dla pomiarów lokalnych.
  const terazSerwera = () => Date.now() + offset;
  const teraz = () => (stan && stan.pauza ? stan.pauza.od : terazSerwera());
  let pauzaLok = null;          // performance.now() z chwili, gdy telefon zobaczył pauzę
  let pauzaZnana = null;        // stan.pauzaMs z ostatniej migawki — przyrost = długość zakończonej pauzy
  const perf = () => (pauzaLok != null ? pauzaLok : performance.now());
  const ja = (s) => (s && s.ja ? s.gracze.find((g) => g.id === s.ja.id) : null);
  const miejsce = (s, id) => {
    const g = s.gracze.find((x) => x.id === id);
    if (!g) return 0;
    return 1 + s.gracze.filter((x) => x.punkty > g.punkty).length;
  };
  const kluczPytania = (s) => [s.runda ? s.runda.nr : 'F', s.pytanieNr, s.pytanie ? s.pytanie.tresc : ''].join('|');

  // ───────────────────────── połączenie ─────────────────────────

  function polacz() {
    clearTimeout(timerPolacz);
    timerPolacz = null;
    if (koniecPokoju) return;
    uspiony = false;
    if (ws) {
      const stare = ws;
      stare.onopen = stare.onmessage = stare.onclose = stare.onerror = null;
      try { stare.close(); } catch (e) { /* nic */ }
    }
    if (dolaczony) ponowPoPowrocie = true;
    dolaczony = false;
    czekamNaWitaj = false;
    let s;
    try { s = new WebSocket(P.adresWs(KOD)); } catch (e) { ws = null; zaplanuj(); return; }
    ws = s;
    s.odKiedy = Date.now();
    s.onopen = () => {
      if (ws !== s) return;
      ostatniaWiadomosc = Date.now();
      if (token() || chceDolaczyc) dolacz();
    };
    s.onmessage = (e) => {
      if (ws !== s) return;
      ostatniaWiadomosc = Date.now();
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      obsluz(m);
    };
    s.onclose = (e) => {
      if (ws !== s) return;
      ws = null;
      if (e.code === P.ZAMKNIECIE.brak) {
        koniecPokoju = true;
        $('lacze').hidden = true;
        document.body.classList.remove('rozlaczony');
        return P.ekranBrak({ kod: KOD, byla: !!stan || !!token() });
      }
      if (e.code === P.ZAMKNIECIE.bezRoli) { // formularz leży nietknięty — nie ma po co trzymać połączenia
        if (chceDolaczyc || czekamNaWitaj) return polacz(); // „Graj!” minęło się z zamknięciem
        uspiony = true;
        return;
      }
      if (e.code === P.ZAMKNIECIE.pelny) komunikat('W tej grze jest już komplet. Próbuję dalej…');
      if (e.code === P.ZAMKNIECIE.limit) komunikat('Za dużo połączeń albo prób z tej sieci. Próbuję dalej…');
      if (dolaczony) ponowPoPowrocie = true;
      dolaczony = false;
      czekamNaWitaj = false;
      zaplanuj(e.code);
      render();
    };
    s.onerror = () => { /* po błędzie przyjdzie close */ };
  }

  function zaplanuj(kodZamkniecia) {
    if (timerPolacz) return;
    timerPolacz = setTimeout(polacz, przerwy.nastepna(kodZamkniecia));
  }

  // Natychmiastowe ponowne łączenie (powrót z uśpienia, odzyskanie sieci).
  function obudz() {
    if (document.hidden || koniecPokoju) return;
    zamowWakeLock();
    const martwe = !ws || ws.readyState > 1 ||
      (ws.readyState === 0 && Date.now() - ws.odKiedy > 1500) ||   // gniazdo „łączące się” sprzed uśpienia
      (ws.readyState === 1 && Date.now() - ostatniaWiadomosc > 6500);
    if (martwe) polacz();
  }

  function wyslij(o) {
    if (o.t !== 'dolacz' && !dolaczony) return false; // akcje gry dopiero po `witaj`
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(o)); return true; } catch (e) { return false; }
    }
    return false;
  }

  function dolacz() {
    const tk = token();
    const imie = pamiec(KLUCZ.imie);
    const awatar = pamiec(KLUCZ.awatar);
    const msg = { t: 'dolacz' };
    if (tk) msg.token = tk;
    if (imie) msg.imie = imie;
    if (awatar) msg.awatar = awatar;
    if (wyslij(msg)) czekamNaWitaj = true;
  }

  function obsluz(m) {
    if (m.t === 'witaj') {
      ustawToken(m.token);
      dolaczony = true;
      czekamNaWitaj = false;
      chceDolaczyc = false;
      pokazFormularz = false;
      if (profil) profil.wyslane = false; // (017) zerwane połączenie w trakcie zapisu — „Zapisz” znów aktywny
      render();
    } else if (m.t === 'blad') {
      if (czekamNaWitaj && !dolaczony) {
        // Nieudane dołączenie (np. nieznany token po restarcie serwera) → formularz.
        czekamNaWitaj = false;
        chceDolaczyc = false;
        ustawToken(null);
        pokazFormularz = true;
        komunikat(m.tekst || 'Nie udało się dołączyć.');
        widok.klucz = null;
        render();
        return;
      }
      komunikat(m.tekst || 'Nie da się teraz.');
      temat.wysylam = false; // (021) np. zbieranie tematów już się skończyło
      if (profil) profil.wyslane = false; // (017) np. zajęte imię — edycja zostaje otwarta
      // Cofnij optymistyczne akcje, których serwer nie przyjął.
      if (stan && stan.ja && wyslane && stan.ja.odpowiedz == null) wyslane = null;
      for (const r of Object.keys(jokerWyslany)) delete jokerWyslany[r];
      decyzjaWyslana = null;
      if (stan && stan.ja && stan.ja.konkurencja && !stan.ja.konkurencja.zagrane) konkWyslane = null; // (018)
      widok.klucz = null;
      render();
    } else if (m.t === 'stan' && m.stan) {
      przerwy.dziala();
      stan = m.stan;
      offset = stan.teraz - Date.now();
      sprawdzProfil(stan);
      if (ponowPoPowrocie && dolaczony && stan.ja) {
        ponowPoPowrocie = false;
        decyzjaWyslana = null; // (010) co dotarło, jest w migawce (ja.rzut / ja.tarczaTeraz)
        if (wyslane && stan.faza === 'odpowiedz' && stan.ja.odpowiedz == null && wyslane.klucz === kluczPytania(stan)) {
          wyslij(Object.assign({ t: 'odpowiedz' }, wyslane.wiadomosc));
        }
      }
      render();
    }
  }

  // ───────────────────────── wake lock (ekran nie gaśnie w trakcie gry) ─────────────────────────

  let wakeLock = null;
  function zamowWakeLock() {
    try {
      if (!('wakeLock' in navigator) || document.hidden || wakeLock) return;
      navigator.wakeLock.request('screen').then((w) => {
        wakeLock = w;
        w.addEventListener('release', () => { wakeLock = null; });
      }).catch(() => { /* brak zgody — trudno */ });
    } catch (e) { /* nic */ }
  }

  // ───────────────────────── komunikaty, wskaźnik łączenia, czas ─────────────────────────

  let timerKomunikatu = null;
  function komunikat(tekst) {
    const k = $('komunikat');
    k.textContent = tekst;
    k.hidden = false;
    clearTimeout(timerKomunikatu);
    timerKomunikatu = setTimeout(() => { k.hidden = true; }, 2800);
  }

  let odKiedyBrak = 0;
  function sprawdzLacze() {
    const formularz = pokazFormularz && !czekamNaWitaj;
    const ok = uspiony || (ws && ws.readyState === 1 && (dolaczony || formularz));
    if (ok) { odKiedyBrak = 0; $('lacze').hidden = true; document.body.classList.remove('rozlaczony'); return; }
    if (!odKiedyBrak) odKiedyBrak = Date.now();
    const pokazWskaznik = Date.now() - odKiedyBrak >= 700;
    $('lacze').hidden = !pokazWskaznik;
    document.body.classList.toggle('rozlaczony', pokazWskaznik && !pokazFormularz);
  }

  let czasWidoczny = false;
  let liczniki = [];            // elementy z odliczaniem sekund
  function klatka() {
    const s = stan;
    if (czasWidoczny && s && s.koniecFazy && s.dlugoscFazy) {
      let zostalo = Math.max(0, s.koniecFazy - teraz());
      let dl = s.dlugoscFazy;
      const wl = wlasnyCzas(s);
      if (wl) { zostalo = wl.zostalo; dl = wl.dlugosc; }
      const u = Math.max(0, Math.min(1, zostalo / dl));
      const p = $('czas-pasek');
      p.style.transform = 'scaleX(' + u.toFixed(4) + ')';
      p.classList.toggle('malo', u < 0.25);
      const sek = String(Math.ceil(zostalo / 1000));
      for (const l of liczniki) if (l.textContent !== sek) l.textContent = sek;
    }
    // (008) Po upływie własnego czasu odpowiedzi: kafelki/klawiatura przygaszone i nieklikalne + „Czas minął”.
    odliczaniePauzy();
    const minal = czasMinal(s);
    const ekr = $('ekran');
    if (ekr.classList.contains('po-czasie') !== minal) ekr.classList.toggle('po-czasie', minal);
    requestAnimationFrame(klatka);
  }

  // (006) Własny czas gracza w fazie `odpowiedz`: od własnego pokazania przycisków, ale nie dłużej niż
  // własny termin z serwera (`ja.koniecOdpowiedzi`, max start fazy + 3 s + czas). null = zwykły zegar fazy.
  function wlasnyCzas(s) {
    if (!s || s.faza !== 'odpowiedz' || !s.czasOdpowiedzi || !pokazanie || pokazanie.klucz !== kluczPytania(s)) return null;
    let zostalo = s.czasOdpowiedzi - (perf() - pokazanie.t0);
    if (s.ja && s.ja.pokazano && s.ja.koniecOdpowiedzi) zostalo = Math.min(zostalo, s.ja.koniecOdpowiedzi - teraz());
    return { zostalo: Math.max(0, zostalo), dlugosc: s.czasOdpowiedzi };
  }

  // (008) Czy minął własny termin gracza (serwer i tak odrzuci odpowiedź) — tylko gdy ekran z odpowiedziami.
  function czasMinal(s) {
    if (!s || s.faza !== 'odpowiedz' || !s.ja || s.ja.odpowiedz != null) return false;
    if (s.ja.koniecOdpowiedzi && teraz() >= s.ja.koniecOdpowiedzi) return true;
    const wl = wlasnyCzas(s);
    return !!(wl && wl.zostalo <= 0);
  }

  // (006) Po narysowaniu przycisków (następna klatka) zapamiętaj chwilę i wyślij `pokazano`. Ponów po
  // ponownym połączeniu, jeśli serwer jeszcze go nie ma.
  function zglosPokazanie(s, kp) {
    if (!s.ja || s.ja.odpowiedz != null || !s.nrWGrze) return;
    if (pokazanie && pokazanie.klucz === kp) {
      if (pokazanie.czeka || s.ja.pokazano || pokazanie.gniazdo === ws) return;
      if (wyslij({ t: 'pokazano', nr: s.nrWGrze })) pokazanie.gniazdo = ws;
      return;
    }
    const nr = s.nrWGrze;
    pokazanie = { klucz: kp, t0: performance.now(), gniazdo: null, czeka: true };
    const p = pokazanie;
    requestAnimationFrame(() => {
      p.t0 = performance.now();
      p.czeka = false;
      if (pokazanie === p && wyslij({ t: 'pokazano', nr })) p.gniazdo = ws;
    });
  }

  // ───────────────────────── (019) pauza ─────────────────────────
  // Zasłona zakrywa cały ekran (treść pytania i odpowiedzi niewidoczna). Pomiar czasu odpowiedzi stoi; po
  // wznowieniu przesuwamy własny start (pokazanie.t0) o przyrost `pauzaMs` z serwera.
  function ustawPauze(s) {
    const p = s.pauza;
    const ms = s.pauzaMs || 0;
    if (pauzaZnana == null || ms < pauzaZnana) pauzaZnana = ms; // pierwsza migawka albo nowa gra na serwerze
    const d = ms - pauzaZnana;
    pauzaZnana = ms;
    if (p && pauzaLok == null) pauzaLok = performance.now();
    if (!p) pauzaLok = null;
    if (d > 0 && pokazanie) {
      pokazanie.t0 += d;
      if (!s.ja.pokazano) pokazanie.gniazdo = null; // `pokazano` mogło się zgubić — ponów
      // Pułapki z czasem (Mgła, Ślimak, Karuzela) liczą się od pokazania — przebuduj ekran, ruszą z właściwego miejsca.
      if (s.faza === 'odpowiedz' && s.ja.przeszkadzajki && s.ja.przeszkadzajki.length) widok.klucz = null;
    }
    document.body.classList.toggle('w-pauzie', !!p);
    const z = $('pauza');
    z.hidden = !p;
    const vip = s.vip === s.ja.id;
    const mozna = s.faza !== 'lobby' && s.faza !== 'koniec';
    $('pasek-pauza').hidden = !vip || !mozna || !!p;
    if (!p) return;
    z.classList.toggle('odliczanie', p.wznowienie != null);
    const g = p.kto === 'tv' ? null : s.gracze.find((x) => x.id === p.kto);
    $('pauza-kto').textContent = g ? (g.id === s.ja.id ? 'Zatrzymałeś(-aś) grę' : 'Zatrzymał(a): ' + g.imie + ' ' + g.awatar) : 'Zatrzymano na ekranie';
    $('pauza-wznow').hidden = !vip || p.wznowienie != null;
    $('pauza-info').textContent = vip ? 'Pytanie wróci po wznowieniu' : 'Pytanie wróci po wznowieniu. Wznowić może ekran albo pierwszy gracz.';
    if (p.wznowienie == null) $('pauza-licznik').hidden = true;
  }
  let ostCyfra = null;
  function odliczaniePauzy() {
    const p = stan && stan.pauza;
    if (!p || p.wznowienie == null) { ostCyfra = null; return; }
    const l = $('pauza-licznik');
    const krok = (p.odliczanie || 3000) / 3;
    const n = Math.max(1, Math.min(3, Math.ceil((p.wznowienie - terazSerwera()) / krok)));
    l.hidden = false;
    if (n !== ostCyfra) {
      ostCyfra = n;
      l.textContent = String(n);
      l.classList.remove('tik'); void l.offsetWidth; l.classList.add('tik');
    }
  }
  $('pasek-pauza').addEventListener('click', (e) => { e.preventDefault(); if (wyslij({ t: 'pauza' })) wibruj(30); });
  $('pauza-wznow').addEventListener('click', (e) => { e.preventDefault(); if (wyslij({ t: 'wznow' })) wibruj(30); });

  function ustawCzas(pokaz) {
    czasWidoczny = !!pokaz;
    $('czas').hidden = !pokaz;
  }

  // ───────────────────────── rysowanie ─────────────────────────

  function pokaz(klucz, klasa, budowniczy, s) {
    if (widok.klucz === klucz) {
      if (widok.aktualizuj) widok.aktualizuj(s);
      return;
    }
    const ekran = $('ekran');
    liczniki = [];
    const w = budowniczy(s) || {};
    const tresc = w.el || el('div');
    tresc.classList.add('wejscie'); // animowane wejście ekranu
    ekran.replaceChildren(tresc);
    ekran.className = 'ekran ' + klasa;
    ekran.scrollTop = 0;
    widok = { klucz, aktualizuj: w.aktualizuj || null };
    if (widok.aktualizuj) widok.aktualizuj(s);
  }

  function licznik(cls) {
    const e = el('span', cls || 'licznik', '');
    liczniki.push(e);
    return e;
  }

  // ───────────────────────── (021) temat do rundy graczy ─────────────────────────
  // Dok na dole ekranu, poza #ekran: zaproszenie „💡 Wymyśl temat”, arkusz z polem albo status tematu. Pokazuje się
  // tylko tam, gdzie gracz czeka (nie zasłania pytania, odpowiedzi ani wyboru), wpisany tekst przeżywa zmianę ekranu.
  const temat = { otwarty: false, wysylam: false, pominiety: false, gotowy: false };
  function czekamTeraz(s) {
    switch (s.faza) {
      case 'zaczynamy': case 'ataki': case 'odkrycie': case 'ranking': case 'konkurencja_wynik': return true;
      case 'kategoria': return !s.ja.wybieram;
      case 'odpowiedz': return s.ja.odpowiedz != null || !!wyslane || czasMinal(s);
      default: return false;
    }
  }
  function opisTematu(t) {
    switch (t.stan) {
      case 'czeka': return ['', '🤖 „' + t.tekst + '” — Bystrzak układa pytanie…'];
      case 'gotowe': return ['dobrze', '✔ Pytanie na temat „' + t.tekst + '” gotowe!'];
      case 'odrzucony': return ['zle', t.mozeZnowu ? '„' + t.tekst + '” nie przejdzie. Wybierz inny temat 👇' : '„' + t.tekst + '” nie przejdzie.'];
      case 'blad': return ['zle', t.mozeZnowu ? 'Nie wyszło z „' + t.tekst + '”. Spróbuj inny temat 👇' : 'Nie wyszło z „' + t.tekst + '”.'];
      default: return null;
    }
  }
  function initTemat() {
    if (temat.gotowy) return;
    temat.gotowy = true;
    $('temat-otworz').addEventListener('click', () => {
      temat.otwarty = true;
      odswiezTemat(stan);
      setTimeout(() => $('temat-pole').focus(), 50);
    });
    $('temat-anuluj').addEventListener('click', () => {
      temat.otwarty = false;
      temat.pominiety = true; // „Nie teraz” chowa zaproszenie do końca tej gry (status zostaje)
      $('temat-pole').blur();
      odswiezTemat(stan);
    });
    $('temat-arkusz').addEventListener('submit', (e) => {
      e.preventDefault();
      const tekst = $('temat-pole').value.trim();
      if (!tekst || temat.wysylam) return;
      if (!wyslij({ t: 'temat', tekst })) return komunikat('Brak połączenia — chwilka…');
      temat.wysylam = true;
      wibruj(30);
      $('temat-pole').blur();
      odswiezTemat(stan);
    });
  }
  function odswiezTemat(s) {
    initTemat();
    const dok = $('temat');
    const ai = s && s.ai;
    const t = s && s.ja ? s.ja.temat : null;
    if (t && temat.wysylam && t.stan === 'czeka') { temat.wysylam = false; temat.otwarty = false; $('temat-pole').value = ''; }
    if (s && s.faza === 'lobby') { temat.pominiety = false; temat.otwarty = false; temat.wysylam = false; }
    const zaproszenie = !!(ai && ai.zbieranie && (!t || t.mozeZnowu) && !temat.pominiety);
    const status = t && ai && ai.zbieranie ? opisTematu(t) : null;
    const widac = !!(s && s.ja && !s.pauza && (zaproszenie || status) && czekamTeraz(s));
    dok.hidden = !widac;
    document.body.classList.toggle('z-tematem', widac);
    if (!widac) return;
    const arkusz = zaproszenie && (temat.otwarty || temat.wysylam);
    $('temat-arkusz').hidden = !arkusz;
    $('temat-wyslij').disabled = temat.wysylam;
    $('temat-otworz').hidden = arkusz || !zaproszenie || !!(status && status[0] !== 'zle');
    const st = $('temat-status');
    st.hidden = !status || arkusz;
    if (status) { st.className = 'temat-chip temat-status ' + status[0]; st.textContent = status[1]; }
  }

  function render() {
    sprawdzLacze();
    const s = stan;
    if (pokazFormularz || !token()) {
      odswiezTemat(null);
      $('pasek').hidden = true;
      ustawCzas(false);
      return pokaz('dolacz', 'ekran-dolacz', ekranDolacz, s);
    }
    if (!dolaczony || !s || !s.ja) {
      odswiezTemat(null);
      // Czekamy na połączenie — zostaw ostatni ekran (przykryty wskaźnikiem), a na starcie pokaż „łączę”.
      if (!widok.klucz || widok.klucz === 'dolacz') {
        $('pasek').hidden = true;
        ustawCzas(false);
        pokaz('laczenie', 'ekran-laczenie', ekranLaczenie, s);
      }
      return;
    }
    const g = ja(s);
    if (g) {
      $('pasek').hidden = false;
      $('pasek-awatar').textContent = g.awatar;
      $('pasek-imie').textContent = g.imie;
      $('pasek-punkty').textContent = fmt(g.punkty) + ' pkt';
    }
    const kp = kluczPytania(s);
    if (wyslane && wyslane.klucz !== kp) wyslane = null;
    if (decyzjaWyslana && s.faza !== 'przeszkadzajki') decyzjaWyslana = null;
    ustawPauze(s);
    odswiezTemat(s);
    // (019) W pauzie pod zasłoną nic się nie rysuje i nie wysyła (`pokazano` dopiero po wznowieniu).
    if (s.pauza) return;

    switch (s.faza) {
      case 'lobby':
        ustawCzas(false);
        if (profil) return pokaz('profil', 'ekran-profil', ekranProfil, s);
        return pokaz('lobby', 'ekran-lobby', ekranLobby, s);
      case 'zaczynamy':
        ustawCzas(false);
        return pokaz('zaczynamy', 'ekran-pytanie', ekranZaczynamy, s);
      case 'kategoria': {
        ustawCzas(true);
        const k = s.kategoria || {};
        return pokaz(['kat', s.runda && s.runda.nr, s.ja.wybieram ? 'w' : 'n', k.wybrana].join('|'), 'ekran-kategoria', ekranKategoria, s);
      }
      case 'przeszkadzajki':
        ustawCzas(true);
        return pokaz('pzw|' + kp, 'ekran-przeszkadzajki', ekranPrzeszkadzajki, s);
      case 'ataki':
        ustawCzas(false);
        return pokaz('atk|' + kp, 'ekran-ataki', ekranAtaki, s);
      case 'pytanie':
        ustawCzas(false);
        return pokaz('pyt|' + kp, 'ekran-pytanie', ekranPytanie, s);
      case 'odpowiedz': {
        ustawCzas(true);
        const odp = s.ja.odpowiedz != null ? s.ja.odpowiedz : (wyslane ? wyslane.odp : null);
        if (odp != null) return pokaz('zap|' + kp, 'ekran-zapisane', ekranZapisane, s);
        if (s.pytanie.typ === 'liczba') pokaz('liczba|' + kp, 'ekran-liczba', ekranLiczba, s);
        else pokaz('odp|' + kp + '|' + s.ja.ukryte.join(','), 'ekran-odpowiedz', ekranOdpowiedz, s);
        return zglosPokazanie(s, kp);
      }
      case 'odkrycie':
        ustawCzas(false);
        return pokaz('odk|' + kp, 'ekran-odkrycie', ekranOdkrycie, s);
      case 'ranking':
        ustawCzas(false);
        return pokaz('rank|' + (s.runda ? s.runda.nr : ''), 'ekran-ranking', ekranRanking, s);
      case 'zaklad':
        ustawCzas(true);
        return pokaz('zak', 'ekran-zaklad', ekranZaklad, s);
      // (018) mini-konkurencje między rundami
      case 'konkurencja':
        ustawCzas(false);
        return pokaz('kzap|' + s.konkurencja.nr, 'ekran-konk', ekranKonkZapowiedz, s);
      case 'konkurencja_gra': {
        const kk = s.konkurencja;
        if (kk.rodzaj === 'refleks') { ustawCzas(false); return pokaz('kref|' + kk.nr, 'ekran-konk ekran-refleks', ekranRefleks, s); }
        const kl = kluczKonk(kk);
        const zagrane = s.ja.konkurencja.zagrane || (konkWyslane && konkWyslane.k === kl);
        // (022) etapy bez okna: siatka Zapamiętaj (patrz na TV) i odsłony po karcie / turze
        if (kk.etap === 'patrz') { ustawCzas(false); return pokaz('zpatrz|' + kl, 'ekran-konk', ekranZapPatrz, s); }
        if (kk.etap === 'odslona') {
          ustawCzas(false);
          return pokaz('kodsl|' + kl, 'ekran-konk ekran-odkrycie', kk.rodzaj === 'kto' ? ekranKtoOdslona : ekranZapOdslona, s);
        }
        ustawCzas(true);
        if (zagrane) return pokaz('kczek|' + kl, 'ekran-konk', ekranKonkCzekam, s);
        if (kk.rodzaj === 'kto' || kk.rodzaj === 'zapamietaj') {
          const bud = kk.etap === 'pisz' ? ekranKtoPisz : kk.etap === 'typuj' ? ekranKtoTypuj : ekranZapPytanie;
          pokaz('kgra|' + kl, 'ekran-konk' + (kk.etap === 'pisz' ? ' ekran-kto-pisz' : ''), bud, s);
          return zglosKonk(s);
        }
        pokaz('kgra|' + kk.nr, 'ekran-konk', kk.rodzaj === 'uloz' ? ekranUloz : ekranWiekszosc, s);
        return zglosKonk(s);
      }
      case 'konkurencja_wynik':
        ustawCzas(false);
        return pokaz('kwyn|' + s.konkurencja.nr, 'ekran-konk ekran-odkrycie', ekranKonkWynik, s); // (022) kolor na cały ekran jak odkrycie
      case 'koniec':
        ustawCzas(false);
        return pokaz('kon', 'ekran-koniec', ekranKoniec, s);
      default:
        ustawCzas(false);
        return pokaz('inne|' + s.faza, 'ekran-laczenie', ekranLaczenie, s);
    }
  }

  // ───────────────────────── ekrany ─────────────────────────

  function ekranLaczenie() {
    const w = el('div', 'srodek');
    w.append(maskotka('maskotka-duza'), logo(), el('div', 'kolko-ladowania'), el('p', 'podpis', 'Łączę z grą…'));
    return { el: w };
  }

  // Logo z /grafika/logo.svg (robi je TV), a gdy pliku brak — napis.
  function logo() {
    const box = el('div', 'logo-box');
    const napis = el('div', 'logo', 'Bystrzak');
    const img = el('img', 'logo-img');
    img.alt = 'Bystrzak';
    img.hidden = true;
    img.addEventListener('load', () => { if (img.naturalWidth) { img.hidden = false; napis.hidden = true; } });
    img.addEventListener('error', () => { img.remove(); });
    img.src = '/grafika/logo.svg';
    box.append(img, napis);
    return box;
  }

  // Maskotka gry (sowa z TV, /grafika/maskotka.svg) — inline SVG jak na TV, więc działają te same animacje
  // i nastroje z wspolne.css (klasy: macha | mysli | radosc).
  let maskotkaSvg = null;
  let maskotkaFetch = null;
  function maskotka(klasa) {
    const box = el('div', 'maskotka ' + (klasa || ''));
    box.setAttribute('aria-hidden', 'true');
    if (maskotkaSvg) { box.innerHTML = maskotkaSvg; return box; }
    if (!maskotkaFetch) {
      maskotkaFetch = fetch('/grafika/maskotka.svg').then((r) => (r.ok ? r.text() : '')).catch(() => '');
    }
    maskotkaFetch.then((svg) => { if (svg) { maskotkaSvg = svg; box.innerHTML = svg; } else box.remove(); });
    return box;
  }

  // Licznik punktów od 0 do celu.
  function odliczPunkty(e, cel, przyrostek) {
    const start = performance.now();
    const czas = 900;
    const krok = (t) => {
      const u = Math.min(1, (t - start) / czas);
      const v = Math.round(cel * (1 - Math.pow(1 - u, 3)));
      e.textContent = (v ? zeZnakiem(v) : '0') + przyrostek;
      if (u < 1 && e.isConnected) requestAnimationFrame(krok);
    };
    e.textContent = '0' + przyrostek;
    requestAnimationFrame(krok);
  }

  function konfetti(rodzic) {
    const kolory = ['#c6ff3d', '#ff3d8b', '#33e1ff', '#6c3df2', '#ffffff', '#ffd23f'];
    const box = el('div', 'konfetti');
    for (let i = 0; i < 70; i++) {
      const c = el('i');
      // tylko po bokach i z dryfem na zewnątrz — środek z napisem wyniku zostaje czysty
      const lewa = i % 2 === 0;
      c.style.left = (lewa ? Math.random() * 11 : 89 + Math.random() * 11) + '%';
      c.style.background = kolory[i % kolory.length];
      c.style.animationDelay = (Math.random() * 0.5) + 's';
      c.style.animationDuration = (1.8 + Math.random() * 1.4) + 's';
      c.style.setProperty('--dx', (lewa ? -1 : 1) * (Math.random() * 50) + 'px');
      c.style.setProperty('--obr', (Math.random() * 900 - 450) + 'deg');
      if (i % 3 === 0) c.style.borderRadius = '50%';
      box.append(c);
    }
    rodzic.append(box);
  }

  function ekranDolacz(s) {
    const w = el('form', 'dolacz');
    w.noValidate = true;
    w.append(logo());
    const info = el('p', 'podpis');
    const kodGry = el('p', 'kod-gry', 'Gra ');
    kodGry.append(el('b', '', KOD));
    w.append(kodGry, info);

    const etykieta = el('label', 'etykieta', 'Twoje imię');
    etykieta.htmlFor = 'imie';
    const pole = el('input', 'pole');
    pole.id = 'imie';
    pole.maxLength = K.MAX_IMIE;
    pole.autocomplete = 'off';
    pole.setAttribute('autocapitalize', 'words');
    pole.setAttribute('autocorrect', 'off');
    pole.spellcheck = false;
    pole.setAttribute('enterkeyhint', 'go');
    pole.placeholder = 'np. Ola';
    pole.value = pamiec(KLUCZ.imie) || '';
    w.append(etykieta, pole);

    w.append(el('div', 'etykieta', 'Wybierz awatar'));
    let awatar = pamiec(KLUCZ.awatar);
    if (!K.AWATARY.includes(awatar)) awatar = K.AWATARY[Math.floor(Math.random() * K.AWATARY.length)];
    w.append(siatkaAwatarow(awatar, (a) => { awatar = a; }));

    const graj = przycisk('wielki akcja', 'Graj!');
    graj.type = 'submit';
    w.append(graj);

    w.addEventListener('submit', (e) => {
      e.preventDefault();
      const imie = pole.value.replace(/\s+/g, ' ').trim();
      if (!imie) { komunikat('Wpisz swoje imię 🙂'); pole.focus(); return; }
      pamiec(KLUCZ.imie, imie);
      pamiec(KLUCZ.awatar, awatar);
      pole.blur();
      chceDolaczyc = true;
      zamowWakeLock();
      if (ws && ws.readyState === 1) dolacz();
      else polacz();
      aktualizuj();
    });

    function aktualizuj(st) {
      const sx = st || stan;
      graj.disabled = czekamNaWitaj;
      graj.textContent = czekamNaWitaj ? 'Dołączam…' : 'Graj!';
      if (sx && sx.faza && sx.faza !== 'lobby') info.textContent = 'Gra już trwa — wskakujesz od razu!';
      else if (sx && sx.gracze && sx.gracze.length) info.textContent = 'W grze: ' + sx.gracze.map((g) => g.awatar).join(' ');
      else info.textContent = 'Quiz na kanapę — grasz telefonem';
    }
    return { el: w, aktualizuj };
  }

  // (017) Siatka ~40 awatarów: zwarta, przewijana w pudełku (na małym ekranie przycisk „Graj!”/„Zapisz” zostaje
  // w zasięgu kciuka). Wybrany awatar przewija się do widoku.
  function siatkaAwatarow(wybrany, gdyWybor) {
    const pudelko = el('div', 'awatary-pudelko');
    const siatka = el('div', 'awatary');
    const zaznacz = () => {
      for (const b of siatka.children) {
        const tak = b.dataset.a === wybrany;
        b.classList.toggle('wybrany', tak);
        b.setAttribute('aria-pressed', tak ? 'true' : 'false');
      }
    };
    for (const a of K.AWATARY) {
      const b = przycisk('awatar', a, () => { wybrany = a; zaznacz(); wibruj(10); gdyWybor(a); });
      b.dataset.a = a;
      b.setAttribute('aria-label', 'Awatar ' + a);
      siatka.append(b);
    }
    zaznacz();
    pudelko.append(siatka);
    requestAnimationFrame(() => {
      const b = siatka.querySelector('.wybrany');
      if (b && pudelko.scrollHeight > pudelko.clientHeight) {
        pudelko.scrollTop = Math.max(0, b.offsetTop - (pudelko.clientHeight - b.offsetHeight) / 2);
      }
    });
    return pudelko;
  }

  const czysteImie = (x) => String(x || '').replace(/\s+/g, ' ').trim();

  // (017) Po `profil` serwer odsyła migawkę — gdy widać w niej nowe imię i awatar, zapisujemy je (powrót z tokenem
  // wyśle już nowe) i wracamy do lobby. Poza lobby edycja znika.
  function sprawdzProfil(s) {
    if (!profil) return;
    if (s.faza !== 'lobby') { profil = null; return; }
    const g = ja(s);
    if (!profil.wyslane || !g) return;
    if (g.imie === profil.imie && g.awatar === profil.awatar) {
      pamiec(KLUCZ.imie, g.imie);
      pamiec(KLUCZ.awatar, g.awatar);
      profil = null;
      wibruj(30);
      komunikat('Zapisane ✓');
    }
  }

  function ekranProfil(s) {
    const w = el('form', 'profil');
    w.noValidate = true;
    const podglad = el('div', 'profil-podglad');
    const duzy = el('div', 'awatar-duzy profil-awatar', profil.awatar);
    const nick = el('div', 'profil-nick', profil.imie || '…');
    podglad.append(duzy, nick);
    w.append(el('h1', 'tytul', 'Zmień siebie ✏️'), podglad);

    const etykieta = el('label', 'etykieta', 'Nick');
    etykieta.htmlFor = 'profil-imie';
    const pole = el('input', 'pole');
    pole.id = 'profil-imie';
    pole.maxLength = K.MAX_IMIE;
    pole.autocomplete = 'off';
    pole.setAttribute('autocapitalize', 'words');
    pole.setAttribute('autocorrect', 'off');
    pole.spellcheck = false;
    pole.setAttribute('enterkeyhint', 'done');
    pole.value = profil.imie;
    pole.addEventListener('input', () => {
      profil.imie = pole.value;
      nick.textContent = czysteImie(pole.value) || '…';
    });
    w.append(etykieta, pole);

    w.append(el('div', 'etykieta', 'Awatar'));
    w.append(siatkaAwatarow(profil.awatar, (a) => {
      profil.awatar = a;
      duzy.textContent = a;
      duzy.classList.remove('podmiana');
      void duzy.offsetWidth; // restart animacji
      duzy.classList.add('podmiana');
    }));

    const przyciski = el('div', 'profil-przyciski');
    const anuluj = przycisk('wielki drugi', 'Anuluj', () => { profil = null; pole.blur(); render(); });
    const zapisz = przycisk('wielki akcja', 'Zapisz ✓');
    zapisz.type = 'submit';
    przyciski.append(anuluj, zapisz);
    w.append(przyciski);

    w.addEventListener('submit', (e) => {
      e.preventDefault();
      if (profil.wyslane) return;
      const imie = czysteImie(pole.value);
      if (!imie) { komunikat('Wpisz swój nick 🙂'); pole.focus(); return; }
      const g = ja(stan);
      profil.imie = imie;
      if (g && g.imie === imie && g.awatar === profil.awatar) { profil = null; pole.blur(); return render(); }
      const msg = { t: 'profil', awatar: profil.awatar };
      if (!g || g.imie !== imie) msg.imie = imie;
      if (!wyslij(msg)) return komunikat('Brak połączenia — chwilka…');
      profil.wyslane = true;
      pole.blur();
      aktualizuj();
    });

    function aktualizuj() {
      if (!profil) return;
      zapisz.disabled = profil.wyslane;
      zapisz.textContent = profil.wyslane ? 'Zapisuję…' : 'Zapisz ✓';
    }
    return { el: w, aktualizuj };
  }

  function listaGraczy(s, limit) {
    const lista = el('div', 'gracze');
    const gracze = limit ? s.gracze.slice(0, limit) : s.gracze;
    for (const g of gracze) {
      const c = el('span', 'gracz' + (g.online ? '' : ' offline') + (s.ja && g.id === s.ja.id ? ' to-ja' : ''));
      c.style.setProperty('--kolor', g.kolor);
      c.append(el('span', 'gracz-awatar', g.awatar), el('span', 'gracz-imie', g.imie));
      if (g.id === s.vip) c.append(el('span', 'gracz-vip', '👑'));
      lista.append(c);
    }
    return lista;
  }

  function ekranLobby(s) {
    const w = el('div', 'kolumna');
    const g = ja(s);
    const gora = el('div', 'srodek rosnie');
    const duet = el('div', 'duet');
    const duzy = el('div', 'awatar-duzy skacze', g ? g.awatar : '🙂');
    duet.append(maskotka('maskotka-mala macha'), duzy);
    gora.append(duet, el('h1', 'tytul', 'Jesteś w grze!'));
    // (017) nick + „Zmień ✏️” — edycja nicku i awatara, tylko w lobby
    const ktoJa = el('div', 'ja-chip');
    const mojeImie = el('span', 'ja-imie', g ? g.imie : '');
    const zmien = przycisk('zmien', 'Zmień ✏️', () => {
      const teraz = ja(stan);
      if (!teraz) return;
      profil = { imie: teraz.imie, awatar: teraz.awatar, wyslane: false };
      wibruj(15);
      render();
    });
    zmien.setAttribute('aria-label', 'Zmień nick i awatar');
    ktoJa.append(mojeImie, zmien);
    gora.append(ktoJa);
    const tytulGry = el('p', 'podpis', s.zestaw && s.zestaw.tytul ? '„' + s.zestaw.tytul + '”' : '');
    gora.append(tytulGry);
    const miejsceListy = el('div', 'lista-miejsce');
    const dol = el('div', 'dol');
    w.append(gora, miejsceListy, dol);

    let ostatniVip = null;
    function aktualizuj(st) {
      const jaTeraz = ja(st);
      if (jaTeraz) {
        if (duzy.textContent !== jaTeraz.awatar) duzy.textContent = jaTeraz.awatar;
        if (mojeImie.textContent !== jaTeraz.imie) mojeImie.textContent = jaTeraz.imie;
      }
      miejsceListy.replaceChildren(el('div', 'etykieta', 'Gracze (' + st.gracze.length + ')'), listaGraczy(st));
      const jestemVip = st.vip === st.ja.id;
      if (jestemVip !== ostatniVip || !jestemVip) {
        ostatniVip = jestemVip;
        dol.replaceChildren();
        if (jestemVip) {
          dol.append(przycisk('wielki akcja', 'Zaczynamy!', (b) => {
            if (Date.now() < blokadaStartu) return;
            if (!wyslij({ t: 'start' })) return komunikat('Brak połączenia — chwilka…');
            blokadaStartu = Date.now() + 2500;
            wibruj(30);
            b.disabled = true;
            b.textContent = 'Startujemy…';
            setTimeout(() => { b.disabled = false; b.textContent = 'Zaczynamy!'; }, 2500);
          }));
          dol.append(el('p', 'podpis maly', 'Zaczynasz, gdy wszyscy są w grze'));
        } else {
          const vip = st.gracze.find((x) => x.id === st.vip);
          dol.append(el('p', 'czekaj', vip ? 'Czekamy, aż ' + vip.imie + ' ' + vip.awatar + ' zacznie grę…' : 'Czekamy na start…'));
        }
      }
    }
    return { el: w, aktualizuj };
  }

  function naglowekRundy(s) {
    const n = el('div', 'runda');
    if (s.pytanie && s.pytanie.final) n.append(el('span', 'znaczek final', 'FINAŁ'));
    else if (s.runda) {
      n.append(el('span', 'znaczek', 'Runda ' + s.runda.nr + '/' + s.runda.z));
      if (s.pytanieNr) n.append(el('span', 'znaczek ciemny', 'Pytanie ' + s.pytanieNr + '/' + s.pytanWRundzie));
      if (s.runda.mnoznik > 1) n.append(el('span', 'znaczek x2', 'Punkty ×' + s.runda.mnoznik));
    }
    return n;
  }

  function ekranKategoria(s) {
    const w = el('div', 'kolumna');
    const k = s.kategoria || { opcje: [] };
    w.append(naglowekRundy(s));
    // (021) Runda graczy — bez wyboru, plansza z tematami.
    if (s.runda && s.runda.graczy) {
      const sr = el('div', 'srodek rosnie obow-plansza');
      sr.append(el('div', 'obow-ikona', '🎤'));
      sr.append(el('h1', 'tytul', 'Runda graczy!'));
      sr.append(el('p', 'podpis', 'Pytania na wasze tematy'));
      const lista = el('div', 'graczy-tematy');
      for (const t of s.runda.tematy || []) lista.append(el('span', 'znaczek ciemny', t.awatar + ' ' + t.tekst));
      sr.append(lista);
      sr.append(el('p', 'podpis', 'Patrz na telewizor 👀'));
      w.append(sr);
      return { el: w };
    }
    const wyb = s.gracze.find((x) => x.id === k.wybierajacy);
    const jaWybieram = s.ja.wybieram;
    if (jaWybieram) {
      w.append(el('h1', 'tytul', 'Wybierz kategorię!'), el('p', 'podpis', '🎲 Los padł na Ciebie — pytania w tej rundzie będą z niej'));
      const lista = el('div', 'kategorie rosnie');
      let wybrano = false;
      k.opcje.forEach((nazwa, nr) => {
        const b = przycisk('kategoria-btn k' + nr, nazwa, (btn) => {
          if (wybrano) return;
          if (!wyslij({ t: 'kategoria', nr })) return komunikat('Brak połączenia — chwilka…');
          wybrano = true;
          wibruj(30);
          btn.classList.add('wybrana');
          for (const x of lista.children) if (x !== btn) x.disabled = true;
        });
        lista.append(b);
      });
      w.append(lista);
    } else if (k.wybrana != null) {
      const moja = k.wybierajacy === s.ja.id;
      const sr = el('div', 'srodek rosnie');
      sr.append(el('p', 'podpis', moja ? 'Twój wybór' : (wyb ? 'Wybór: ' + wyb.awatar + ' ' + wyb.imie : 'Kategoria:')));
      sr.append(el('div', 'kategoria-wybrana', k.opcje[k.wybrana]));
      sr.append(el('p', 'podpis', 'Patrz na telewizor 👀'));
      w.append(sr);
    } else {
      const sr = el('div', 'srodek rosnie');
      sr.append(el('div', 'awatar-duzy mysli', wyb ? wyb.awatar : '🤔'));
      sr.append(el('h1', 'tytul', (wyb ? wyb.imie : 'Ktoś') + ' wybiera kategorię…'));
      if (wyb) sr.append(el('p', 'podpis', '🎲 Bystrzak wylosował, kto wybiera'));
      const op = el('div', 'kategorie-podglad');
      for (const nazwa of k.opcje) op.append(el('span', 'znaczek ciemny', nazwa));
      sr.append(op);
      w.append(sr);
    }
    return { el: w };
  }

  function stanJokerow(s) {
    const g = ja(s);
    const q = s.pytanie;
    if (!g || !q || q.final || s.ja.odpowiedz != null) return null;
    const kp = kluczPytania(s);
    const polowaPasuje = q.typ === 'wybor' && q.odpowiedzi && q.odpowiedzi.length >= 4;
    return {
      podwojna: s.ja.podwojnaTeraz ? 'aktywny' : (g.jokery.podwojna ? (jokerWyslany.podwojna === kp ? 'wysylam' : 'dostepny') : 'brak'),
      polowa: s.ja.ukryte.length ? 'aktywny' : (g.jokery.polowa && polowaPasuje
        ? (jokerWyslany.polowa === kp ? 'wysylam' : (s.faza === 'odpowiedz' ? 'dostepny' : 'pozniej')) : 'brak'),
    };
  }

  // Przyciski jokerów; `kompakt` = mały pasek nad kafelkami.
  function jokery(kompakt) {
    const pas = el('div', 'jokery' + (kompakt ? ' kompakt' : ''));
    const opisy = {
      podwojna: { ikona: '×2', nazwa: 'Podwójna', aktywny: '×2 włączone!', pozniej: '' },
      polowa: { ikona: '½', nazwa: 'Pół na pół', aktywny: 'Pół na pół użyte', pozniej: 'przy odpowiedziach' },
    };
    const btn = {};
    for (const rodzaj of ['podwojna', 'polowa']) {
      const b = przycisk('joker', '', () => {
        if (!stan || b.disabled) return;
        const st = stanJokerow(stan);
        if (!st || st[rodzaj] !== 'dostepny') return;
        if (!wyslij({ t: 'joker', rodzaj })) return komunikat('Brak połączenia — chwilka…');
        wibruj(20);
        jokerWyslany[rodzaj] = kluczPytania(stan);
        aktualizuj(stan);
      });
      const ikona = el('span', 'joker-ikona', opisy[rodzaj].ikona);
      const nazwa = el('span', 'joker-nazwa', opisy[rodzaj].nazwa);
      const pod = el('span', 'joker-pod', '');
      const teksty = el('span', 'joker-teksty');
      teksty.append(nazwa, pod);
      b.append(ikona, teksty);
      btn[rodzaj] = { b, nazwa, pod };
      pas.append(b);
    }
    function aktualizuj(s) {
      const st = stanJokerow(s);
      pas.hidden = !st || (st.podwojna === 'brak' && st.polowa === 'brak');
      if (!st) return;
      for (const rodzaj of ['podwojna', 'polowa']) {
        const { b, nazwa, pod } = btn[rodzaj];
        const x = st[rodzaj];
        b.hidden = x === 'brak';
        b.disabled = x !== 'dostepny';
        b.className = 'joker j-' + rodzaj + ' s-' + x;
        nazwa.textContent = x === 'aktywny' ? opisy[rodzaj].aktywny : opisy[rodzaj].nazwa;
        pod.textContent = x === 'pozniej' ? opisy[rodzaj].pozniej : x === 'dostepny' ? 'raz na grę' : x === 'wysylam' ? '…' : '';
      }
    }
    return { el: pas, aktualizuj };
  }

  // (006) Plansza po starcie gry, zanim przyjdzie wybór kategorii.
  function ekranZaczynamy() {
    const w = el('div', 'kolumna');
    const sr = el('div', 'srodek rosnie');
    sr.append(maskotka('maskotka-srednia radosc'));
    sr.append(el('h1', 'tytul', 'Zaczynamy!'));
    sr.append(el('p', 'podpis', 'Patrz na telewizor 👀'));
    w.append(sr);
    return { el: w };
  }

  function ekranPytanie(s) {
    const w = el('div', 'kolumna');
    w.append(naglowekRundy(s));
    const sr = el('div', 'srodek rosnie');
    sr.append(el('div', 'kategoria-nazwa', s.pytanie.kategoria));
    if (s.pytanie.temat) { // (021)
      const od = el('div', 'temat-od', 'Temat od: ');
      od.append(el('b', '', s.pytanie.temat.awatar + ' ' + (s.pytanie.temat.id === s.ja.id ? 'Ciebie!' : s.pytanie.temat.imie)));
      sr.append(od);
    }
    sr.append(maskotka('maskotka-srednia mysli'));
    sr.append(el('h1', 'tytul', 'Patrz na telewizor 👀'));
    if (s.pytanie.final) {
      const st = el('p', 'podpis duzy');
      sr.append(st);
      w.append(sr);
      return { el: w, aktualizuj: (x) => { st.textContent = 'Twoja stawka: ' + fmt(x.ja.zaklad || 0) + ' pkt'; } };
    }
    sr.append(el('p', 'podpis', s.pytanie.typ === 'liczba' ? 'Za chwilę wpiszesz liczbę' : 'Za chwilę odpowiedzi'));
    w.append(sr);
    const j = jokery(false);
    w.append(j.el);
    return { el: w, aktualizuj: j.aktualizuj };
  }

  // ───────────────────────── pułapki, w kodzie „przeszkadzajki” (007, 010, 012) ─────────────────────────

  const PZ = K.PRZESZKADZAJKI || {};
  // (010) Wysłana decyzja { klucz, cel? albo tarcza? } — pokazujemy ją od razu, zanim przyjdzie migawka.
  let decyzjaWyslana = null;
  const nazwaGracza = (s, id) => { const g = s.gracze.find((x) => x.id === id); return g ? g.awatar + '\u00a0' + g.imie : '?'; };
  const imieGracza = (s, id) => { const g = s.gracze.find((x) => x.id === id); return g ? g.imie : '?'; };

  function kartaTarczy() {
    const e = el('div', 'pz-karta k-tarcza');
    const teksty = el('span', 'pz-karta-teksty');
    teksty.append(el('b', 'pz-karta-nazwa', PZ.tarcza.nazwa), el('span', 'pz-karta-opis', PZ.tarcza.opis));
    e.append(el('span', 'pz-karta-ikona', PZ.tarcza.ikona), teksty);
    return e;
  }

  // (012) Faza wyboru: jedno tapnięcie w gracza = rzut, albo Tarcza zamiast rzutu. Kafelki stoją w miejscu przez całą
  // fazę (zmienia się tylko ich stan); przebudowa tylko, gdy ktoś dojdzie albo zniknie.
  function ekranPrzeszkadzajki(s0) {
    const w = el('div', 'kolumna');
    const srodek = el('div', 'kolumna');
    w.append(naglowekRundy(s0), srodek);
    const kp = kluczPytania(s0);
    let kl = '';
    let ile = null;
    const kafle = new Map(); // id → przycisk celu
    // Tapnięcie wymierzone w poprzedni ekran (albo w kafelek, który właśnie się przesunął) nie może wybrać ofiary:
    // decyzji nie da się cofnąć. Dlatego chwilę po każdej zmianie układu, także po wejściu na ekran, nic nie reaguje.
    const BLOKADA_MS = 400;
    let blokadaDo = 0;
    srodek.addEventListener('click', (e) => {
      if (performance.now() < blokadaDo) { e.stopPropagation(); e.preventDefault(); }
    }, true);

    function wyslijDecyzje(msg, zapis) {
      if (!stan || decyzjaWyslana) return;
      if (!wyslij(msg)) return komunikat('Brak połączenia — chwilka…');
      decyzjaWyslana = Object.assign({ klucz: kp }, zapis);
      wibruj([20, 30, 40]);
      aktualizuj(stan);
    }

    function widokWyboru(s) {
      srodek.append(el('h1', 'tytul cel-tytul', 'W kogo rzucasz?'));
      const inni = s.gracze.filter((x) => x.id !== s.ja.id);
      const n = inni.length;
      const kol = n <= 1 ? 1 : n <= 4 ? 2 : n <= 15 ? 3 : 4;
      const siatka = el('div', 'cel-siatka kol' + kol);
      siatka.style.setProperty('--kol', kol);
      siatka.style.setProperty('--rz', Math.ceil(n / kol) || 1);
      kafle.clear();
      const reszta = n % kol; // niepełny ostatni rząd stoi na środku (siatka ma 2 ślady na kolumnę)
      inni.forEach((g, i) => {
        const b = przycisk('cel', '', () => wyslijDecyzje({ t: 'rzut', cel: g.id }, { cel: g.id }));
        b.style.setProperty('--kolor', g.kolor);
        b.append(el('span', 'cel-awatar', g.awatar), el('span', 'cel-imie', g.imie), el('span', 'cel-uwaga'));
        if (reszta && i === n - reszta) b.style.gridColumnStart = kol - reszta + 1;
        kafle.set(g.id, b);
        siatka.append(b);
      });
      srodek.append(siatka);
      if (s.ja && (s.gracze.find((g) => g.id === s.ja.id) || {}).tarcza) {
        const t = przycisk('pz-tarcza', '', () => wyslijDecyzje({ t: 'tarcza' }, { tarcza: true }));
        const opis = el('span', 'pz-tarcza-teksty');
        opis.append(el('b', '', 'Tarcza, raz na grę'), el('span', '', 'Zamiast rzutu. Nic cię nie trafi.'));
        t.append(el('span', 'pz-tarcza-ikona', PZ.tarcza.ikona), opis);
        srodek.append(t);
      } else srodek.append(el('p', 'podpis maly', 'Tarcza już zużyta'));
    }
    function widokPo(s, decyzja) {
      const sr = el('div', 'srodek rosnie');
      if (decyzja.tarcza) {
        sr.append(kartaTarczy(), el('h1', 'tytul', 'Tarcza w górze!'));
      } else {
        const g = s.gracze.find((x) => x.id === decyzja.cel) || { awatar: '?', imie: '?', kolor: '#fff' };
        const box = el('div', 'rzucone');
        box.style.setProperty('--kolor', g.kolor);
        box.append(el('span', 'rzucone-awatar', g.awatar), el('span', 'rzucone-paczka', '?'));
        sr.append(box, el('p', 'podpis duzy rzucone-imie', g.imie), el('h1', 'tytul', 'Poleciało!'), el('p', 'podpis duzy', 'Co to będzie?'));
      }
      ile = el('p', 'podpis');
      sr.append(ile);
      srodek.append(sr);
    }

    function aktualizuj(s) {
      if (!s || s.faza !== 'przeszkadzajki' || !s.ja) return;
      const zSerwera = s.ja.rzut ? { cel: s.ja.rzut.cel } : s.ja.tarczaTeraz ? { tarcza: true } : null;
      const decyzja = zSerwera || (decyzjaWyslana && decyzjaWyslana.klucz === kp ? decyzjaWyslana : null);
      const krok = decyzja ? 'po|' + (decyzja.tarcza ? 'tarcza' : decyzja.cel) : 'wybor|' + s.gracze.map((g) => g.id).join(',');
      if (krok !== kl) {
        blokadaDo = performance.now() + BLOKADA_MS;
        kl = krok;
        ile = null;
        srodek.replaceChildren();
        if (decyzja) widokPo(s, decyzja); else widokWyboru(s);
        srodek.classList.remove('wejscie'); void srodek.offsetWidth; srodek.classList.add('wejscie');
      }
      if (!decyzja) {
        for (const g of s.gracze) {
          const b = kafle.get(g.id);
          if (!b) continue;
          const pelny = s.ja.pelneCele.includes(g.id);
          b.disabled = pelny;
          b.classList.toggle('offline', !g.online);
          b.lastChild.textContent = pelny ? 'ma dość' : g.online ? '' : 'offline';
        }
      }
      if (ile) {
        const online = s.gracze.filter((g) => g.online);
        const gotowi = online.filter((g) => g.zdecydowal || g.id === s.ja.id).length;
        ile.textContent = gotowi >= online.length ? 'Wszyscy gotowi!' : 'Gotowe ' + gotowi + ' z ' + online.length + ', czekamy na resztę…';
      }
    }
    return { el: w, aktualizuj };
  }

  // (010, 012) Odsłonięcie: co leci we mnie, co z moim rzutem; pozostali — krótka lista. Pułapki kręcą się i stają w tej
  // samej chwili co na TV. Imion nie odmieniamy.
  function ekranAtaki(s) {
    const w = el('div', 'kolumna pz-ataki');
    w.append(naglowekRundy(s));
    const wpisy = K.wpisyAtakow(s.rzuty);
    const ataki = wpisy.filter((r) => r.rodzaj !== 'tarcza');
    const naMnie = ataki.filter((r) => r.cel === s.ja.id);
    const moj = ataki.find((r) => r.od === s.ja.id);
    const samaTarcza = wpisy.some((r) => r.rodzaj === 'tarcza' && r.od === s.ja.id);
    const minelo = s.koniecFazy == null ? 0 : Math.max(0, s.dlugoscFazy - (s.koniecFazy - s.teraz));
    const staje = (r) => wpisy.indexOf(r) * (s.krokAtaku || 0) + (s.animacjaAtaku || 2000) / 2; // ms od startu fazy
    const trafia = (r) => staje(r) + (s.animacjaAtaku || 2000) / 4; // jak --hit na TV
    // Trafienie albo odbicie widać dopiero w chwili uderzenia na TV; wcześniej oba wyglądają tak samo, bo inaczej
    // telefon zdradzałby cudzą Tarczę. zbuduj(wynik: bool, ileMinelo) → element
    const odslon = (r, zbuduj) => {
      const za = trafia(r) - minelo;
      if (za <= 0) return zbuduj(true, minelo);
      const e = zbuduj(false, minelo);
      setTimeout(() => { if (w.isConnected) e.replaceWith(zbuduj(true, trafia(r))); }, za);
      return e;
    };
    const losuj = (e, r, ms = minelo) => {
      e.style.setProperty('--start', -Math.round(ms) + 'ms');
      e.style.setProperty('--los', Math.round(staje(r)) + 'ms');
      return e;
    };
    const beben = (r) => {
      const b = el('span', 'beben');
      const t = el('span');
      for (const ik of K.ikonyLosowania(r.rodzaj, wpisy.indexOf(r))) t.append(el('i', '', ik));
      b.append(t);
      return b;
    };
    const poLosie = (tag, klasa, tekst) => { const e = el(tag, klasa + ' po-losie'); e.append(el('span', '', tekst)); return e; };
    const sr = el('div', 'srodek rosnie');
    for (const r of naMnie) {
      const p = PZ[r.rodzaj];
      const b = losuj(el('div', 'atak-naMnie k-' + (r.zablokowane ? 'tarcza odbite' : r.rodzaj)), r);
      const co = el('span', 'atak-co');
      co.append(beben(r), poLosie('span', 'atak-nazwa', p.nazwa + (r.zablokowane ? '' : '!')));
      b.append(el('span', 'atak-kto', r.zablokowane ? 'Tarcza zablokowała!' : nazwaGracza(s, r.od) + ' rzuca w\u00a0ciebie:'), co,
        r.zablokowane ? el('span', 'atak-opis', 'rzuca: ' + nazwaGracza(s, r.od)) : poLosie('span', 'atak-opis', p.opis));
      sr.append(b);
    }
    if (samaTarcza) sr.append(kartaTarczy(), el('p', 'podpis duzy', 'Tym razem nikt cię nie atakuje'));
    if (moj) {
      const p = PZ[moj.rodzaj];
      sr.append(odslon(moj, (wynik, ms) => {
        const odbite = wynik && moj.zablokowane;
        const b = losuj(el('div', 'atak-moj' + (odbite ? ' odbite' : '')), moj, ms);
        const ikona = el('span', 'atak-moj-ikona');
        ikona.append(beben(moj));
        b.append(ikona, poLosie('b', '', odbite ? imieGracza(s, moj.cel) + ' ma Tarczę!' : p.nazwa + (wynik ? ': trafione!' : '…')),
          el('span', 'atak-moj-opis', odbite ? 'Odbite: ' + p.nazwa : '→\u00a0' + nazwaGracza(s, moj.cel)));
        return b;
      }));
    }
    if (!naMnie.length && !moj && !samaTarcza) {
      sr.append(el('h1', 'tytul', 'Kto kogo atakuje'));
      const lista = el('div', 'atak-lista');
      const MAX = 5;
      for (const r of wpisy.slice(0, MAX)) {
        lista.append(odslon(r, (wynik, ms) => {
          const odbite = wynik && r.zablokowane;
          const li = losuj(el('div', 'atak-wiersz' + (odbite ? ' odbite' : '')), r, ms);
          const ik = el('span', 'atak-ik');
          ik.append(r.rodzaj === 'tarcza' ? PZ.tarcza.ikona : beben(r));
          li.append(el('span', 'atak-imie', nazwaGracza(s, r.od)), ik,
            el('span', 'atak-imie', r.rodzaj === 'tarcza' ? 'ma Tarczę' : (odbite ? '🛡️ ' : '') + nazwaGracza(s, r.cel)));
          return li;
        }));
      }
      sr.append(lista);
      if (wpisy.length > MAX) sr.append(el('p', 'podpis', '+' + (wpisy.length - MAX) + ' na telewizorze 👀'));
    }
    w.append(sr, el('p', 'podpis', 'Zaraz pytanie. Patrz na telewizor'));
    for (const r of naMnie) {
      const za = staje(r) - minelo;
      if (!r.zablokowane && za > 0) setTimeout(() => { if (w.isConnected) wibruj([80, 40, 80]); }, za);
    }
    return { el: w };
  }

  // Ile ms minęło od narysowania przycisków tego pytania (efekty liczone od pokazania — joker „pół na pół”
  // przebudowuje ekran, ale mgła/ślimak nie startują od nowa).
  function odPokazania(s) {
    return pokazanie && pokazanie.klucz === kluczPytania(s) ? Math.max(0, perf() - pokazanie.t0) : 0;
  }

  // Efekty przeszkadzajek na ekranie odpowiedzi. pole = .kafelki albo .klawiatura; zwraca f() → czy przyciski
  // jeszcze zablokowane (ślimak).
  function efektyPrzeszkadzajek(s, w, pole, poBanerze) {
    const lista = (s.ja && s.ja.przeszkadzajki) || [];
    if (!lista.length) return () => false;
    const rodzaje = {};
    for (const p of lista) if (!rodzaje[p.rodzaj]) rodzaje[p.rodzaj] = p;
    const minelo = odPokazania(s);
    const pierwszyRaz = minelo < 300;
    // baner: „🌫️ Mgła od Ola!”
    const baner = el('div', 'baner-pz' + (pierwszyRaz ? ' wlot' : ''));
    for (const p of lista) {
      const d = PZ[p.rodzaj] || { ikona: '?', nazwa: p.rodzaj };
      const wpis = el('span', 'baner-wpis k-' + p.rodzaj);
      // imion nie odmieniamy („od Ola”) — więc „Mgła! · Ola”
      wpis.append(el('span', 'baner-ikona', d.ikona), el('b', '', d.nazwa + '!'), el('span', 'baner-od', 'od: ' + (s.gracze.find((g) => g.id === p.od) || { imie: '?' }).imie));
      baner.append(wpis);
    }
    poBanerze.after(baner);
    if (pierwszyRaz) wibruj([90, 50, 90]);
    pole.classList.add('pz');
    const klawiatura = pole.classList.contains('klawiatura');
    // 🪞 Lustro: teksty (cyfry) w lustrzanym odbiciu
    if (rodzaje.lustro) pole.classList.add('lustro');
    // 🌫️ Mgła: nakładka, która sama rzednie (nie łapie dotyku)
    if (rodzaje.mgla) {
      const ms = rodzaje.mgla.ms || 4000;
      if (minelo < ms) {
        const m = el('div', 'mgla');
        for (let i = 0; i < 7; i++) {
          const k = el('i');
          k.style.left = (i * 16 - 10) + '%';
          k.style.top = ((i * 37) % 80) + '%';
          k.style.animationDelay = (-i * 0.7) + 's';
          m.append(k);
        }
        m.style.animationDuration = ms + 'ms';
        m.style.animationDelay = -minelo + 'ms';
        pole.append(m);
        m.addEventListener('animationend', (e) => { if (e.target === m) m.remove(); });
      }
    }
    // 🐌 Ślimak: przyciski budzą się po `ms` (czas i tak liczy się od pokazania)
    let spiDo = 0;
    if (rodzaje.slimak) {
      const ms = rodzaje.slimak.ms || 2000;
      const zostalo = ms - minelo;
      if (zostalo > 0) {
        spiDo = performance.now() + zostalo;
        pole.classList.add('spi');
        const pas = el('div', 'slimak-pas');
        const tor = el('div', 'slimak-tor');
        const sl = el('span', 'slimak-ikona', '🐌');
        sl.style.animationDuration = ms + 'ms';
        sl.style.animationDelay = -minelo + 'ms';
        tor.append(sl);
        pas.append(tor, el('span', 'slimak-napis', 'Ślimak… przyciski zaraz się obudzą'));
        pole.append(pas);
        setTimeout(() => { pole.classList.remove('spi'); pas.classList.add('znika'); setTimeout(() => pas.remove(), 300); }, zostalo);
      }
    }
    // 🎠 Karuzela: kafelki jeżdżą po okręgu (kolor, kształt i odpowiedź razem); na klawiaturze mieszają się cyfry
    if (rodzaje.karuzela) {
      const co = rodzaje.karuzela.ms || 1200;
      const timer = setInterval(() => {
        if (!pole.isConnected) { clearInterval(timer); return; }
        if (klawiatura) mieszajCyfry(pole); else krecKafelki(pole);
      }, co);
      pole.classList.add('karuzela');
    }
    // 🫨 Trzęsienie (020): kafelki drżą i uciekają spod palca; na klawiaturze trzęsie się cały panel
    const poOdskoku = rodzaje.trzesienie ? trzesienie(s, pole, klawiatura, rodzaje.trzesienie.ms || 3000, minelo) : () => false;
    // f(przycisk) → czy tapnięcie w ten przycisk ma być zignorowane
    return (b) => performance.now() < spiDo || poOdskoku(b);
  }

  // ───── (020) 🫨 Trzęsienie ─────
  // Co TRZES_KROK ms każdy kafelek dostaje nowe przesunięcie (left/top — `translate` zajmuje karuzela, `transform`
  // wciśnięcie) i przechył --obr (CSS dokłada do niego drżenie). Odskok: przy dotknięciu kafelek czasem ucieka tak,
  // żeby palec był już poza nim; tapnięcie liczy się, jeśli palec puszczono na kafelku (w jego miejscu po odskoku).
  const TRZES_KROK = 700;
  const TRZES_ODSKOKI = 2;  // najwyżej tyle odskoków na pytanie
  const TRZES_SZANSA = 0.4; // szansa odskoku przy dotknięciu
  let trzesStan = null;     // { klucz, odskoki } — per pytanie: przebudowa ekranu nie daje nowych odskoków

  function trzesienie(s, pole, klawiatura, ms, minelo) {
    const zostalo = ms - minelo;
    if (zostalo <= 0) return () => false;
    const kp = kluczPytania(s);
    if (!trzesStan || trzesStan.klucz !== kp) trzesStan = { klucz: kp, odskoki: 0 };
    const stanT = trzesStan;
    const lagodnie = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (minelo < 300) wibruj([70, 40, 110, 40, 70, 60, 160]);
    pole.classList.add('trzesie');
    if (lagodnie) pole.classList.add('lagodnie');
    // pył sypiący się z góry (nie łapie dotyku)
    const pyl = el('div', 'trzes-pyl');
    for (let i = 0; i < 12; i++) {
      const k = el('i');
      k.style.left = (4 + ((i * 53) % 92)) + '%';
      k.style.animationDelay = (-((i * 0.37) % 1.4)).toFixed(2) + 's';
      k.style.setProperty('--dx', ((i % 3) - 1) * 14 + 'px');
      pyl.append(k);
    }
    pole.append(pyl);

    const kafle = klawiatura ? [] : [...pole.querySelectorAll('.kafel')];
    const skok = (a) => (Math.random() < 0.5 ? -1 : 1) * a * (0.35 + Math.random() * 0.65);
    const przesun = (k, x, y, obr) => {
      k.style.left = x.toFixed(1) + 'px';
      k.style.top = y.toFixed(1) + 'px';
      k.style.setProperty('--obr', obr.toFixed(2) + 'deg');
    };
    let trwa = true;
    function krok() {
      if (!pole.isConnected) { koniec(true); return; }
      if (klawiatura) {
        pole.classList.remove('wstrzas');
        void pole.offsetWidth;
        pole.classList.add('wstrzas');
        return;
      }
      for (const k of kafle) {
        k.classList.remove('odskok');
        if (lagodnie) przesun(k, skok(3), skok(2), 0);
        else przesun(k, skok(14), skok(10), skok(3.5));
      }
    }

    // Odskok spod palca: kafelek przesuwa się wzdłuż osi, na której palcu najbliżej do krawędzi (w granicach pola).
    let odskok = null; // { k, l, r, t, b, do } — miejsce kafelka po odskoku
    let punkt = null;  // gdzie puszczono palec
    pole.addEventListener('pointerdown', (ev) => {
      punkt = null;
      const k = ev.target.closest && ev.target.closest('.kafel');
      if (!k || k.disabled || !trwa || lagodnie || stanT.odskoki >= TRZES_ODSKOKI || Math.random() > TRZES_SZANSA) return;
      const q = k.getBoundingClientRect();
      const P = pole.getBoundingClientRect();
      const M = 14;
      const opcje = [[ev.clientX - q.left + M, 0], [-(q.right - ev.clientX + M), 0], [0, ev.clientY - q.top + M], [0, -(q.bottom - ev.clientY + M)]]
        .filter(([dx, dy]) => q.left + dx >= P.left - 12 && q.right + dx <= P.right + 12 && q.top + dy >= P.top - 12 && q.bottom + dy <= P.bottom + 12)
        .sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]));
      if (!opcje.length) return;
      const [dx, dy] = opcje[0];
      stanT.odskoki++;
      k.classList.add('odskok');
      przesun(k, (parseFloat(k.style.left) || 0) + dx, (parseFloat(k.style.top) || 0) + dy, skok(7));
      odskok = { k, l: q.left + dx, r: q.right + dx, t: q.top + dy, b: q.bottom + dy, do: performance.now() + 1000 };
      wibruj(25);
    }, true);
    pole.addEventListener('pointerup', (ev) => { punkt = [ev.clientX, ev.clientY]; }, true);

    const timer = setInterval(krok, TRZES_KROK);
    const stop = setTimeout(() => koniec(false), zostalo);
    krok();
    function koniec(odlaczone) {
      if (!trwa) return;
      trwa = false;
      clearInterval(timer);
      clearTimeout(stop);
      if (odlaczone) return;
      // uspokojenie: kafelki wracają na miejsce sprężynką, pył opada
      pole.classList.remove('trzesie', 'wstrzas');
      pole.classList.add('uspokaja');
      for (const k of kafle) { k.classList.remove('odskok'); przesun(k, 0, 0, 0); }
      pyl.classList.add('znika');
      setTimeout(() => {
        pyl.remove();
        pole.classList.remove('uspokaja');
        for (const k of kafle) { k.style.left = ''; k.style.top = ''; k.style.removeProperty('--obr'); }
      }, 600);
    }
    // Tapnięcie w kafelek, który właśnie odskoczył, liczy się tylko, gdy palec puszczono na jego nowym miejscu.
    return (b) => {
      if (!odskok || odskok.k !== b || performance.now() > odskok.do || !punkt) return false;
      const [x, y] = punkt;
      return !(x >= odskok.l && x <= odskok.r && y >= odskok.t && y <= odskok.b);
    };
  }

  // Kolejka miejsc „po okręgu” w siatce kafelków (1 kolumna: w dół; 2 kolumny: zgodnie z ruchem wskazówek).
  function pierscien(n, kol) {
    if (kol === 1) return Array.from({ length: n }, (_, i) => i);
    const r = [0];
    for (let i = 1; i < n; i += 2) r.push(i);
    for (let i = (n - 1) % 2 === 0 ? n - 1 : n - 2; i > 0; i -= 2) r.push(i);
    return r;
  }
  function krecKafelki(pole) {
    const kafle = [...pole.querySelectorAll('.kafel')];
    const n = kafle.length;
    if (n < 2) return;
    const kol = getComputedStyle(pole).gridTemplateColumns.split(' ').length;
    const ring = pierscien(n, kol);
    const przed = kafle.map((k) => k.getBoundingClientRect());
    kafle.forEach((k, i) => {
      const slot = k.dataset.slot != null ? Number(k.dataset.slot) : i;
      const nast = ring[(ring.indexOf(slot) + 1) % ring.length];
      k.dataset.slot = nast;
      k.style.order = nast;
    });
    kafle.forEach((k, i) => {
      const po = k.getBoundingClientRect();
      k.style.transition = 'none';
      k.style.translate = (przed[i].left - po.left) + 'px ' + (przed[i].top - po.top) + 'px';
      void k.offsetWidth;
      k.style.transition = 'translate .55s cubic-bezier(.5, 0, .3, 1.3)';
      k.style.translate = '0 0';
    });
  }
  function mieszajCyfry(pole) {
    const klawisze = [...pole.querySelectorAll('.klawisz.cyfra')];
    const cyfry = klawisze.map((k) => k.dataset.k);
    for (let i = cyfry.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cyfry[i], cyfry[j]] = [cyfry[j], cyfry[i]];
    }
    klawisze.forEach((k, i) => {
      k.dataset.k = cyfry[i];
      k.classList.remove('kreci');
      void k.offsetWidth;
      k.classList.add('kreci');
      setTimeout(() => { k.textContent = cyfry[i]; }, 150); // zmiana w połowie obrotu
    });
  }

  function wyslijOdpowiedz(s, wiadomosc, odp) {
    if (!dolaczony || !s.ja) return false;
    const kp = kluczPytania(s);
    if (wyslane && wyslane.klucz === kp) return false;
    if (s.ja.odpowiedz != null) return false;
    // (008) Po własnym terminie (`ja.koniecOdpowiedzi` z serwera albo własny pasek) nie wysyłamy — serwer i tak odrzuci.
    if (czasMinal(s)) { komunikat('Czas minął'); return false; }
    const wl = wlasnyCzas(s);
    // (006) Czas zmierzony tutaj (od pokazania przycisków do tapnięcia); serwer sprawdza go ze swoim.
    if (wl && !pokazanie.czeka) wiadomosc = Object.assign({}, wiadomosc, { czasMs: Math.round(performance.now() - pokazanie.t0) });
    if (!wyslij(Object.assign({ t: 'odpowiedz' }, wiadomosc))) { komunikat('Brak połączenia — chwilka…'); return false; }
    wyslane = { klucz: kp, odp, wiadomosc };
    wibruj(40);
    render();
    return true;
  }

  function gornyPasek(s) {
    const p = el('div', 'gora-odp');
    p.append(el('span', 'kategoria-mala', s.pytanie.final ? 'FINAŁ · ' + s.pytanie.kategoria : s.pytanie.kategoria));
    p.append(licznik('licznik'));
    p.append(el('span', 'czas-minal-napis', '⏱ Czas minął')); // (008) widoczne z klasą .po-czasie na #ekran
    return p;
  }

  function ekranOdpowiedz(s) {
    const w = el('div', 'kolumna');
    w.append(gornyPasek(s));
    const j = jokery(true);
    w.append(j.el);
    const odp = s.pytanie.odpowiedzi || [];
    const siatka = el('div', 'kafelki n' + odp.length + (s.pytanie.prawdaFalsz ? ' pf' : ''));
    let klik = false;
    let spi = () => false;
    odp.forEach((tekst, nr) => {
      const ukryty = s.ja.ukryte.includes(nr);
      const b = przycisk('kafel odp-' + nr + (ukryty ? ' ukryty' : ''), '', () => {
        if (klik || ukryty || !stan || spi(b)) return;
        if (wyslijOdpowiedz(stan, { nr }, nr)) klik = true;
      });
      b.disabled = ukryty;
      b.append(el('span', 'ksztalt', K.KSZTALTY[nr]), el('span', 'kafel-tekst ' + rozmiarTekstu(tekst), tekst));
      siatka.append(b);
    });
    w.append(siatka);
    spi = efektyPrzeszkadzajek(s, w, siatka, j.el); // (007)
    return { el: w, aktualizuj: j.aktualizuj };
  }

  function ekranLiczba(s) {
    const w = el('div', 'kolumna');
    w.append(gornyPasek(s));
    const j = jokery(true);
    w.append(j.el);
    let wpis = '';
    const wysw = el('div', 'wyswietlacz');
    const wartosc = el('span', 'wartosc');
    const jedn = el('span', 'jednostka', s.pytanie.jednostka || '');
    wysw.append(wartosc, jedn);
    w.append(wysw);
    const tol = s.pytanie.tolerancja; // (010) jaki błąd jeszcze punktuje — bez zdradzania wartości
    if (tol) w.append(el('p', 'podpis tolerancja', tol.lata != null ? 'Liczy się do ' + tol.lata + ' lat różnicy' : 'Liczy się do ' + tol.procent + '% różnicy'));
    const klaw = el('div', 'klawiatura');
    let spi = () => false;
    const wyslijBtn = przycisk('klawisz wyslij', 'Wyślij', () => {
      if (!/\d/.test(wpis) || !stan || spi(wyslijBtn)) return;
      const txt = wpis.replace(/,$/, '');
      wyslijOdpowiedz(stan, { liczba: txt.replace(',', '.') }, txt);
    });
    function odswiez() {
      wartosc.textContent = wpis ? wpis.replace('-', '−') : '';
      wysw.classList.toggle('pusty', !wpis);
      wartosc.dataset.placeholder = 'Wpisz liczbę';
      wyslijBtn.disabled = !/\d/.test(wpis);
      wysw.classList.toggle('dlugi', wpis.length > 8);
    }
    const klawisze = ['1', '2', '3', '⌫', '4', '5', '6', '−', '7', '8', '9', ',', '0'];
    for (const kl0 of klawisze) {
      const b = przycisk('klawisz' + (kl0 === '⌫' ? ' kasuj' : '') + (kl0 === '0' ? ' zero' : '') + (/\d/.test(kl0) ? ' cyfra' : ' znak'), kl0, () => {
        if (spi(b)) return;
        const kl = b.dataset.k; // (007) karuzela miesza cyfry między klawiszami
        if (kl === '⌫') wpis = wpis.slice(0, -1);
        else if (kl === '−') wpis = wpis.startsWith('-') ? wpis.slice(1) : '-' + wpis;
        else if (kl === ',') { if (!wpis.includes(',')) wpis = (/\d$/.test(wpis) ? wpis : wpis + '0') + ','; }
        else if (wpis.replace(/[-,]/g, '').length < 12) wpis = (wpis === '0' ? '' : wpis === '-0' ? '-' : wpis) + kl;
        odswiez();
      });
      b.dataset.k = kl0;
      if (kl0 === '⌫') b.setAttribute('aria-label', 'Kasuj');
      klaw.append(b);
    }
    klaw.append(wyslijBtn);
    w.append(klaw);
    spi = efektyPrzeszkadzajek(s, w, klaw, j.el); // (007)
    odswiez();
    return { el: w, aktualizuj: j.aktualizuj };
  }

  function ekranZapisane(s) {
    const w = el('div', 'kolumna');
    w.append(gornyPasek(s));
    const sr = el('div', 'srodek rosnie');
    sr.append(el('div', 'ptaszek', '✔'), el('h1', 'tytul', 'Zapisane!'));
    const odp = s.ja.odpowiedz != null ? s.ja.odpowiedz : wyslane.odp;
    if (s.pytanie.typ === 'liczba') {
      sr.append(el('div', 'wybrana-liczba', String(odp).replace('.', ',').replace('-', '−') + (s.pytanie.jednostka ? ' ' + s.pytanie.jednostka : '')));
    } else {
      const nr = Number(odp);
      const k = el('div', 'kafel maly odp-' + nr);
      k.append(el('span', 'ksztalt', K.KSZTALTY[nr]), el('span', 'kafel-tekst ' + rozmiarTekstu(s.pytanie.odpowiedzi[nr]), s.pytanie.odpowiedzi[nr]));
      sr.append(k);
    }
    const x2 = el('div', 'znaczek x2', 'Podwójna ×2 włączona');
    sr.append(x2);
    const ile = el('p', 'podpis');
    sr.append(ile);
    w.append(sr);
    function aktualizuj(st) {
      x2.hidden = !st.ja.podwojnaTeraz;
      const online = st.gracze.filter((g) => g.online);
      const odp = online.filter((g) => g.odpowiedzial || g.id === st.ja.id).length;
      ile.textContent = odp >= online.length ? 'Wszyscy odpowiedzieli!' : 'Odpowiedziało ' + odp + ' z ' + online.length + ' — czekamy na resztę…';
    }
    return { el: w, aktualizuj };
  }

  function ekranOdkrycie(s) {
    const w = el('div', 'kolumna odkrycie');
    const g = ja(s);
    const o = s.odkrycie || { wyniki: [] };
    const wynik = o.wyniki.find((x) => x.id === s.ja.id) || { odp: null, poprawnie: false, punkty: 0 };
    const zmiana = g ? g.zmiana : wynik.punkty;
    let rodzaj, tytul;
    const liczba = s.pytanie.typ === 'liczba';
    if (wynik.odp == null) { rodzaj = 'brak'; tytul = 'Czas minął'; }
    else if (liczba && wynik.roznica === 0) { rodzaj = 'dobrze'; tytul = 'Dokładnie!'; }
    else if (liczba && wynik.poprawnie) { rodzaj = 'dobrze'; tytul = 'Najbliżej!'; }
    else if (wynik.poprawnie) { rodzaj = 'dobrze'; tytul = 'Dobrze!'; }
    else if (liczba && wynik.wTolerancji) { rodzaj = 'blisko'; tytul = 'Blisko!'; }
    else { rodzaj = 'zle'; tytul = 'Pudło'; }
    w.classList.add('w-' + rodzaj);
    const sr = el('div', 'srodek rosnie');
    sr.append(el('div', 'wynik-ikona', { dobrze: '✔', blisko: '≈', zle: '✖', brak: '⏱' }[rodzaj]));
    sr.append(el('h1', 'wynik-tytul', tytul));
    const pkt = el('div', 'wynik-punkty');
    odliczPunkty(pkt, zmiana || 0, ' pkt');
    sr.append(pkt);
    if (g && g.seria >= 2 && zmiana > 0 && !s.pytanie.final) sr.append(el('div', 'seria', '🔥 Seria ×' + g.seria));
    // (015) miejsce na podium szybkości: „🥈 2. najszybszy (1,8 s)”, poza podium „Twój czas: 4,2 s”
    const naPodium = (o.podium || []).find((x) => x.id === s.ja.id);
    if (naPodium && naPodium.miejsce <= 3) {
      const tekst = MEDALE[naPodium.miejsce - 1] + ' ' + naPodium.miejsce + '. ' + (liczba ? 'miejsce na podium' : 'najszybszy (' + K.tekstCzasu(naPodium.czasMs) + ')');
      sr.append(el('div', 'podium-ja m' + naPodium.miejsce, tekst));
    } else if (o.podium && !liczba && wynik.odp != null && wynik.czasMs != null) {
      sr.append(el('div', 'podium-ja', 'Twój czas: ' + K.tekstCzasu(wynik.czasMs)));
    }
    // (010) powód: „4 lata obok, najbliżej: +1000” / „9 lat obok, za daleko”
    if (liczba && wynik.roznica > 0) {
      sr.append(el('p', 'powod', K.powodLiczby(wynik, s.pytanie.jednostka) + (zmiana > 0 ? ': +' + fmt(zmiana) : '')));
    }
    if ((rodzaj !== 'dobrze' || wynik.roznica > 0) && o.tekstPoprawnej != null) {
      sr.append(el('p', 'poprawna', 'Poprawna: ' + o.tekstPoprawnej)); // tekstPoprawnej ma już jednostkę
    }
    if (s.pytanie.typ === 'liczba' && wynik.odp != null) {
      sr.append(el('p', 'podpis', 'Twoja odpowiedź: ' + String(wynik.odp).replace('.', ',').replace('-', '−')));
    }
    w.append(sr);
    const m = miejsce(s, s.ja.id);
    const dol = el('div', 'miejsce-pasek');
    dol.append(el('span', '', 'Miejsce'), el('strong', '', m + '.'), el('span', '', 'z ' + s.gracze.length), el('strong', 'pkt', fmt(g ? g.punkty : 0) + ' pkt'));
    w.append(dol);
    if (rodzaj === 'dobrze') { wibruj([30, 60, 30]); konfetti(w); }
    if (rodzaj === 'zle') wibruj(120);
    return { el: w };
  }

  const MEDALE = ['🥇', '🥈', '🥉'];

  // ───────────────────────── (018) mini-konkurencje ─────────────────────────
  let konkWyslane = null;  // { k: kluczKonk, odp } — wysłane optymistycznie
  let konkPok = null;      // { k: kluczKonk, t0, gniazdo } — kiedy ten telefon pokazał zielone / elementy
  // (022) Konkurencja ma kilka okien odpowiedzi (karty, tury): klucz = numer konkurencji + krok
  const kluczKonk = (kk) => kk.nr + '|' + (kk.krok || 0);

  // Jak zglosPokazanie (006): chwila narysowania (następna klatka) + {t:'konkurencja', pokazano}.
  function zglosKonk(s) {
    const kk = s.konkurencja;
    if (!kk || !s.ja.konkurencja || s.ja.konkurencja.zagrane) return;
    const kl = kluczKonk(kk);
    if (konkPok && konkPok.k === kl) {
      if (!s.ja.konkurencja.pokazano && konkPok.gniazdo !== ws && konkPok.t0 != null &&
        wyslij({ t: 'konkurencja', k: kk.nr, krok: kk.krok, pokazano: true })) konkPok.gniazdo = ws;
      return;
    }
    const p = { k: kl, nr: kk.nr, krok: kk.krok, t0: null, gniazdo: null };
    konkPok = p;
    requestAnimationFrame(() => {
      p.t0 = performance.now();
      if (konkPok === p && wyslij({ t: 'konkurencja', k: p.nr, krok: p.krok, pokazano: true })) p.gniazdo = ws;
    });
  }
  function wyslijKonk(s, dane, odp) {
    const kk = s.konkurencja;
    const kl = kk && kluczKonk(kk);
    if (!kk || (konkWyslane && konkWyslane.k === kl)) return false;
    const m = Object.assign({ t: 'konkurencja', k: kk.nr, krok: kk.krok }, dane);
    if (konkPok && konkPok.k === kl && konkPok.t0 != null && !dane.falstart) m.czasMs = Math.round(performance.now() - konkPok.t0);
    delete m.falstart;
    if (!wyslij(m)) { komunikat('Brak połączenia — chwilka…'); return false; }
    konkWyslane = { k: kl, odp, czasMs: m.czasMs };
    wibruj(40);
    return true;
  }
  function naglowekKonk(kk, dopisek) {
    const n = el('div', 'kk-nag');
    n.append(el('span', 'kk-nag-ikona', kk.ikona), el('span', 'kk-nag-nazwa', kk.nazwa));
    if (dopisek) n.append(el('span', 'kk-nag-krok', dopisek));
    return n;
  }
  // (022) Bonus w zapowiedzi: podium 300/200/100 albo punkty z typowania (Kto to napisał?)
  const tekstBonusu = (kk) => (kk.punktyZaMiejsca === false ? '🎯 +100 za trafienie · ✍️ +50, gdy ktoś cię rozpozna' : '🥇 +300 · 🥈 +200 · 🥉 +100');
  const graczTel = (s, id) => s.gracze.find((g) => g.id === id) || null;

  function ekranKonkZapowiedz(s) {
    const kk = s.konkurencja;
    const w = el('div', 'kolumna');
    const sr = el('div', 'srodek rosnie');
    sr.append(el('div', 'kk-etykieta', 'Konkurencja!'), el('div', 'kk-ikona-duza', kk.ikona), el('h1', 'tytul', kk.nazwa), el('p', 'podpis', kk.zasady));
    sr.append(el('p', 'kk-bonus', tekstBonusu(kk)));
    w.append(sr);
    return { el: w };
  }

  function ekranRefleks(s0) {
    const kk0 = s0.konkurencja;
    const w = el('div', 'kolumna');
    const pole = el('button', 'kk-ref czerwone');
    pole.type = 'button';
    const napis = el('div', 'kk-ref-napis', 'Czekaj…');
    const pod = el('div', 'kk-ref-pod', 'Stuknij, gdy zrobi się zielono');
    pole.append(napis, pod);
    w.append(naglowekKonk(kk0), pole);
    let zielone = false;
    let gotowe = false;
    function pokazWynik(falstart, czasMs) {
      gotowe = true;
      pole.classList.add('klikniete');
      pole.classList.toggle('falstart', falstart);
      napis.textContent = falstart ? 'Falstart!' : czasMs != null ? (czasMs / 1000).toFixed(3).replace('.', ',') + ' s' : 'Jest!';
      pod.textContent = falstart ? '−100 pkt · za wcześnie' : 'Czekamy na resztę…';
    }
    pole.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (gotowe || !stan || !stan.konkurencja || stan.faza !== 'konkurencja_gra') return;
      const falstart = !zielone;
      if (wyslijKonk(stan, { tap: true, zielone: !falstart, falstart }, 'tap')) {
        pokazWynik(falstart, falstart ? null : konkWyslane.czasMs);
        if (falstart) wibruj(200);
      }
    });
    function aktualizuj(s) {
      const kk = s.konkurencja;
      const ja2 = s.ja.konkurencja;
      if (ja2 && ja2.zagrane && !gotowe) pokazWynik(ja2.falstart, ja2.czasMs); // powrót po rozłączeniu
      if (kk.etap === 'teraz' && !zielone) {
        zielone = true;
        pole.classList.remove('czerwone');
        pole.classList.add('zielone');
        if (!gotowe) { napis.textContent = 'TERAZ!'; pod.textContent = 'Stukaj!'; wibruj(60); }
        zglosKonk(s);
      } else if (kk.etap === 'teraz') zglosKonk(s);
    }
    return { el: w, aktualizuj };
  }

  function ekranUloz(s) {
    const kk = s.konkurencja;
    const w = el('div', 'kolumna');
    w.append(naglowekKonk(kk));
    const g = el('div', 'gora-odp');
    g.append(el('span', 'kategoria-mala', kk.polecenie), licznik('licznik'));
    w.append(g);
    w.append(el('p', 'podpis maly', 'Stukaj po kolei: 1, 2, 3, 4. Stuknięcie w numer go cofa.'));
    const lista = el('div', 'kk-uloz');
    const kolej = [];
    const btny = kk.elementy.map((tekst, i) => {
      const b = przycisk('kk-el', '', () => {
        const j = kolej.indexOf(i);
        if (j >= 0) kolej.splice(j, 1); else kolej.push(i);
        odswiez();
      });
      b.append(el('span', 'kk-nr', ''), el('span', 'kk-el-tekst ' + rozmiarTekstu(tekst), tekst));
      lista.append(b);
      return b;
    });
    const dol = el('div', 'kk-dol');
    const cofnij = przycisk('kk-cofnij', '↶ Cofnij', () => { kolej.pop(); odswiez(); });
    const gotowe = przycisk('wielki akcja', 'Gotowe ✔', () => {
      if (kolej.length !== btny.length || !stan) return;
      if (wyslijKonk(stan, { kolejnosc: kolej.slice() }, kolej.slice())) render();
    });
    dol.append(cofnij, gotowe);
    w.append(lista, dol);
    function odswiez() {
      btny.forEach((b, i) => {
        const j = kolej.indexOf(i);
        b.classList.toggle('wybrany', j >= 0);
        b.querySelector('.kk-nr').textContent = j >= 0 ? String(j + 1) : '';
      });
      cofnij.disabled = !kolej.length;
      gotowe.disabled = kolej.length !== btny.length;
    }
    odswiez();
    return { el: w };
  }

  function ekranWiekszosc(s) {
    const kk = s.konkurencja;
    const w = el('div', 'kolumna');
    w.append(naglowekKonk(kk));
    const g = el('div', 'gora-odp');
    g.append(el('span', 'kategoria-mala', 'Co wybierze większość?'), licznik('licznik'));
    w.append(g, el('h2', 'kk-pytanie', kk.pytanie));
    const siatka = el('div', 'kafelki n' + kk.opcje.length);
    let klik = false;
    kk.opcje.forEach((tekst, nr) => {
      const b = przycisk('kafel odp-' + nr, '', () => {
        if (klik || !stan) return;
        if (wyslijKonk(stan, { nr }, nr)) { klik = true; render(); }
      });
      b.append(el('span', 'ksztalt', K.KSZTALTY[nr]), el('span', 'kafel-tekst ' + rozmiarTekstu(tekst), tekst));
      siatka.append(b);
    });
    w.append(siatka);
    return { el: w };
  }

  // ───── (022) Kto to napisał? ─────
  function dopisekKarty(kk) { return kk.karta ? 'karta ' + kk.karta.nr + '/' + kk.karta.z : ''; }

  function ekranKtoPisz(s) {
    const kk = s.konkurencja;
    const MAX = K.MAX_KTO || 60;
    const w = el('div', 'kolumna kto-pisz');
    const g = el('div', 'gora-odp');
    g.append(el('span', 'kategoria-mala', 'Dokończ zdanie — anonimowo'), licznik('licznik'));
    w.append(naglowekKonk(kk), g);
    const karta = el('div', 'kto-karta');
    karta.append(el('div', 'kto-poczatek', kk.zdanie));
    const pole = el('textarea', 'kto-pole');
    pole.maxLength = MAX;
    pole.rows = 2;
    pole.placeholder = 'Twój koniec zdania…';
    pole.setAttribute('aria-label', 'Twój koniec zdania');
    karta.append(pole);
    const lic = el('div', 'kto-licznik', '0/' + MAX);
    karta.append(lic);
    w.append(karta);
    const dol = el('div', 'kk-dol');
    const pomin = przycisk('kk-cofnij', 'Pomiń', () => { if (stan && wyslijKonk(stan, { pomin: true }, null)) render(); });
    const wyslijB = przycisk('wielki akcja', 'Wyślij ✓', () => {
      const t = pole.value.trim();
      if (!t || !stan) return;
      if (wyslijKonk(stan, { tekst: t }, t)) render();
    });
    wyslijB.disabled = true;
    dol.append(pomin, wyslijB);
    w.append(dol, el('p', 'podpis maly', 'Nikt nie zobaczy, kto co napisał — dopóki nie zgadnie 😉'));
    pole.addEventListener('input', () => {
      if (Array.from(pole.value).length > MAX) pole.value = Array.from(pole.value).slice(0, MAX).join('');
      lic.textContent = Array.from(pole.value).length + '/' + MAX;
      wyslijB.disabled = !pole.value.trim();
    });
    pole.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); wyslijB.click(); } });
    return { el: w };
  }

  function kartaKto(kk, tekstOdp) {
    const k = el('div', 'kto-karta mala');
    k.append(el('div', 'kto-poczatek', kk.zdanie), el('div', 'kto-tekst', tekstOdp));
    return k;
  }

  function ekranKtoTypuj(s) {
    const kk = s.konkurencja;
    const moja = !!s.ja.konkurencja.mojaKarta;
    const w = el('div', 'kolumna');
    const g = el('div', 'gora-odp');
    g.append(el('span', 'kategoria-mala', moja ? '🤫 To Twoja karta!' : 'Kto to napisał?'), licznik('licznik'));
    w.append(naglowekKonk(kk, dopisekKarty(kk)), g, kartaKto(kk, kk.karta.tekst));
    if (moja) w.append(el('p', 'kto-moja', 'Stuknij kogokolwiek — niech nikt się nie domyśli.'));
    const lista = el('div', 'kto-lista' + ((kk.kandydaci || []).length > 7 ? ' gesta' : ''));
    for (const id of kk.kandydaci || []) {
      if (id === s.ja.id) continue;
      const gr = graczTel(s, id);
      if (!gr) continue;
      const b = przycisk('kto-osoba', '', () => {
        if (stan && wyslijKonk(stan, { na: id }, id)) render();
      });
      b.style.setProperty('--k', gr.kolor);
      b.append(el('span', 'kto-aw', gr.awatar), el('span', 'kto-imie', gr.imie));
      lista.append(b);
    }
    w.append(lista);
    return { el: w };
  }

  function ekranKtoOdslona(s) {
    const kk = s.konkurencja;
    const k = kk.karta || {};
    const autor = graczTel(s, k.autor);
    const moja = k.autor === s.ja.id;
    const typ = (k.typy || []).find((t) => t.id === s.ja.id);
    const w = el('div', 'kolumna odkrycie');
    w.append(naglowekKonk(kk, dopisekKarty(kk)));
    const ile = (k.typy || []).filter((t) => t.trafil).length;
    const rodzaj = moja ? (ile ? 'dobrze' : 'blisko') : typ ? (typ.trafil ? 'dobrze' : 'zle') : 'brak';
    w.classList.add('w-' + rodzaj);
    const sr = el('div', 'srodek rosnie');
    sr.append(kartaKto(kk, k.tekst));
    sr.append(el('p', 'podpis', 'Napisał(a):'));
    const a = el('div', 'kto-autor');
    if (autor) { a.style.setProperty('--k', autor.kolor); a.append(el('span', 'kto-aw duzy', autor.awatar), el('b', '', autor.imie)); }
    sr.append(a);
    const P = K.PUNKTY;
    let tytul;
    if (moja) tytul = ile ? 'Rozpoznali cię: ' + ile + ' · +' + ile * P.ktoAutor : 'Nikt cię nie rozpoznał!';
    else if (!typ) tytul = 'Nie typowałeś';
    else tytul = typ.trafil ? 'Trafione! +' + P.ktoTrafienie : 'Pudło!';
    sr.append(el('h1', 'wynik-tytul kto-wynik', tytul));
    w.append(sr);
    if (rodzaj === 'dobrze') { wibruj([30, 60, 30]); konfetti(w); } else if (rodzaj === 'zle') wibruj(120);
    return { el: w };
  }

  // ───── (022) Zapamiętaj ─────
  function dopisekTury(kk) { return kk.tura ? 'tura ' + kk.tura.nr + '/' + kk.tura.z : ''; }
  function pytanieZap(t) { return t.typ === 'nie' ? 'Którego NIE było?' : 'Co było na polu ' + (t.pozycja + 1) + '?'; }

  function ekranZapPatrz(s) {
    const kk = s.konkurencja;
    const w = el('div', 'kolumna');
    w.append(naglowekKonk(kk, dopisekTury(kk)));
    const sr = el('div', 'srodek rosnie');
    sr.append(el('div', 'zap-oko', '👀'), el('h1', 'tytul zap-patrz', 'Patrz na TV!'), el('p', 'podpis duzy', 'Zapamiętaj 6 obrazków i ich miejsca'));
    w.append(sr);
    wibruj(60);
    return { el: w };
  }

  function ekranZapPytanie(s) {
    const kk = s.konkurencja;
    const t = kk.tura;
    const w = el('div', 'kolumna');
    const g = el('div', 'gora-odp');
    g.append(el('span', 'kategoria-mala', 'Z pamięci!'), licznik('licznik'));
    w.append(naglowekKonk(kk, dopisekTury(kk)), g, el('h2', 'kk-pytanie', pytanieZap(t)));
    const siatka = el('div', 'kafelki zap-kafelki n' + t.opcje.length);
    let klik = false;
    t.opcje.forEach((emoji, nr) => {
      const b = przycisk('kafel odp-' + nr, '', () => {
        if (klik || !stan) return;
        if (wyslijKonk(stan, { nr }, nr)) { klik = true; render(); }
      });
      b.append(el('span', 'zap-emoji', emoji));
      siatka.append(b);
    });
    w.append(siatka);
    return { el: w };
  }

  function ekranZapOdslona(s) {
    const kk = s.konkurencja;
    const t = kk.tura;
    const moja = (t.odpowiedzi || []).find((x) => x.id === s.ja.id);
    const rodzaj = !moja ? 'brak' : moja.dobrze ? 'dobrze' : 'zle';
    const w = el('div', 'kolumna odkrycie w-' + rodzaj);
    w.append(naglowekKonk(kk, dopisekTury(kk)));
    const sr = el('div', 'srodek rosnie');
    sr.append(el('div', 'wynik-ikona', rodzaj === 'dobrze' ? '✔' : rodzaj === 'zle' ? '✖' : '⏱'));
    sr.append(el('h1', 'wynik-tytul', rodzaj === 'dobrze' ? 'Dobrze!' : rodzaj === 'zle' ? 'Pudło!' : 'Bez odpowiedzi'));
    sr.append(el('p', 'podpis', pytanieZap(t)));
    sr.append(el('div', 'zap-dobra', t.opcje[t.dobra]));
    if (moja && moja.dobrze && moja.czasMs != null) sr.append(el('p', 'podpis duzy', K.tekstCzasu(moja.czasMs)));
    w.append(sr);
    if (rodzaj === 'dobrze') wibruj([30, 60, 30]); else if (rodzaj === 'zle') wibruj(120);
    return { el: w };
  }

  function ekranKonkCzekam(s) {
    const kk = s.konkurencja;
    const w = el('div', 'kolumna');
    w.append(naglowekKonk(kk, dopisekKarty(kk) || dopisekTury(kk)));
    const sr = el('div', 'srodek rosnie');
    const odp = s.ja.konkurencja.zagrane ? s.ja.konkurencja.odp : konkWyslane && konkWyslane.odp;
    const udawane = kk.rodzaj === 'kto' && kk.etap === 'typuj' && s.ja.konkurencja.mojaKarta;
    sr.append(el('div', 'ptaszek', udawane ? '🤫' : '✔'), el('h1', 'tytul', udawane ? 'Nikt się nie domyśli!' : kk.etap === 'pisz' && odp == null ? 'Pominięte' : 'Zapisane!'));
    if (kk.rodzaj === 'kto' && kk.etap === 'pisz' && odp) {
      sr.append(kartaKto(kk, odp));
    } else if (kk.rodzaj === 'kto' && kk.etap === 'typuj' && odp != null) {
      const na = graczTel(s, typeof odp === 'object' ? odp.na : odp);
      if (na) { const a = el('div', 'kto-autor maly'); a.style.setProperty('--k', na.kolor); a.append(el('span', 'kto-aw', na.awatar), el('b', '', na.imie)); sr.append(el('p', 'podpis', 'Twój typ:'), a); }
    } else if (kk.rodzaj === 'zapamietaj' && odp != null && kk.tura && kk.tura.opcje) {
      sr.append(el('div', 'zap-dobra wybor', kk.tura.opcje[odp]));
    } else if (kk.rodzaj === 'wiekszosc' && odp != null) {
      const k = el('div', 'kafel maly odp-' + odp);
      k.append(el('span', 'ksztalt', K.KSZTALTY[odp]), el('span', 'kafel-tekst ' + rozmiarTekstu(kk.opcje[odp]), kk.opcje[odp]));
      sr.append(k);
    } else if (kk.rodzaj === 'uloz' && Array.isArray(odp)) {
      const ol = el('ol', 'kk-lista');
      for (const i of odp) ol.append(el('li', '', kk.elementy[i]));
      sr.append(ol);
    }
    const ile = el('p', 'podpis');
    sr.append(ile);
    w.append(sr);
    return { el: w, aktualizuj: (st) => {
      const online = st.gracze.filter((x) => x.online);
      const n = online.filter((x) => x.odpowiedzial || x.id === st.ja.id).length;
      ile.textContent = n >= online.length ? 'Wszyscy gotowi!' : 'Gotowych ' + n + ' z ' + online.length + ' — czekamy…';
    } };
  }

  function ekranKonkWynik(s) {
    const kk = s.konkurencja;
    const wy = kk.wynik || { podium: [], wyniki: [] };
    const moj = wy.wyniki.find((x) => x.id === s.ja.id) || { punkty: 0, odp: null };
    const p = wy.podium.find((x) => x.id === s.ja.id);
    const w = el('div', 'kolumna odkrycie');
    w.append(naglowekKonk(kk));
    // (022) Zapamiętaj: odp = numery w turach; Kto: odp = mój koniec zdania, punkty z typowania (nie za miejsce)
    const zagral = Array.isArray(moj.odp) && kk.rodzaj === 'zapamietaj' ? moj.odp.some((x) => x != null) : moj.odp != null;
    const kto = kk.rodzaj === 'kto';
    const ma = kto ? moj.punkty > 0 : !!(p && p.punkty);
    const rodzaj = moj.falstart ? 'zle' : ma ? 'dobrze' : !zagral && !kto ? 'brak' : 'blisko';
    w.classList.add('w-' + rodzaj);
    const sr = el('div', 'srodek rosnie');
    sr.append(el('div', 'wynik-ikona', moj.falstart ? '✖' : p && p.miejsce <= 3 && ma ? MEDALE[p.miejsce - 1] : ma ? '★' : !zagral && !kto ? '⏱' : '·'));
    sr.append(el('h1', 'wynik-tytul', moj.falstart ? 'Falstart!' : ma && p && p.miejsce <= 3 ? p.miejsce + '. miejsce!' : ma ? 'Punkty!' : kto ? 'Tym razem bez punktów' : !zagral ? 'Bez odpowiedzi' : 'Tym razem bez bonusu'));
    if (kto) {
      sr.append(el('p', 'podpis duzy', '🎯 Trafione: ' + (moj.trafione || 0) + ' · ✍️ Rozpoznali cię: ' + (moj.rozpoznali || 0)));
      if (moj.odp) sr.append(kartaKto(kk, moj.odp));
    }
    if (kk.rodzaj === 'zapamietaj') sr.append(el('p', 'podpis duzy', 'Trafione: ' + (moj.trafione || 0) + ' z ' + ((wy.tury || []).length || 2)));
    const pkt = el('div', 'wynik-punkty');
    odliczPunkty(pkt, moj.punkty || 0, ' pkt');
    sr.append(pkt);
    if (kk.rodzaj === 'refleks' && moj.czasMs != null) sr.append(el('p', 'podpis duzy', 'Twój refleks: ' + (moj.czasMs / 1000).toFixed(3).replace('.', ',') + ' s'));
    if (kk.rodzaj === 'uloz') {
      if (moj.trafione != null) sr.append(el('p', 'podpis duzy', 'Na swoim miejscu: ' + moj.trafione + ' z 4'));
      const u = wy.ulozenie;
      if (u) {
        const ol = el('ol', 'kk-lista');
        u.elementy.forEach((t, i) => ol.append(el('li', '', t + (u.podpisy ? ' · ' + u.podpisy[i] : ''))));
        sr.append(el('p', 'podpis', 'Dobra kolejność:'), ol);
      }
    }
    if (kk.rodzaj === 'wiekszosc' && wy.zwycieskie) {
      sr.append(el('p', 'podpis duzy', wy.zwycieskie.length ? 'Większość: ' + wy.zwycieskie.map((i) => kk.opcje[i]).join(' = ') : 'Nikt nie zagłosował'));
      if (moj.odp != null) sr.append(el('p', 'podpis', 'Twój wybór: ' + kk.opcje[moj.odp]));
    }
    w.append(sr);
    const g = ja(s);
    const dol = el('div', 'miejsce-pasek');
    dol.append(el('span', '', 'Miejsce'), el('strong', '', miejsce(s, s.ja.id) + '.'), el('span', '', 'z ' + s.gracze.length), el('strong', 'pkt', fmt(g ? g.punkty : 0) + ' pkt'));
    w.append(dol);
    if (rodzaj === 'dobrze') { wibruj([30, 60, 30]); konfetti(w); }
    return { el: w };
  }

  function tabela(s, limit) {
    const t = el('ol', 'tabela');
    const mojeId = s.ja.id;
    const pokazani = s.gracze.slice(0, limit);
    if (!pokazani.some((g) => g.id === mojeId)) {
      const g = s.gracze.find((x) => x.id === mojeId);
      if (g) pokazani[pokazani.length - 1] = g;
    }
    for (const g of pokazani) {
      const li = el('li', g.id === mojeId ? 'to-ja' : '');
      li.style.setProperty('--kolor', g.kolor);
      li.append(el('span', 'm', miejsce(s, g.id) + '.'), el('span', 'a', g.awatar), el('span', 'i', g.imie), el('span', 'p', fmt(g.punkty)));
      t.append(li);
    }
    return t;
  }

  function ekranRanking(s) {
    const w = el('div', 'kolumna');
    const g = ja(s);
    const m = miejsce(s, s.ja.id);
    if (s.runda) w.append(el('p', 'podpis','Po rundzie ' + s.runda.nr + ' z ' + s.runda.z));
    const sr = el('div', 'srodek');
    sr.append(el('div', 'miejsce-duze', (MEDALE[m - 1] || '') + ' ' + m + '.'), el('div', 'podpis duzy', fmt(g ? g.punkty : 0) + ' pkt'));
    w.append(sr, tabela(s, 5));
    return { el: w };
  }

  function ekranZaklad(s) {
    const w = el('div', 'kolumna');
    const g = ja(s);
    const max = Math.max(0, g ? g.punkty : 0);
    w.append(el('div', 'runda'));
    w.append(el('h1', 'tytul', 'Finałowy zakład'));
    const kat = s.kategoria && s.kategoria.opcje ? s.kategoria.opcje[0] : '';
    if (kat) w.append(el('div', 'kategoria-nazwa', kat));
    w.append(el('p', 'podpis', 'Dobrze: +stawka · Źle: −stawka'));
    let kwota = s.ja.zaklad != null ? Math.min(s.ja.zaklad, max) : 0;

    const kw = el('div', 'kwota');
    const kwWart = el('span', 'kwota-wartosc');
    kw.append(kwWart, el('span', 'kwota-z', 'z ' + fmt(max) + ' pkt'));
    const status = el('p', 'status');

    if (max === 0) {
      w.append(el('div', 'srodek rosnie', null));
      w.lastChild.append(el('div', 'oczy', '🤞'), el('p', 'podpis duzy', 'Masz 0 pkt — w finale nic nie tracisz.'));
      const b = przycisk('wielki akcja', 'Gram o honor!', () => {
        if (stan && stan.ja && stan.ja.zaklad == null && wyslij({ t: 'zaklad', kwota: 0 })) wibruj(30);
      });
      w.append(status, b);
      return {
        el: w,
        aktualizuj: (st) => { b.hidden = st.ja.zaklad != null; status.textContent = st.ja.zaklad != null ? 'Gotowe ✔ Patrz na telewizor' : ''; },
      };
    }

    const suwak = el('input', 'suwak');
    suwak.type = 'range';
    suwak.min = '0';
    suwak.max = String(max);
    suwak.step = String(max >= 1000 ? 10 : 1);
    const szybkie = el('div', 'szybkie');
    const opcje = [['0', 0], ['25%', Math.floor(max * 0.25)], ['50%', Math.floor(max * 0.5)], ['Wszystko', max]];
    for (const [et, wart] of opcje) szybkie.append(przycisk('szybki', et, () => { kwota = wart; odswiez(); wibruj(10); }));
    const potwierdz = przycisk('wielki akcja', '', () => {
      if (!stan) return;
      if (!wyslij({ t: 'zaklad', kwota })) return komunikat('Brak połączenia — chwilka…');
      wibruj(40);
      wyslanyZaklad = kwota;
      odswiez();
    });
    let wyslanyZaklad = s.ja.zaklad;
    suwak.addEventListener('input', () => { kwota = Math.min(max, Math.max(0, Math.round(Number(suwak.value)))); odswiez(false); });

    const sr = el('div', 'srodek rosnie');
    sr.append(kw, suwak, szybkie);
    w.append(sr, status, potwierdz);

    function odswiez(ruszSuwak) {
      kwWart.textContent = fmt(kwota);
      if (ruszSuwak !== false) suwak.value = String(kwota);
      suwak.style.setProperty('--proc', (max ? (kwota / max) * 100 : 0) + '%');
      const postawione = wyslanyZaklad;
      if (postawione == null) {
        potwierdz.disabled = false;
        potwierdz.textContent = 'Stawiam ' + fmt(kwota) + ' pkt';
        status.textContent = '';
      } else {
        potwierdz.disabled = postawione === kwota;
        potwierdz.textContent = postawione === kwota ? 'Postawione ✔' : 'Zmień na ' + fmt(kwota) + ' pkt';
        potwierdz.classList.toggle('gotowe', postawione === kwota);
        status.textContent = 'Stawka: ' + fmt(postawione) + ' pkt — możesz zmienić do końca czasu';
      }
    }
    odswiez();
    return {
      el: w,
      aktualizuj: (st) => { if (st.ja.zaklad != null) wyslanyZaklad = st.ja.zaklad; odswiez(false); },
    };
  }

  function ekranKoniec(s) {
    const w = el('div', 'kolumna');
    const g = ja(s);
    const m = miejsce(s, s.ja.id);
    const sr = el('div', 'srodek');
    const duet = el('div', 'duet');
    duet.append(maskotka('maskotka-mala ' + (m === 1 ? 'radosc' : 'macha')), el('div', 'medal', MEDALE[m - 1] || '🎉'));
    sr.append(duet);
    sr.append(el('h1', 'tytul', m === 1 ? 'Wygrywasz!' : m + '. miejsce'));
    sr.append(el('div', 'podpis duzy', fmt(g ? g.punkty : 0) + ' pkt'));
    const dzieki = el('p', 'dzieki', 'Dzięki za grę!');
    sr.append(dzieki);
    const pr = el('div', 'przemowa');
    pr.hidden = true;
    sr.append(pr);
    const tab = tabela(s, 5);
    const stopka = el('p', 'podpis maly', 'Nową grę włącza się na telewizorze');
    w.append(sr, tab, stopka);

    // (008) Przemowa zwycięzcy: pole (max 80 znaków, licznik, pasek 10 s); „Wyślij” albo koniec czasu wysyła
    // to, co wpisane (puste = brak przemowy). Inni widzą „<imię> pisze przemowę…”, potem treść.
    const MAX = K.MAX_PRZEMOWA || 80;
    let formularz = null; // { pole, licznik, pasek, wyslij, raf }
    let wyslana = false;
    let stanP = '';
    function wyslijPrzemowe() {
      if (wyslana || !formularz) return;
      if (!wyslij({ t: 'przemowa', tekst: formularz.pole.value })) { komunikat('Brak połączenia — chwilka…'); return; }
      wyslana = true;
      wibruj(40);
      formularz.pole.disabled = true;
      formularz.wyslij.disabled = true;
      formularz.wyslij.textContent = 'Wysłane ✔';
    }
    function zbudujFormularz(st) {
      pr.replaceChildren();
      pr.className = 'przemowa pisanie';
      pr.append(el('label', 'przemowa-tytul', 'Twoja przemowa do wszystkich'));
      const pole = el('textarea', 'przemowa-pole');
      pole.maxLength = MAX;
      pole.rows = 2;
      pole.placeholder = 'Napisz coś do reszty — lektor to przeczyta';
      pole.setAttribute('aria-label', 'Twoja przemowa do wszystkich');
      pole.autofocus = true;
      const info = el('div', 'przemowa-info');
      const lic = el('span', 'przemowa-licznik', '0/' + MAX);
      const pasekBox = el('div', 'przemowa-czas');
      const pasek = el('i');
      pasekBox.append(pasek);
      info.append(pasekBox, lic);
      const b = przycisk('wielki akcja przemowa-wyslij', 'Wyślij', wyslijPrzemowe);
      pole.addEventListener('input', () => {
        if (Array.from(pole.value).length > MAX) pole.value = Array.from(pole.value).slice(0, MAX).join('');
        lic.textContent = Array.from(pole.value).length + '/' + MAX;
      });
      pole.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); wyslijPrzemowe(); } });
      pr.append(pole, info, b);
      formularz = { pole, pasek, wyslij: b, raf: null };
      const dl = (K.CZASY && K.CZASY.przemowa) || 10000;
      const krok = () => {
        if (!formularz || !pole.isConnected) return;
        const doKiedy = stan && stan.przemowa ? stan.przemowa.doKiedy : st.przemowa.doKiedy;
        const zostalo = doKiedy - teraz();
        pasek.style.transform = 'scaleX(' + Math.max(0, Math.min(1, zostalo / dl)).toFixed(4) + ')';
        pasek.classList.toggle('malo', zostalo < 3000);
        if (zostalo <= 0) { wyslijPrzemowe(); return; }
        formularz.raf = requestAnimationFrame(krok);
      };
      formularz.raf = requestAnimationFrame(krok);
      requestAnimationFrame(() => { try { pole.focus(); } catch (e) { /* nic */ } });
    }
    function aktualizuj(st) {
      const p = st.przemowa;
      const autor = p && st.gracze.find((x) => x.id === p.autor);
      const ja = !!(p && p.autor === st.ja.id);
      const nowy = !p || !autor ? '' : st.ja.piszePrzemowe ? 'pisze-ja' : p.trwa ? (ja ? 'wyslane' : 'pisze') : p.tekst ? 'tekst' : '';
      const kl = nowy + '|' + (p && p.tekst);
      if (kl === stanP) return;
      stanP = kl;
      const pisanie = nowy === 'pisze-ja' || (nowy === 'wyslane' && formularz);
      tab.hidden = pisanie;
      stopka.hidden = pisanie;
      dzieki.hidden = pisanie;
      w.classList.toggle('pisze-przemowe', pisanie); // mniejszy nagłówek — pole mieści się nad klawiaturą
      if (nowy === 'pisze-ja') { if (!formularz) zbudujFormularz(st); pr.hidden = false; return; }
      if (nowy === 'wyslane' && formularz) return; // czekamy na serwer z widocznym „Wysłane ✔”
      if (formularz) { cancelAnimationFrame(formularz.raf); formularz = null; }
      pr.hidden = !nowy;
      pr.replaceChildren();
      if (nowy === 'pisze') {
        pr.className = 'przemowa czeka';
        const k = el('span', 'kropki');
        k.append(el('i'), el('i'), el('i'));
        pr.append(el('span', '', autor.awatar + ' ' + autor.imie + ' pisze przemowę'), k);
      } else if (nowy === 'tekst') {
        pr.className = 'przemowa dymek';
        pr.append(el('div', 'przemowa-kto', (ja ? 'Twoja przemowa' : autor.awatar + ' ' + autor.imie + ' mówi:')), el('div', 'przemowa-tekst', '„' + p.tekst + '”'));
      }
    }
    return { el: w, aktualizuj };
  }

  // ───────────────────────── start ─────────────────────────

  document.addEventListener('visibilitychange', obudz);
  window.addEventListener('pageshow', obudz);
  window.addEventListener('focus', obudz);
  window.addEventListener('online', obudz);
  // iOS ignoruje user-scalable=no — blokujemy gesty powiększania.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1) e.preventDefault();
    else if (!e.target.closest || !e.target.closest('.ekran-dolacz, .suwak, .cel-siatka, .brak-gry')) e.preventDefault();
  }, { passive: false });
  document.addEventListener('pointerdown', zamowWakeLock, { once: true });

  // Strażnik połączenia: brak wiadomości (heartbeat co ~5 s) → nowe gniazdo.
  setInterval(() => {
    if (koniecPokoju) return;
    sprawdzLacze();
    if (document.hidden || !ws) return;
    if (ws.readyState === 1 && Date.now() - ostatniaWiadomosc > 12000) polacz();
    else if (ws.readyState === 0 && Date.now() - ws.odKiedy > 4000) polacz(); // zawieszone łączenie
  }, 500);

  render();
  polacz();
  requestAnimationFrame(klatka);
})();
