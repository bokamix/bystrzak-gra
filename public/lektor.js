// Bystrzak — lektor na TV. API (docs/PROTOKOL.md):
//   Lektor.init()                   wołaj z kliknięcia („Włącz ekran”) — odblokowuje dźwięk
//   Lektor.powiedz(kwestie, pliki)  czyta kwestie po kolei (przerywa poprzednie); pliki[i] = nazwa mp3 z /lektor/
//                                   (stan.lektor.pliki z migawki TV), a gdy brak/null — speechSynthesis pl-PL
//   Lektor.stop()                   przerywa mówienie
//   Lektor.wycisz(bool)             wycisza natychmiast (i ignoruje kolejne kwestie do wycisz(false))
//   Lektor.onMowi(fn)               fn(true) gdy lektor zaczyna mówić, fn(false) gdy skończy/przerwie
//   Lektor.wstrzymaj() / wznow()    (019) pauza gry: nagranie staje w miejscu, synteza powtórzy bieżącą kwestię;
//                                   Promise z powiedz() czeka (nie rozwiązuje się w pauzie)
// Manifest tekst→plik zostaje na serwerze (ujawniałby poprawne odpowiedzi). Nagrania robi scripts/lektor.js (WILGA).
(function () {
  const BAZA = '/lektor/';
  const PAUZA_MS = 300; // przerwa między kwestiami
  // krótka cisza (WAV) — do odblokowania elementu audio w geście użytkownika
  const CISZA = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEAIlYAAESsAAACABAAZGF0YQQAAAAAAAAA';

  let audio = null;
  let glos = null;
  let wyciszony = false;
  let gen = 0; // numer bieżącego powiedz(); stare pętle kończą się, gdy się zmieni
  let mowi = false;
  let timer = null;
  let konczTimer = null; // rozwiązuje oczekiwanie na przerwaną pauzę/nagranie/syntezę
  const sluchacze = [];
  // (019) pauza
  let wstrzymany = false;
  let czekajacy = [];      // pętle czytania czekające na wznowienie
  let wGraniu = false;     // trwa nagranie (audio)
  let wSyntezie = false;   // trwa synteza przeglądarki
  let syntezaPrzerwana = false;

  function bramka() {
    if (!wstrzymany) return Promise.resolve();
    return new Promise((ok) => czekajacy.push(ok));
  }
  function puscCzekajacych() {
    const c = czekajacy;
    czekajacy = [];
    for (const ok of c) ok();
  }

  function ustawMowi(tak) {
    if (mowi === tak) return;
    mowi = tak;
    for (const fn of sluchacze) { try { fn(tak); } catch (e) { /* błąd słuchacza nie psuje lektora */ } }
  }

  function wybierzGlos() {
    if (!('speechSynthesis' in window)) return;
    const glosy = speechSynthesis.getVoices() || [];
    glos = glosy.find((v) => /^pl[-_]PL/i.test(v.lang)) || glosy.find((v) => /^pl/i.test(v.lang)) || null;
  }

  function dajAudio() {
    if (!audio) { audio = new Audio(); audio.preload = 'auto'; }
    return audio;
  }

  // Każde oczekiwanie da się przerwać (przerwij() woła konczTimer), żeby stare pętle nie wisiały.
  function czekaj(start) {
    return new Promise((ok) => {
      let koniec = false;
      const zakoncz = (w) => { if (!koniec) { koniec = true; ok(w); } };
      konczTimer = () => zakoncz(null);
      start(zakoncz);
    });
  }

  // Jedno nagranie; true = zagrane, false = błąd (wtedy synteza przeglądarki).
  function grajPlik(plik) {
    return czekaj((zakoncz) => {
      const a = dajAudio();
      wGraniu = true;
      a.onended = () => { wGraniu = false; zakoncz(true); };
      a.onerror = () => { wGraniu = false; zakoncz(false); };
      a.src = BAZA + encodeURIComponent(plik);
      const p = a.play();
      // (019) pause() w trakcie ładowania odrzuca play() — to nie błąd nagrania; wznow() zagra je dalej
      if (p && p.catch) p.catch(() => { if (wstrzymany) return; wGraniu = false; zakoncz(false); });
    });
  }

  function mowSynteza(tekst) {
    return czekaj((zakoncz) => {
      if (!('speechSynthesis' in window)) return zakoncz();
      const u = new SpeechSynthesisUtterance(tekst);
      u.lang = 'pl-PL';
      if (glos) u.voice = glos;
      u.rate = 1.05;
      u.onend = u.onerror = () => { wSyntezie = false; zakoncz(); };
      wSyntezie = true;
      speechSynthesis.speak(u);
    });
  }

  async function czytaj(kwestie, pliki, moj) {
    const aktualne = () => moj === gen && !wyciszony;
    for (let i = 0; i < kwestie.length; i++) {
      if (!aktualne()) return;
      await bramka(); // (019) w pauzie następna kwestia czeka na wznowienie
      if (!aktualne()) return;
      const tekst = String(kwestie[i] || '').trim();
      if (!tekst) continue;
      ustawMowi(true);
      const plik = typeof pliki[i] === 'string' && pliki[i] ? pliki[i] : null;
      const zagrane = plik ? await grajPlik(plik) : false;
      if (!aktualne()) return;
      if (!zagrane) {
        await mowSynteza(tekst);
        if (!aktualne()) return;
        // (019) syntezy nie da się pewnie zatrzymać w połowie — po wznowieniu ta kwestia od początku
        if (syntezaPrzerwana) { syntezaPrzerwana = false; i--; continue; }
      }
      if (i < kwestie.length - 1) await czekaj((zakoncz) => { timer = setTimeout(zakoncz, PAUZA_MS); });
    }
    if (moj === gen) ustawMowi(false);
  }

  function przerwij() {
    gen++;
    clearTimeout(timer);
    wGraniu = false;
    wSyntezie = false;
    syntezaPrzerwana = false;
    puscCzekajacych(); // stare pętle kończą się (gen się zmienił); pauza sama trwa dalej
    if (audio) {
      audio.onended = audio.onerror = null;
      try { audio.pause(); } catch (e) { /* nic */ }
    }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (konczTimer) { const k = konczTimer; konczTimer = null; k(); }
    ustawMowi(false);
  }

  window.Lektor = {
    init() {
      // odblokowanie dźwięku: musi się stać synchronicznie w obsłudze kliknięcia
      try {
        const a = dajAudio();
        a.src = CISZA;
        const p = a.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* nic */ }
      if ('speechSynthesis' in window) {
        wybierzGlos();
        if (speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', wybierzGlos);
      }
      return Promise.resolve();
    },
    // Zwraca Promise rozwiązywany, gdy lektor skończy albo zostanie przerwany.
    powiedz(kwestie, pliki) {
      przerwij();
      const lista = Array.isArray(kwestie) ? kwestie : [kwestie];
      if (wyciszony || !lista.length) return Promise.resolve();
      return czytaj(lista, Array.isArray(pliki) ? pliki : [], gen);
    },
    stop() { przerwij(); },
    // (019) Pauza gry. Nie idzie przez przerwij(): Promise z powiedz() ma zostać w toku, żeby TV po dokończeniu
    // porcji wysłał `lektor_koniec`.
    wstrzymaj() {
      if (wstrzymany) return;
      wstrzymany = true;
      if (wGraniu && audio) { try { audio.pause(); } catch (e) { /* nic */ } }
      if (wSyntezie && 'speechSynthesis' in window) { syntezaPrzerwana = true; speechSynthesis.cancel(); }
      ustawMowi(false);
    },
    wznow() {
      if (!wstrzymany) return;
      wstrzymany = false;
      if (wGraniu && audio) {
        ustawMowi(true);
        try { const p = audio.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* nic */ }
      }
      puscCzekajacych();
    },
    get wstrzymany() { return wstrzymany; },
    wycisz(tak) {
      wyciszony = !!tak;
      if (wyciszony) przerwij();
    },
    onMowi(fn) {
      if (typeof fn === 'function') sluchacze.push(fn);
      return () => { const i = sluchacze.indexOf(fn); if (i >= 0) sluchacze.splice(i, 1); };
    },
    get mowi() { return mowi; },
  };
})();
