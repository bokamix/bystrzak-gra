// Bystrzak — pokoje po stronie przeglądarki (011), wspólne dla strony startowej, TV i telefonu:
// kod z adresu, pamięć na pokój (token gracza, klucz TV), pole na kod i ekran „Nie ma takiej gry”. Styl: pokoj.css.
(function () {
  'use strict';
  const K = window.BystrzakKonfig;
  const N = K.POKOJE.DLUGOSC_KODU;
  const PAMIEC = 'bystrzak.pokoje';  // { KOD: { t: ms, token?, klucz? } }
  const WAZNE_MS = 24 * 3600 * 1000; // pokój żyje najwyżej 6 h — starsze wpisy to śmieci

  function el(tag, cls, tekst) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (tekst != null) e.textContent = tekst;
    return e;
  }

  /** Kod z adresu „/p/K7QF” albo „/tv/k7qf” (wielkie litery; bez sprawdzania, czy ma sens), null gdy go nie ma. */
  function kodZAdresu() {
    const m = location.pathname.match(/^\/(p|tv)\/([^/]+)\/?$/);
    if (!m) return null;
    let kod = m[2];
    try { kod = decodeURIComponent(kod); } catch (e) { /* zostaje surowy */ }
    kod = kod.trim().toUpperCase().slice(0, 12);
    const ladny = '/' + m[1] + '/' + encodeURIComponent(kod);
    if (location.pathname !== ladny) history.replaceState(null, '', ladny);
    return kod;
  }

  // ───────── pamięć na pokój ─────────
  let kopia = {}; // gdy localStorage nie działa (tryb prywatny), przynajmniej do odświeżenia strony
  function wczytaj() {
    try {
      const x = JSON.parse(localStorage.getItem(PAMIEC) || '{}');
      if (x && typeof x === 'object') kopia = x;
    } catch (e) { /* zostaje kopia */ }
    return kopia;
  }
  function daj(kod, pole) {
    const w = wczytaj()[kod];
    return (w && w[pole]) || null;
  }
  function ustaw(kod, pole, wartosc) {
    const x = wczytaj();
    for (const k of Object.keys(x)) if (!(Date.now() - x[k].t < WAZNE_MS)) delete x[k];
    const w = Object.assign({}, x[kod], { t: Date.now() });
    if (wartosc == null) delete w[pole]; else w[pole] = wartosc;
    x[kod] = w;
    try { localStorage.setItem(PAMIEC, JSON.stringify(x)); } catch (e) { /* brak miejsca albo tryb prywatny */ }
  }

  // ───────── tworzenie pokoju ─────────
  // Zwraca { kod, klucz }; błąd ma tekst gotowy do pokazania.
  async function utworz() {
    let r;
    try { r = await fetch('/pokoj', { method: 'POST', headers: { 'X-Bystrzak': '1' }, signal: AbortSignal.timeout(15000) }); } catch (e) { throw new Error('Brak połączenia z serwerem.'); }
    const o = await r.json().catch(() => ({}));
    if (!r.ok || !o.kod) throw new Error(o.blad || 'Nie udało się stworzyć gry.');
    ustaw(o.kod, 'klucz', o.klucz);
    return o;
  }

  // Przerwa przed kolejnym połączeniem, coraz dłuższa. `dziala()` woła się dopiero po pierwszej migawce: samo otwarcie
  // gniazda nic nie znaczy, bo odmowę (komplet, limit) serwer wysyła już po nim.
  function przerwy() {
    let ms = 500;
    return {
      dziala() { ms = 500; },
      nastepna(kodZamkniecia) {
        const t = ms;
        const odmowa = kodZamkniecia === K.POKOJE.ZAMKNIECIE.pelny || kodZamkniecia === K.POKOJE.ZAMKNIECIE.limit;
        ms = Math.min(odmowa ? 30000 : 5000, ms * 2);
        return t;
      },
    };
  }

  const adresWs = (kod) => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?pokoj=' + encodeURIComponent(kod);

  // ───────── pole na kod: cztery kafelki, pod spodem zwykły input ─────────
  function poleKodu(o) {
    const f = el('form', 'pk');
    f.noValidate = true;
    const pudlo = el('label', 'pk-pudlo');
    const pole = el('input', 'pk-pole');
    pole.type = 'text';
    pole.name = 'kod';
    pole.autocomplete = 'off';
    pole.spellcheck = false;
    for (const [a, w] of [['autocapitalize', 'characters'], ['autocorrect', 'off'], ['enterkeyhint', 'go'], ['aria-label', `Kod gry, ${N} znaki`], ['data-1p-ignore', '']]) pole.setAttribute(a, w);
    const kafle = Array.from({ length: N }, () => el('span', 'pk-znak'));
    pudlo.append(...kafle, pole);
    const uwaga = el('p', 'pk-uwaga', '');
    uwaga.setAttribute('role', 'status');
    const b = el('button', 'pk-idz', o.przycisk || 'Dołącz');
    b.type = 'submit';
    f.append(pudlo, uwaga, b);

    function rysuj() {
      const v = pole.value;
      kafle.forEach((k, i) => {
        k.textContent = v[i] || '';
        k.classList.toggle('jest', !!v[i]);
        k.classList.toggle('tu', document.activeElement === pole && i === Math.min(v.length, N - 1));
      });
      b.disabled = v.length !== N;
    }
    pole.addEventListener('input', () => {
      const surowe = pole.value.toUpperCase().replace(/[\s-]/g, '');
      const dobre = [...surowe].filter((z) => K.POKOJE.ALFABET.includes(z)).join('');
      pole.value = dobre.slice(0, N);
      if (dobre.length < surowe.length) uwaga.textContent = 'W kodach nie ma 0, O, 1, I ani L';
      else if (!pole.value || pole.value.length === N) uwaga.textContent = '';
      rysuj();
    });
    // Kursor zawsze na końcu: kafelki nie pokazują pozycji w środku.
    const naKoniec = () => { try { pole.setSelectionRange(N, N); } catch (e) { /* nic */ } };
    pole.addEventListener('focus', () => { naKoniec(); rysuj(); });
    pole.addEventListener('click', naKoniec);
    pole.addEventListener('blur', rysuj);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const kod = K.oczyscKod(pole.value);
      if (!kod) { uwaga.textContent = `Kod ma ${N} znaki`; pole.focus(); return; }
      b.disabled = true;
      o.naKod(kod);
    });
    // Powrót przyciskiem „wstecz” odtwarza stronę z pamięci — przycisk ma znów działać.
    window.addEventListener('pageshow', rysuj);
    rysuj();
    return f;
  }

  /** Maskotka inline (działają animacje i nastroje z wspolne.css). */
  function maskotka(klasa) {
    const m = el('div', 'maskotka ' + klasa);
    m.setAttribute('aria-hidden', 'true');
    fetch('/grafika/maskotka.svg').then((r) => (r.ok ? r.text() : '')).then((s) => { m.innerHTML = s; }).catch(() => {});
    return m;
  }

  /**
   * Ekran na całą stronę: kod nie działa albo gra wygasła.
   * @param {object} o { kod, byla: gra była otwarta na tym urządzeniu, tv: strona ekranu (nie telefonu) }
   */
  function ekranBrak(o) {
    if (document.getElementById('brak-gry')) return;
    const w = el('section', 'brak-gry');
    w.id = 'brak-gry';
    const srodek = el('div', 'brak-srodek');
    const opis = el('p', 'brak-opis');
    if (o.byla) opis.textContent = 'Pokój wygasł albo serwer uruchomił się od nowa. Zacznijcie kolejną!';
    else opis.append('Kod ', el('b', '', o.kod || '????'), ' nie działa. Sprawdź literówkę albo poproś o nowy.');
    const inne = el('a', o.tv ? 'pk-idz brak-nowa' : 'brak-inne', o.tv ? 'Stwórz nową grę' : 'Strona główna');
    inne.href = o.tv ? '/tv' : '/';
    const pole = poleKodu({ przycisk: o.tv ? 'Pokaż grę' : 'Dołącz', naKod: (kod) => { location.href = (o.tv ? '/tv/' : '/p/') + kod; } });
    srodek.append(maskotka('brak-maskotka mysli'), el('h1', 'brak-tytul', o.byla ? 'Ta gra już się skończyła' : 'Nie ma takiej gry'), opis);
    // Na telefonie najpierw kod, na TV najpierw nowa gra — to ona jest tam najczęściej potrzebna.
    if (o.tv) srodek.append(inne, el('p', 'brak-albo', 'albo wpisz kod innej gry'), pole);
    else srodek.append(pole, inne);
    w.append(srodek);
    document.body.append(w);
  }

  window.BystrzakPokoj = { kodZAdresu, daj, ustaw, utworz, adresWs, przerwy, poleKodu, maskotka, ekranBrak, ZAMKNIECIE: K.POKOJE.ZAMKNIECIE };
})();
