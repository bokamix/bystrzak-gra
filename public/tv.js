// Bystrzak — ekran TV. Rysuje wyłącznie z migawki `stan` (docs/PROTOKOL.md).
(function () {
  'use strict';
  const K = window.BystrzakKonfig;
  const P = window.BystrzakPokoj;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const scena = $('#scena');

  let ws = null;
  let stan = null;
  let offset = 0;              // teraz serwera − Date.now()
  let seqLektor = null;
  let odblokowany = false;
  let wyciszony = false;
  let polaczony = false;
  let kod = P.kodZAdresu();    // (011) null = strona /tv: pokój dopiero powstanie
  let podglad = !!kod && !P.daj(kod, 'klucz'); // ekran bez klucza twórcy: pokazuje, nie steruje i nie czyta
  let koniecPokoju = false;
  const przerwy = P.przerwy();
  let tworze = false;          // trwa POST /pokoj
  let kluczSceny = null;
  let widok = null;            // { el, typ, d }
  let ostSekunda = null;
  const znani = new Set();     // gracze już widziani (dźwięk dołączenia)
  let pierwsza = true;
  let rankingPoprzedni = new Map(); // id → punkty z poprzedniego rankingu

  try { wyciszony = localStorage.getItem('bystrzak.tv.wycisz') === '1'; } catch (e) { /* brak localStorage */ }

  // ───────── narzędzia ─────────
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const h = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const fmt = (n) => Number(n).toLocaleString('pl-PL');
  const zeZnakiem = (n) => (n > 0 ? '+' + fmt(n) : n < 0 ? '−' + fmt(-n) : '0');
  const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 10;
  const teraz = () => Date.now() + offset;
  // (019) Zegar gry: w pauzie (i w odliczaniu 3-2-1) stoi na chwili jej startu. Odliczanie liczy z `teraz()`.
  const zegarGry = () => (stan && stan.pauza ? stan.pauza.od : teraz());
  function pozostalo() {
    if (!stan || stan.koniecFazy == null) return null;
    return Math.max(0, stan.koniecFazy - zegarGry());
  }
  const awatar = (g) => `<span class="awatar" style="--k:${h(g.kolor)}"><span>${h(g.awatar)}</span></span>`;
  const gracz = (id) => (stan && stan.gracze.find((g) => g.id === id)) || null;
  function lektor(fn, ...a) {
    try {
      const L = window.Lektor;
      const r = L && typeof L[fn] === 'function' ? L[fn](...a) : null;
      if (r && typeof r.catch === 'function') r.catch(() => {});
      return r;
    } catch (e) { return null; }
  }
  function wyslij(t, dodatki) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(Object.assign({ t }, dodatki)));
  }
  // Zmniejsza font elementu, aż zmieści się w wysokości `wys` (px) — od max do min (w rem).
  function dopasuj(el, wys, max, min, krok) {
    const r = remPx();
    let f = max;
    el.style.fontSize = f + 'rem';
    while (f > min && (el.scrollHeight > wys || el.scrollWidth > el.clientWidth + 1)) {
      f = Math.max(min, f - (krok || 0.2));
      el.style.fontSize = f + 'rem';
    }
    return f * r;
  }

  // ───────── dźwięki (WebAudio, bez plików) ─────────
  const Dzwiek = {
    ctx: null, master: null,
    init() {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC || this.ctx) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.16;
        this.master.connect(this.ctx.destination);
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      } catch (e) { this.ctx = null; }
    },
    ton(f, start, dl, typ, gl, fKon) {
      const c = this.ctx;
      if (!c || wyciszony || (stan && stan.pauza)) return; // (019) zaplanowane dźwięki sceny nie grają w pauzie
      try {
        const t = c.currentTime + start;
        const o = c.createOscillator();
        const g = c.createGain();
        o.type = typ || 'sine';
        o.frequency.setValueAtTime(f, t);
        if (fKon) o.frequency.exponentialRampToValueAtTime(fKon, t + dl);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(gl || 0.5, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dl);
        o.connect(g); g.connect(this.master);
        o.start(t); o.stop(t + dl + 0.05);
      } catch (e) { /* nic */ }
    },
    tik(ostatni) { this.ton(ostatni ? 1400 : 1050, 0, 0.05, 'square', 0.18); },
    ding() { this.ton(880, 0, 0.5, 'sine', 0.8); this.ton(1318.5, 0.11, 0.8, 'sine', 0.7); },
    fanfara() {
      [523.25, 659.25, 783.99].forEach((f, i) => this.ton(f, i * 0.12, 0.3, 'triangle', 0.6));
      this.ton(1046.5, 0.38, 1.1, 'triangle', 0.7);
      this.ton(1318.5, 0.38, 1.1, 'sine', 0.35);
      this.ton(783.99, 0.38, 1.1, 'sine', 0.3);
    },
    dolaczenie() { this.ton(520, 0, 0.16, 'sine', 0.5, 1040); this.ton(1560, 0.1, 0.18, 'sine', 0.25); },
    kategoria() { this.ton(660, 0, 0.12, 'triangle', 0.4); this.ton(990, 0.08, 0.25, 'triangle', 0.4); },
    // (007) pułapki: świst lotu, plaśnięcie trafienia, metaliczny brzęk tarczy; (012) terkot losowania, coraz wolniejszy
    losowanie(ms) { for (let i = 0; i < 9; i++) this.ton(700 + (i % 3) * 120, ms / 1000 * Math.pow(i / 9, 1.6), 0.04, 'square', 0.14); },
    swist() { this.ton(260, 0, 0.5, 'triangle', 0.35, 1400); this.ton(390, 0.05, 0.45, 'sine', 0.2, 2000); },
    plask() { this.ton(220, 0, 0.22, 'square', 0.4, 55); this.ton(880, 0, 0.08, 'triangle', 0.3, 300); },
    tarcza() { this.ton(1250, 0, 0.6, 'sine', 0.5); this.ton(1873, 0, 0.45, 'sine', 0.35); this.ton(2490, 0.02, 0.3, 'triangle', 0.15); },
    // (015) krótka fanfara przy 🥇 na podium szybkości (cichsza i krótsza niż ta z końca gry)
    podium() {
      [659.25, 783.99, 987.77].forEach((f, i) => this.ton(f, i * 0.09, 0.2, 'triangle', 0.45));
      this.ton(1318.5, 0.27, 0.7, 'triangle', 0.5);
      this.ton(987.77, 0.27, 0.7, 'sine', 0.25);
    },
  };

  // ───────── połączenie ─────────
  function polacz() {
    let s;
    try { s = new WebSocket(P.adresWs(kod)); } catch (e) { return ponow(); }
    ws = s;
    s.onopen = () => {
      if (ws !== s) return;
      polaczony = true;
      $('#polaczenie').classList.add('ukryty');
      zglosEkran();
    };
    s.onmessage = (e) => {
      if (ws !== s) return;
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m && m.t === 'stan' && m.stan) { przerwy.dziala(); przyjmij(m.stan); }
      else if (m && m.t === 'ekran') ustawPodglad(!m.steruje);
    };
    s.onclose = (e) => {
      if (ws !== s) return;
      polaczony = false;
      if (e.code === P.ZAMKNIECIE.brak) { // (011) zły kod albo pokój wygasł — nie ma do czego wracać
        koniecPokoju = true;
        lektor('stop');
        $('#polaczenie').classList.add('ukryty');
        return P.ekranBrak({ kod, byla: !!stan, tv: true });
      }
      $('#polaczenie').textContent = e.code === P.ZAMKNIECIE.pelny ? 'W tej grze jest już komplet. Próbuję dalej…'
        : e.code === P.ZAMKNIECIE.limit ? 'Za dużo połączeń albo prób z tej sieci. Próbuję dalej…' : 'Łączę z serwerem…';
      $('#polaczenie').classList.remove('ukryty');
      ponow(e.code);
    };
    s.onerror = () => {};
  }
  // (008) glos = ekran włączony, lektor czyta; (011) klucz = ten ekran stworzył grę i nią steruje
  function zglosEkran() {
    wyslij('tv', { glos: odblokowany && !podglad, klucz: P.daj(kod, 'klucz') });
  }
  function ustawPodglad(tak) {
    podglad = tak;
    document.body.classList.toggle('tryb-podgladu', tak);
    $('#podglad').classList.toggle('ukryty', !tak);
    $('#klawisze').classList.toggle('ukryty', tak);
    if (tak) { $('#start').classList.add('znika'); lektor('stop'); } // nic do odblokowania: podgląd jest niemy
  }

  // (011) Strona /tv: utwórz pokój i przejdź na /tv/<KOD>, żeby odświeżenie wróciło do tej samej gry.
  function utworzPokoj() {
    const mini = $('#start-mini');
    if (tworze) { // kliknięcie albo Spacja w trakcie: drugi POST zrobiłby drugi pokój
      $('#wlacz').textContent = 'Tworzę grę…';
      return;
    }
    tworze = true;
    P.utworz().then((p) => {
      tworze = false;
      kod = p.kod;
      history.replaceState(null, '', '/tv/' + kod);
      mini.textContent = 'kliknięcie włącza dźwięk i lektora';
      mini.classList.remove('blad');
      $('#wlacz').textContent = 'Włącz ekran';
      polacz();
    }, (e) => {
      tworze = false;
      mini.textContent = e.message;
      mini.classList.add('blad');
      $('#wlacz').textContent = 'Spróbuj ponownie';
    });
  }
  function ponow(kodZamkniecia) {
    setTimeout(polacz, przerwy.nastepna(kodZamkniecia));
  }

  function przyjmij(s) {
    offset = s.teraz - Date.now();
    const poprz = stan;
    stan = s;
    pokazKod(s);
    ustawPauze(s, poprz);
    // (008) `gotowe === false` = serwer jeszcze syntezuje kwestie na żywo (imię, przemowa) — porcję zaczynamy,
    // gdy przyjdą pliki (najpóźniej po ~8 s, wtedy z null → głos przeglądarki).
    if (s.lektor && s.lektor.seq !== seqLektor && s.lektor.gotowe !== false) {
      seqLektor = s.lektor.seq;
      czytajPorcje(s);
    }
    for (const g of s.gracze) {
      const k = g.id + '|' + g.imie;
      if (!znani.has(k)) {
        znani.add(k);
        if (!pierwsza && s.faza === 'lobby') Dzwiek.dolaczenie();
      }
    }
    pierwsza = false;
    rysuj(s, poprz);
  }

  // (019) Pauza: zasłona, lektor i dźwięki wstrzymane. Po wznowieniu plansza ataków rusza od nowa z właściwego
  // miejsca (liczy się od początku fazy, który serwer przesunął o pauzę).
  function ustawPauze(s, poprz) {
    const p = s.pauza;
    const byla = !!(poprz && poprz.pauza);
    const mozna = s.faza !== 'lobby' && s.faza !== 'koniec';
    $('#pauza-btn').classList.toggle('ukryty', !mozna || !!p);
    document.body.classList.toggle('w-pauzie', !!p);
    $('#pauza').classList.toggle('ukryty', !p);
    if (p) {
      lektor('wstrzymaj');
      try { if (Dzwiek.ctx && Dzwiek.ctx.state === 'running') Dzwiek.ctx.suspend().catch(() => {}); } catch (e) { /* nic */ }
      const g = p.kto === 'tv' ? null : gracz(p.kto);
      $('#pauza-kto').textContent = g ? 'Zatrzymał(a): ' + g.imie + ' ' + g.awatar : 'Zatrzymano z ekranu';
      $('#pauza').classList.toggle('odliczanie', p.wznowienie != null);
      if (p.wznowienie == null) $('#pauza-licznik').classList.add('ukryty');
    } else {
      lektor('wznow');
      try { if (Dzwiek.ctx && Dzwiek.ctx.state === 'suspended' && odblokowany) Dzwiek.ctx.resume().catch(() => {}); } catch (e) { /* nic */ }
      $('#pauza').classList.remove('odliczanie');
      if (byla && widok && widok.typ === 'ataki') kluczSceny = null;
    }
  }
  // Odliczanie 3-2-1 (z pętli klatek).
  let ostCyfra = null;
  function odliczaniePauzy() {
    const p = stan && stan.pauza;
    const l = $('#pauza-licznik');
    if (!p || p.wznowienie == null) { ostCyfra = null; return; }
    const krok = (p.odliczanie || 3000) / 3;
    const n = Math.max(1, Math.min(3, Math.ceil((p.wznowienie - teraz()) / krok)));
    l.classList.remove('ukryty');
    if (n !== ostCyfra) {
      ostCyfra = n;
      l.textContent = String(n);
      l.classList.remove('tik'); void l.offsetWidth; l.classList.add('tik');
    }
  }
  function przelaczPauze() {
    if (podglad || !stan) return;
    if (stan.pauza && stan.pauza.wznowienie == null) wyslij('wznow');
    else wyslij('pauza');
  }

  // (011) Poza lobby kod gry jest mały w rogu — żeby dało się dołączyć później.
  const adresGry = (s) => String(s.joinUrl || '').replace(/^https?:\/\//, '').replace(/\/p\/[^/]*$/, '');
  function pokazKod(s) {
    const m = $('#kod-mini');
    m.classList.toggle('ukryty', s.faza === 'lobby');
    const t = `${h(adresGry(s))} · kod <b>${h(s.kod)}</b>`;
    if (m.dataset.t !== t) { m.innerHTML = t; m.dataset.t = t; }
  }

  // ───────── sceny ─────────
  function typSceny(faza) {
    if (faza === 'pytanie' || faza === 'odpowiedz' || faza === 'odkrycie') return 'pytanie';
    return faza;
  }
  function klucz(s) {
    const t = typSceny(s.faza);
    if (t === 'pytanie') return ['q', s.runda ? s.runda.nr : 'F', s.pytanieNr, s.pytanie && s.pytanie.tresc].join('|');
    if (t === 'przeszkadzajki' || t === 'ataki') return [t, s.runda && s.runda.nr, s.pytanieNr].join('|');
    if (t === 'kategoria') return ['k', s.runda && s.runda.nr, s.kategoria && s.kategoria.opcje.join(',')].join('|');
    // (022) Kto to napisał?: osobna scena na pisanie i na każdą kartę (typowanie + odsłona); Zapamiętaj: na każdą turę
    const kk = s.konkurencja;
    if (t === 'konkurencja_gra' && kk && kk.rodzaj === 'kto') return [t, kk.nr, kk.etap === 'pisz' ? 'pisz' : 'karta' + (kk.karta ? kk.karta.nr : '')].join('|');
    if (t === 'konkurencja_gra' && kk && kk.rodzaj === 'zapamietaj') return [t, kk.nr, 'tura' + (kk.tura ? kk.tura.nr : '')].join('|');
    return t;
  }

  function rysuj(s, poprz) {
    const typ = typSceny(s.faza);
    if (!SCENY[typ]) return;
    const k = klucz(s);
    if (k !== kluczSceny) {
      for (const st of $$('.sc', scena)) {
        if (st.classList.contains('wychodzi')) { st.remove(); continue; }
        st.classList.add('wychodzi');
        setTimeout(() => st.remove(), 320);
      }
      const el = document.createElement('section');
      el.className = 'sc ' + (typ === 'pytanie' ? 'pytanie-sc' : typ === 'ranking' ? 'ranking-sc' : typ === 'zaklad' ? 'zaklad-sc' : typ === 'koniec' ? 'koniec-sc' : typ);
      scena.appendChild(el);
      kluczSceny = k;
      scena.dataset.sc = typ;
      const p = $('#przejscie');
      p.classList.remove('leci'); void p.offsetWidth; p.classList.add('leci');
      widok = { el, typ, d: {} };
      if (typ !== 'koniec') Konfetti.stop();
      SCENY[typ].buduj(s, el, widok.d);
    }
    SCENY[widok.typ].aktualizuj(s, widok.el, widok.d, poprz);
    ustawNastroj(s);
  }

  // Rząd awatarów graczy (pytanie/odkrycie), aktualizowany po id — animacje nie startują od nowa.
  function rzadGraczy(el, d, s) {
    if (!d.chipy) d.chipy = new Map();
    const n = s.gracze.length || 1;
    const gap = n > 10 ? 0.6 : 1.2;
    const w = Math.min(8.6, 74 / n - gap);
    el.style.setProperty('--gap', gap + 'rem');
    el.style.setProperty('--w', w + 'rem');
    el.style.setProperty('--a', Math.min(4.6, w * 0.62) + 'rem');
    el.style.setProperty('--f', Math.min(1.35, w * 0.19) + 'rem');
    const pytaniowa = s.faza === 'pytanie' || s.faza === 'odpowiedz' || s.faza === 'odkrycie';
    for (const g of s.gracze) {
      let c = d.chipy.get(g.id);
      if (!c) {
        c = document.createElement('div');
        c.className = 'chip';
        c.dataset.id = g.id;
        c.innerHTML = `${awatar(g)}<span class="imie">${h(g.imie)}</span><span class="ptaszek">✓</span><span class="pz-ikony"></span>`;
        el.appendChild(c);
        d.chipy.set(g.id, c);
      }
      c.classList.toggle('odp', pytaniowa && s.faza !== 'odkrycie' && !!g.odpowiedzial);
      c.classList.toggle('offline', !g.online);
      pokazTarcze($('.awatar', c), g.tarcza && !(s.pytanie && s.pytanie.final));
    }
    for (const [id, c] of d.chipy) {
      if (!s.gracze.some((g) => g.id === id)) { c.remove(); d.chipy.delete(id); }
    }
  }

  // (012) Znaczek Tarczy przy awatarze: gracz ma ją jeszcze na tę grę.
  function pokazTarcze(aw, ma) {
    const t = $('.ma-tarcze', aw);
    if (ma && !t) aw.insertAdjacentHTML('beforeend', '<i class="ma-tarcze">🛡️</i>');
    else if (!ma && t) t.remove();
  }

  const SCENY = {};

  // ── lobby ──
  SCENY.lobby = {
    buduj(s, el, d) {
      rankingPoprzedni = new Map();
      el.innerHTML = `
        <div class="lobby-lewa">
          <img class="logo-img" src="/grafika/logo.svg" alt="Bystrzak">
          <div class="lobby-tytul">${h(s.zestaw && s.zestaw.tytul)}</div>
          <div class="qr"><img src="/p/${encodeURIComponent(s.kod)}/qr.svg" alt="Kod QR do dołączenia"></div>
          <div class="adres"><small>Zeskanuj albo wejdź na</small><span>${h(adresGry(s))}</span><small>i wpisz kod</small></div>
          <div class="kod-duzy" aria-label="Kod gry ${h(s.kod)}">${[...s.kod].map((z) => `<b>${h(z)}</b>`).join('')}</div>
        </div>
        <div class="lobby-prawa">
          <h2>Gracze <span class="ile"></span></h2>
          <div class="lobby-gracze"></div>
          <div class="lobby-dol">
            <div class="wskazowka dla-hosta"><b>Start:</b> przycisk na telewizorze albo pierwszy gracz na telefonie.</div>
            <div class="wskazowka dla-podgladu"><b>To tylko podgląd.</b> Grę prowadzi ekran, na którym ją stworzono.</div>
            <button class="btn" type="button" data-akcja="start">Start ▶</button>
          </div>
        </div>`;
      d.lista = $('.lobby-gracze', el);
      d.el = new Map();
    },
    aktualizuj(s, el, d) {
      const n = s.gracze.length;
      const [kol, wys] = n <= 6 ? [2, 8.6] : n <= 12 ? [3, 7] : [4, 5.2];
      d.lista.style.setProperty('--kol', kol);
      d.lista.style.setProperty('--wys', wys + 'rem');
      $('.ile', el).textContent = n ? String(n) : '';
      $('[data-akcja="start"]', el).disabled = n === 0;
      const pusto = $('.lobby-pusto', d.lista);
      if (!n && !pusto) d.lista.innerHTML = '<div class="lobby-pusto">📱 Czekam na pierwszego gracza…</div>';
      if (n && pusto) pusto.remove();
      for (const g of s.gracze) {
        let e = d.el.get(g.id);
        if (!e) {
          e = document.createElement('div');
          e.className = 'lobby-gracz';
          d.lista.appendChild(e);
          d.el.set(g.id, e);
        }
        const tresc = `${awatar(g)}<span class="imie">${h(g.imie)}</span>${s.vip === g.id ? '<span class="vip">VIP</span>' : ''}`;
        if (e.dataset.t !== tresc) { e.innerHTML = tresc; e.dataset.t = tresc; }
        // (017) gracz zmienił nick/awatar na telefonie — krótka podmiana z błyskiem
        const prof = g.imie + '|' + g.awatar;
        if (e.dataset.p && e.dataset.p !== prof) {
          e.classList.remove('podmiana');
          void e.offsetWidth;
          e.classList.add('podmiana');
        }
        e.dataset.p = prof;
        e.style.setProperty('--k', g.kolor);
        e.classList.toggle('offline', !g.online);
      }
      for (const [id, e] of d.el) {
        if (!s.gracze.some((g) => g.id === id)) { e.remove(); d.el.delete(id); }
      }
    },
  };

  // ── zaczynamy (006): krótka plansza po starcie ──
  SCENY.zaczynamy = {
    buduj(s, el) {
      el.innerHTML = `<div class="zaczynamy-napis">Zaczynamy!</div>
        <div class="zaczynamy-gracze">${s.gracze.map((g) => `<span class="zaczynamy-gracz" style="--k:${h(g.kolor)}">${awatar(g)}<b>${h(g.imie)}</b></span>`).join('')}</div>
        <div class="zaczynamy-pod">📱 Telefony w dłoń</div>`;
    },
    aktualizuj() {},
  };

  // ── kategoria ──
  const KOLORY_KAT = ['#33e1ff', '#ff3d8b', '#c6ff3d', '#ffd23f'];
  SCENY.kategoria = {
    buduj(s, el, d) {
      const r = s.runda || { nr: 1, z: 1, mnoznik: 1 };
      const opcje = (s.kategoria && s.kategoria.opcje) || [];
      // (021) Runda graczy: bez wyboru, plansza z tematami od graczy.
      if (r.graczy) {
        d.obowiazkowa = true;
        el.classList.add('obowiazkowa');
        el.innerHTML = `
          <div class="runda-tytul">Runda <em>${r.nr}</em> z ${r.z}</div>
          <div class="obow-plansza">
            <div class="obow-ikona">🎤</div>
            <div class="obow-napis">Runda graczy!</div>
            <div class="obow-pod">Pytania na wasze tematy</div>
            <div class="graczy-tematy">${(r.tematy || []).map((t, i) => `<span class="temat-karta" style="--i:${i}">${h(t.awatar)}<b>${h(t.tekst)}</b><small>${h(t.imie)}</small></span>`).join('')}</div>
          </div>
          <div class="pasek-czasu" data-zegar="pasek"><i></i></div>`;
        Dzwiek.kategoria();
        return;
      }
      el.innerHTML = `
        <div class="runda-tytul">Runda <em>${r.nr}</em> z ${r.z}</div>
        ${r.mnoznik > 1 ? `<div class="naglowek"><span class="znaczek x2">Punkty ×${r.mnoznik}</span></div>` : ''}
        <div class="wybiera"></div>
        <div class="karty" style="--n:${Math.max(1, opcje.length)}">
          ${opcje.map((o, i) => `<div class="karta-kat" style="--kc:${KOLORY_KAT[i % KOLORY_KAT.length]}">
            <div class="ikona">${ikonaKat(o)}</div><div class="nazwa">${h(o)}</div></div>`).join('')}
        </div>
        <div class="pasek-czasu" data-zegar="pasek"><i></i></div>`;
      for (const n of $$('.nazwa', el)) dopasuj(n, n.parentElement.clientHeight * 0.45, 3.6, 2, 0.2);
      d.wybrana = undefined;
    },
    aktualizuj(s, el, d) {
      if (d.obowiazkowa) return;
      const k = s.kategoria || { opcje: [], wybrana: null, wybierajacy: null };
      const g = gracz(k.wybierajacy);
      const wyb = $('.wybiera', el);
      let html;
      if (k.wybrana != null) html = `Kategoria: <b>${h(k.opcje[k.wybrana])}</b>`;
      else if (g) html = `${awatar(g)}<span>🎲 Wylosowano: <b>${h(g.imie)}</b> · wybiera kategorię na telefonie</span>`;
      else html = 'Losuję kategorię…';
      if (wyb.dataset.t !== html) { wyb.innerHTML = html; wyb.dataset.t = html; }
      if (d.wybrana !== k.wybrana) {
        if (d.wybrana === null && k.wybrana != null) Dzwiek.kategoria();
        d.wybrana = k.wybrana;
        $('.karty', el).classList.toggle('wybrano', k.wybrana != null);
        $$('.karta-kat', el).forEach((c, i) => c.classList.toggle('ta', i === k.wybrana));
      }
    },
  };

  // ── pytanie / odpowiedź / odkrycie ──
  SCENY.pytanie = {
    buduj(s, el, d) {
      const q = s.pytanie;
      const r = s.runda;
      const n = q.odpowiedzi ? q.odpowiedzi.length : 0;
      d.liczba = q.typ === 'liczba';
      let srodek;
      if (d.liczba) {
        srodek = `<div class="liczba-panel" style="--wys:11rem"><span class="tel">📱</span>
          <div class="co">Wpisz liczbę na telefonie${q.jednostka ? `<small>jednostka: ${h(q.jednostka)}</small>` : ''}</div></div>`;
      } else {
        const [kol, wys] = n <= 2 ? [2, 8.6] : n === 3 ? [3, 8] : n === 4 ? [2, 6.6] : [3, 6.2];
        srodek = `<div class="odpowiedzi" style="--kol:${kol};--wys:${wys}rem">${q.odpowiedzi.map((o, i) => `
          <div class="kafel" style="--kk:${K.KOLORY_ODPOWIEDZI[i % K.KOLORY_ODPOWIEDZI.length]}">
            <i class="glosy"></i>
            <span class="ksztalt"><span>${K.KSZTALTY[i % K.KSZTALTY.length]}</span></span>
            <span class="tekst">${h(o)}</span>
            <span class="kto"></span><span class="licznik"></span>
          </div>`).join('')}</div>
          <div class="na-telefonie"><span class="tel">📱</span>Odpowiadaj na telefonie</div>`;
        // Uczciwość: kafelki z odpowiedziami są w DOM, ale TV pokazuje je dopiero w `odkrycie` (CSS).
      }
      const etykieta = q.final
        ? '<span class="znaczek final">FINAŁ</span>'
        : `<span class="znaczek">${r ? `Runda ${r.nr}/${r.z} · ` : ''}Pytanie ${s.pytanieNr}${s.pytanWRundzie ? '/' + s.pytanWRundzie : ''}</span>`;
      el.innerHTML = `
        <div class="naglowek">
          ${etykieta}
          ${!q.final && r && r.mnoznik > 1 ? `<span class="znaczek x2">×${r.mnoznik}</span>` : ''}
          ${q.final ? '<span class="znaczek">wszystko albo nic: ± zakład</span>' : ''}
          <span class="znaczek kat">${ikonaKat(q.final ? 'final' : q.kategoria)}${h(q.kategoria)}</span>
          ${q.temat ? `<span class="znaczek temat-od">Temat od: ${h(q.temat.awatar)} <b>${h(q.temat.imie)}</b></span>` : ''}
          <span class="odstep"></span>
          <div class="zegar" data-zegar="liczby"><b></b></div>
        </div>
        <div class="tresc-box"><p class="tresc">${h(q.tresc)}</p></div>
        ${srodek}
        <div class="gracze-rzad"></div>`;
      d.rzad = $('.gracze-rzad', el);
      el.classList.toggle('z-pz', (s.rzuty || []).length > 0); // miejsce na ikony nad awatarami
      for (const f of ['pytanie', 'odpowiedz', 'odkrycie']) el.classList.toggle('faza-' + f, s.faza === f);
      d.dopasuj = () => {
        const box = $('.tresc-box', el);
        const t = $('.tresc', el);
        const wys = box.clientHeight - remPx() * 1.2;
        if (stan && stan.faza === 'odkrycie') dopasuj(t, Math.max(remPx() * 4, wys), 3, 2, 0.1);
        else dopasuj(t, wys, d.liczba ? 5.4 : 7, 4, 0.1); // bez kafelków pytanie jest większe
        for (const tk of $$('.kafel .tekst', el)) dopasuj(tk, tk.parentElement.clientHeight * 0.92, 2.8, 1.5, 0.1);
      };
      d.dopasuj();
      d.odkryte = false;
    },
    aktualizuj(s, el, d) {
      for (const f of ['pytanie', 'odpowiedz', 'odkrycie']) el.classList.toggle('faza-' + f, s.faza === f);
      const z = $('.zegar', el);
      z.classList.toggle('czyta', s.faza === 'pytanie');
      z.style.opacity = s.faza === 'odkrycie' ? '0' : '1';
      if (s.faza === 'pytanie') $('b', z).textContent = '🎙';
      rzadGraczy(d.rzad, d, s);
      rysujPz(s, d);
      if (s.faza === 'odkrycie' && s.odkrycie && !d.odkryte) {
        d.odkryte = true;
        pokazOdkrycie(s, el, d);
      }
    },
  };

  // ── (010, 012) wybór ofiary: tajny, więc TV pokazuje tylko, kto już zdecydował ──
  const PZ = K.PRZESZKADZAJKI || {};
  const kartaPz = (rodzaj) => `<span class="pz-kartonik k-${h(rodzaj)}"><span>${h((PZ[rodzaj] || {}).ikona || '?')}</span></span>`;
  const wpisLegendy = (k, opis) => `<div class="pzw-karta k-${h(k)}">${kartaPz(k)}<div><b>${h(PZ[k].nazwa)}</b><small>${h(opis)}</small></div></div>`;
  SCENY.przeszkadzajki = {
    buduj(s, el, d) {
      const r = s.runda;
      el.innerHTML = `
        <div class="naglowek">
          <span class="odstep"></span>
          <span class="znaczek">${r ? `Runda ${r.nr}/${r.z} · ` : ''}Przed pytaniem ${s.pytanieNr}/${s.pytanWRundzie}</span>
          <div class="zegar" data-zegar="liczby"><b></b></div>
        </div>
        <div class="pzw-tytul">W kogo <em>rzucasz?</em></div>
        <div class="pzw-pod">📱 Wybierz ofiarę na telefonie. Pułapkę wylosuje gra.</div>
        <div class="pzw-gracze"></div>
        <div class="pzw-legenda">
          <div class="pzw-pulapki">${Object.keys(PZ).filter((k) => !PZ[k].obronna).map((k) => wpisLegendy(k, PZ[k].opis)).join('')}</div>
          ${wpisLegendy('tarcza', 'raz na grę, zamiast rzutu')}
        </div>`;
      d.lista = $('.pzw-gracze', el);
      d.el = new Map();
    },
    aktualizuj(s, el, d) {
      const n = s.gracze.length;
      const [kol, a] = n <= 4 ? [n, 8.4] : n <= 6 ? [n, 7.4] : n <= 10 ? [5, 5.6] : [7, 5];
      d.lista.style.setProperty('--kol', kol);
      d.lista.style.setProperty('--a', (n > 14 ? 3.4 : a) + 'rem');
      d.lista.style.setProperty('--kolw', (n <= 4 ? 20 : 15) + 'rem');
      d.lista.style.setProperty('--odst', (n > 14 ? 0.5 : 1.4) + 'rem');
      for (const g of s.gracze) {
        let e = d.el.get(g.id);
        if (!e) {
          e = document.createElement('div');
          e.className = 'pzw-gracz';
          e.innerHTML = `<span class="pzw-aw">${awatar(g)}<span class="ptaszek">✓</span></span><span class="im">${h(g.imie)}</span><span class="st"></span>`;
          d.lista.appendChild(e);
          d.el.set(g.id, e);
        }
        if (g.zdecydowal && !e.classList.contains('gotowe') && d.byl) Dzwiek.dolaczenie();
        e.classList.toggle('gotowe', !!g.zdecydowal);
        pokazTarcze($('.awatar', e), g.tarcza);
        e.classList.toggle('offline', !g.online);
        const t = g.zdecydowal ? 'gotowe' : !g.online ? 'offline' : 'wybiera…';
        const st = $('.st', e);
        if (st.textContent !== t) st.textContent = t;
      }
      for (const [id, e] of d.el) if (!s.gracze.some((g) => g.id === id)) { e.remove(); d.el.delete(id); }
      d.byl = true;
    },
  };

  // ── (010, 012) plansza ataków: wiersz po wierszu atakujący → losowanie pułapki → lot w ofiarę; wszystkie zostają ──
  // Animacje to CSS z opóźnieniem liczonym od startu fazy na serwerze, więc TV odświeżony w trakcie (ujemne
  // opóźnienie) pokazuje od razu to, co już się wydarzyło.
  SCENY.ataki = {
    buduj(s, el) {
      const wpisy = K.wpisyAtakow(s.rzuty || []);
      const n = wpisy.length;
      const kol = n <= 4 ? 1 : n <= 10 ? 2 : 3;
      const rzedy = Math.ceil(n / kol);
      const wys = Math.min(n <= 2 ? 15 : 12, (42 - 1 * (rzedy - 1)) / rzedy);
      const krok = s.krokAtaku || 400;
      const los = (s.animacjaAtaku || 2000) / 2; // pierwsza połowa wpisu: losowanie, druga: lot
      const minelo = s.koniecFazy == null ? 0 : Math.max(0, s.dlugoscFazy - (s.koniecFazy - s.teraz));
      const strona = (g, klasa, dodatek) => `<span class="atk-kto ${klasa}" style="--k:${h(g ? g.kolor : '#fff')}"><span class="atk-aw">${g ? awatar(g) : ''}${dodatek || ''}</span><b>${h(g ? g.imie : '?')}</b></span>`;
      el.innerHTML = `<h2>Kto kogo <em>atakuje?</em></h2>
        <div class="atk-plansza kol${kol}" style="--kol:${kol};--wys:${wys}rem;--los:${los}ms">${wpisy.map((r, i) => {
          const p = PZ[r.rodzaj] || { ikona: '?', nazwa: '?' };
          const styl = `--start:${Math.round(i * krok - minelo)}ms`;
          if (r.rodzaj === 'tarcza') {
            return `<div class="atk k-tarcza sama" style="${styl}">${strona(gracz(r.od), 'od z-tarcza')}<span class="atk-sama">🛡️ ${h(p.nazwa)} w górze</span></div>`;
          }
          return `<div class="atk k-${h(r.rodzaj)}${r.zablokowane ? ' zablok' : ''}" style="${styl}">
            ${strona(gracz(r.od), 'od')}
            <span class="atk-tor"><i class="atk-linia"></i><span class="atk-karta"><span class="atk-ik beben"><span>${K.ikonyLosowania(r.rodzaj, i).map((x) => `<i>${h(x)}</i>`).join('')}</span></span><b class="po-losie"><span>${h(p.nazwa)}</span></b></span>${r.zablokowane ? '<span class="atk-stop">Zablokowane!</span>' : ''}</span>
            ${strona(gracz(r.cel), 'cel', r.zablokowane ? '<span class="atk-tarcza">🛡️</span>' : '')}
          </div>`;
        }).join('')}</div>`;
      wpisy.forEach((r, i) => {
        const za = i * krok - minelo;
        if (za < -50) return;
        const graj = (ms, fn) => setTimeout(() => { if (el.isConnected && !el.classList.contains('wychodzi')) Dzwiek[fn](los); }, Math.max(0, ms));
        if (r.rodzaj === 'tarcza') { graj(za, 'tarcza'); return; }
        if (i === 0) graj(za, 'losowanie');
        if (n <= 8) graj(za + los, 'swist'); // przy większej liczbie wpisów same trafienia, inaczej robi się szum
        graj(za + los * 1.5, r.zablokowane ? 'tarcza' : 'plask');
      });
    },
    aktualizuj() {},
  };

  // (007, 010) Przy ofierze w pytaniu: ikona pułapki z małym awatarem atakującego, nad awatarem (nie na imieniu).
  function rysujPz(s, d) {
    const rzuty = s.rzuty || [];
    for (const [id, c] of d.chipy || []) {
      const moje = rzuty.filter((r) => r.cel === id);
      c.classList.toggle('z-tarcza', moje.some((r) => r.rodzaj === 'tarcza'));
      const html = moje.filter((r) => r.rodzaj !== 'tarcza').map((r) => {
        const od = gracz(r.od);
        return `<span class="pz-ikona k-${h(r.rodzaj)}${r.zablokowane ? ' zablok' : ''}"><b>${h((PZ[r.rodzaj] || {}).ikona || '?')}</b>${od ? awatar(od) : ''}</span>`;
      }).join('') || (moje.length ? `<span class="pz-ikona k-tarcza"><b>${h(PZ.tarcza.ikona)}</b></span>` : '');
      const box = $('.pz-ikony', c);
      if (box.dataset.t !== html) { box.innerHTML = html; box.dataset.t = html; }
    }
  }

  // (015) Panel „Najszybsi” (pytania liczbowe: „Najbliżej”) po prawej w odkryciu: 🥈 🥇 🥉 na stopniach, wchodzą od 3. do 1.,
  // pod spodem reszta poprawnych w kolejności czasu. Rysuje tylko `odkrycie.podium` z serwera.
  const MEDAL = ['🥇', '🥈', '🥉'];
  function panelPodium(s, el, d, podium, liczba) {
    const q = s.pytanie;
    const top = podium.slice(0, 3).map((p) => ({ p, g: gracz(p.id) })).filter((x) => x.g);
    const k = top.length;
    const T0 = 1.0; const KROK = 0.6; // s: kiedy wchodzi 3. miejsce i co ile następne
    const opis = (p) => (liczba
      ? `<span class="np-czas">${h(fmt(p.odp))}</span><small>${p.roznica === 0 ? 'Dokładnie!' : h(K.tekstRoznicy(p.roznica, q.jednostka))}</small>`
      : `<span class="np-czas">${h(K.tekstCzasu(p.czasMs))}</span>`);
    const stopien = (x, i) => (x ? `<div class="np-st m${Math.min(3, x.p.miejsce)}" style="--d:${(T0 + (k - 1 - i) * KROK).toFixed(2)}s;--k:${h(x.g.kolor)}">
        <div class="np-kto"><span class="np-aw">${awatar(x.g)}<i class="np-medal">${MEDAL[Math.min(3, x.p.miejsce) - 1]}</i></span>
          <b class="np-im">${h(x.g.imie)}</b>${opis(x.p)}</div>
        <div class="np-blok"><span>${x.p.miejsce}</span></div></div>` : '');
    const reszta = liczba ? [] : podium.slice(3).map((p) => ({ p, g: gracz(p.id) })).filter((x) => x.g);
    const dwie = reszta.length > 4;
    const max = dwie ? 10 : 4;
    const pokaz = reszta.length > max ? reszta.slice(0, max - 1) : reszta;
    const tR = (T0 + k * KROK + 0.2).toFixed(2);
    const wiersze = pokaz.map((x, i) => `<div class="np-r" style="animation-delay:${(Number(tR) + i * 0.05).toFixed(2)}s">
        <span class="np-m">${x.p.miejsce <= 3 ? MEDAL[x.p.miejsce - 1] : x.p.miejsce + '.'}</span>${awatar(x.g)}<span class="np-im">${h(x.g.imie)}</span><span class="np-cz">${h(K.tekstCzasu(x.p.czasMs))}</span></div>`).join('') +
      (reszta.length > pokaz.length ? `<div class="np-r np-wiecej" style="animation-delay:${tR}s">+${reszta.length - pokaz.length} więcej</div>` : '');
    const panel = document.createElement('aside');
    panel.className = 'najszybsi' + (liczba ? ' liczba' : '') + (pokaz.length > 6 ? ' ciasno' : ''); // długa lista: niższe stopnie
    panel.innerHTML = `<h3>${liczba ? '🎯 Najbliżej' : '⚡ Najszybsi'}</h3>
      <div class="np-podium n${k}">${stopien(top[1], 1)}${stopien(top[0], 0)}${stopien(top[2], 2)}</div>
      ${wiersze ? `<div class="np-reszta${dwie ? ' dwie' : ''}">${wiersze}</div>` : ''}`;
    el.appendChild(panel);
    el.classList.add('z-podium');
    // dół panelu nad rzędem graczy (z miejscem na „+850” nad awatarami); rząd stoi różnie zależnie od treści sceny
    const uloz = () => {
      const rz = $('.gracze-rzad', el);
      if (rz && el.clientHeight) panel.style.bottom = ((el.clientHeight - rz.offsetTop) / remPx() + 2.4).toFixed(2) + 'rem';
    };
    const dop = d.dopasuj;
    d.dopasuj = () => { dop(); uloz(); };
    // fanfara przy 🥇 (gdy ktoś jest na 1. miejscu), tylko gdy scena jeszcze stoi
    if (k && top[0].p.miejsce === 1) {
      setTimeout(() => { if (el.isConnected && !el.classList.contains('wychodzi')) Dzwiek.podium(); }, (T0 + (k - 1) * KROK) * 1000 + 150);
    }
  }

  function pokazOdkrycie(s, el, d) {
    const o = s.odkrycie;
    const q = s.pytanie;
    const wynikPo = new Map(o.wyniki.map((w) => [w.id, w]));
    const podium = (o.podium || []).filter((p) => gracz(p.id));
    // na podium liczbowym są trzej najlepsi — lista obok pokazuje resztę odpowiedzi
    const naPodium = new Set(d.liczba ? podium.slice(0, 3).map((p) => p.id) : []);
    if (d.liczba) {
      const odp = o.wyniki.filter((w) => w.odp != null && !naPodium.has(w.id))
        .map((w) => ({ w, g: gracz(w.id), odl: Math.abs(w.odp - o.poprawna) }))
        .filter((x) => x.g)
        .sort((a, b) => a.odl - b.odl || (a.w.czasMs || 0) - (b.w.czasMs || 0));
      const n = odp.length;
      const kol = n > 5 ? 2 : 1;
      const rzedy = Math.max(1, Math.ceil(n / kol));
      const gesto = rzedy > 5; // (010) > 10 odpowiedzi: wyższy panel i większe litery w wierszu
      const wys = gesto ? 19.5 : 15;
      const rz = Math.min(3.6, (wys - (gesto ? 0.3 : 0.6) * (rzedy - 1)) / rzedy);
      const lista = odp.map((x, i) => {
        const msc = x.w.miejsce; // (010) liczy serwer, tylko wśród odpowiedzi w tolerancji
        return `<div class="liczba-poz${msc === 1 ? ' pierwsze' : ''}${x.w.wTolerancji ? '' : ' daleko'}" style="animation-delay:${0.3 + i * 0.06}s">
          <span class="msc">${msc ? msc + '.' : '–'}</span>${awatar(x.g)}<span class="im">${h(x.g.imie)}</span>
          <span class="wart">${h(fmt(x.w.odp))}</span><span class="powod">${h(K.powodLiczby(x.w, q.jednostka))}</span><span class="pkt${x.w.punkty ? '' : ' zero'}">${zeZnakiem(x.w.punkty)}</span></div>`;
      }).join('') || (naPodium.size ? '' : '<div class="liczba-poz"><span class="im">Nikt nie odpowiedział</span></div>');
      const wynik = document.createElement('div');
      wynik.className = 'liczba-wynik' + (gesto ? ' gesto' : '');
      wynik.style.setProperty('--wys', wys + 'rem');
      wynik.innerHTML = `<div class="liczba-poprawna"><small>Poprawna odpowiedź</small><b>${h(fmt(o.poprawna))}</b>${q.jednostka ? `<span>${h(q.jednostka)}</span>` : ''}</div>
        <div class="liczba-lista${kol > 1 ? ' dwie' : ''}" style="--kol:${kol};--rz:${rz}rem">${lista}</div>`;
      const panel = $('.liczba-panel', el);
      if (panel) panel.replaceWith(wynik);
    } else {
      const rozklad = o.rozklad || [];
      const suma = rozklad.reduce((a, b) => a + b, 0) || 1;
      $$('.kafel', el).forEach((k, i) => {
        k.classList.add(i === o.poprawna ? 'dobra' : 'zla');
        const ile = rozklad[i] || 0;
        $('.glosy', k).style.width = (ile / suma * 100) + '%';
        $('.licznik', k).textContent = String(ile);
        const kto = o.wyniki.filter((w) => w.odp === i).map((w) => gracz(w.id)).filter(Boolean);
        const max = podium.length ? 2 : 4; // (015) z panelem podium kafelki są węższe
        $('.kto', k).innerHTML = (kto.length > max ? `<span class="wiecej">+${kto.length - max}</span>` : '') +
          kto.slice(0, max).reverse().map(awatar).join('');
      });
      // (015) z panelem po prawej kafelki mają mniej miejsca: 3 odpowiedzi w kolumnie, 5–6 w dwóch
      const siatka = $('.odpowiedzi', el);
      const n = rozklad.length;
      if (podium.length && siatka && n !== 2 && n !== 4) {
        siatka.style.setProperty('--kol', n === 3 ? 1 : 2);
        siatka.style.setProperty('--wys', (n === 3 ? 5.4 : 5.4) + 'rem');
      }
    }
    if (podium.length) panelPodium(s, el, d, podium, d.liczba);
    if (o.ciekawostka) {
      const c = document.createElement('div');
      c.className = 'ciekawostka';
      c.innerHTML = `<span class="zar">💡</span><span>${h(o.ciekawostka)}</span>`;
      d.rzad.before(c);
    }
    for (const [id, c] of d.chipy || []) {
      const w = wynikPo.get(id);
      if (!w || !w.punkty || $('.delta', c)) continue;
      const span = document.createElement('span');
      span.className = 'delta' + (w.punkty < 0 ? ' minus' : w.punkty === 0 ? ' zero' : '');
      span.textContent = w.punkty === 0 ? (w.odp == null ? '—' : '0') : zeZnakiem(w.punkty);
      c.appendChild(span);
    }
    d.dopasuj();
    Dzwiek.ding();
  }

  // ── ranking ──
  SCENY.ranking = {
    buduj(s, el, d) {
      const r = s.runda;
      el.innerHTML = `<h2>Ranking<small>${r ? `po rundzie ${r.nr} z ${r.z}` : 'wyniki'}</small></h2><div class="tabela"></div>`;
      const tab = $('.tabela', el);
      const n = s.gracze.length || 1;
      const wysTab = 56.25 - 4.6 - 9.2;
      const gap = n > 10 ? 0.4 : 0.8;
      const hRz = Math.min(6, (wysTab - gap * (n - 1)) / n);
      const krok = hRz + gap;
      tab.style.setProperty('--h', hRz + 'rem');
      const indeks = new Map(s.gracze.map((g, i) => [g.id, i]));
      const przed = s.gracze.slice().sort((a, b) =>
        (rankingPoprzedni.get(b.id) || 0) - (rankingPoprzedni.get(a.id) || 0) || indeks.get(a.id) - indeks.get(b.id));
      const mscPrzed = new Map(przed.map((g, i) => [g.id, i]));
      const wiersze = s.gracze.map((g, i) => {
        const pop = rankingPoprzedni.get(g.id) || 0;
        const zm = g.punkty - pop;
        const ruch = mscPrzed.get(g.id) - i;
        const w = document.createElement('div');
        w.className = 'wiersz m' + (i + 1);
        w.style.setProperty('--k', g.kolor);
        w.style.transform = `translateY(${mscPrzed.get(g.id) * krok}rem)`;
        w.style.animationDelay = (mscPrzed.get(g.id) * 0.05) + 's';
        w.innerHTML = `<span class="msc">${mscPrzed.get(g.id) + 1}</span>${awatar(g)}<span class="im">${h(g.imie)}</span>
          <span class="zm${zm < 0 ? ' minus' : ''}">${zm ? zeZnakiem(zm) : ''}</span>
          <span class="ruch ${ruch > 0 ? 'gora' : ruch < 0 ? 'dol' : ''}">${ruch > 0 ? '▲' : ruch < 0 ? '▼' : ''}</span>
          <span class="pkt">${fmt(pop)}</span>`;
        tab.appendChild(w);
        return { w, g, i, pop };
      });
      d.timer = setTimeout(() => {
        tab.classList.add('ruszyla');
        const t0 = performance.now();
        for (const x of wiersze) {
          x.w.style.transform = `translateY(${x.i * krok}rem)`;
          x.w.className = 'wiersz m' + (x.i + 1);
          $('.msc', x.w).textContent = String(x.i + 1);
        }
        const licz = (t) => {
          const p = Math.min(1, (t - t0) / 1200);
          const e = 1 - Math.pow(1 - p, 3);
          for (const x of wiersze) $('.pkt', x.w).textContent = fmt(Math.round(x.pop + (x.g.punkty - x.pop) * e));
          if (p < 1 && el.isConnected) requestAnimationFrame(licz);
        };
        requestAnimationFrame(licz);
      }, 900);
      rankingPoprzedni = new Map(s.gracze.map((g) => [g.id, g.punkty]));
    },
    aktualizuj() {},
  };

  // ── (018) mini-konkurencje: zapowiedź, gra, wynik z małym podium ──
  // (022) Kto to napisał? nie ma bonusu za podium — punkty z typowania
  const bonusKonk = (kk) => (kk.punktyZaMiejsca === false ? '🎯 +100 za trafienie · ✍️ autor +50 za każdego, kto go rozpozna' : 'bonus 🥇 +300 · 🥈 +200 · 🥉 +100');
  const krokKonk = (kk) => (kk.karta ? `<span class="znaczek kk-krok">karta ${kk.karta.nr} z ${kk.karta.z}</span>` : kk.tura ? `<span class="znaczek kk-krok">tura ${kk.tura.nr} z ${kk.tura.z}</span>` : '');
  const naglKonk = (kk, zegar) => `<div class="naglowek"><span class="znaczek kk-znaczek">${h(kk.ikona)} Konkurencja · ${h(kk.nazwa)}</span>
    ${krokKonk(kk)}<span class="znaczek">${bonusKonk(kk)}</span><span class="odstep"></span>${zegar ? '<div class="zegar" data-zegar="liczby"><b></b></div>' : ''}</div>`;
  function gotowiKonk(el, s) {
    const box = $('.kk-gotowi', el);
    if (!box) return;
    const html = s.gracze.filter((g) => g.online || g.odpowiedzial).map((g) =>
      `<span class="kk-g${g.odpowiedzial ? ' jest' : ''}">${awatar(g)}<b>${h(g.imie)}</b><i>✓</i></span>`).join('');
    if (box.dataset.t !== html) { box.innerHTML = html; box.dataset.t = html; }
  }
  SCENY.konkurencja = {
    buduj(s, el) {
      const kk = s.konkurencja;
      el.innerHTML = `<div class="kk-plansza">
          <div class="kk-etykieta">Konkurencja dodatkowa</div>
          <div class="kk-ikona">${h(kk.ikona)}</div>
          <div class="kk-nazwa">${h(kk.nazwa)}</div>
          <div class="kk-zasady">${h(kk.zasady)}</div>
          <div class="kk-bonusy">${kk.punktyZaMiejsca === false ? '<span>🎯 +100 za trafienie</span><span>✍️ +50 dla autora za każdego, kto go rozpozna</span>'
            : '<span>🥇 +300</span><span>🥈 +200</span><span>🥉 +100</span>'}</div>
        </div>
        <div class="pasek-czasu" data-zegar="pasek"><i></i></div>`;
      Dzwiek.kategoria();
    },
    aktualizuj() {},
  };
  // ── (022) Kto to napisał?: pisanie, karta (typowanie → odsłona autora) ──
  function budujKto(s, el, d) {
    const kk = s.konkurencja;
    if (kk.etap === 'pisz') {
      el.innerHTML = `${naglKonk(kk, true)}<div class="kto-tv">
          <div class="kto-tv-karta pusta"><div class="kto-tv-pocz">${h(kk.zdanie)}</div><div class="kto-tv-kropki"><i></i><i></i><i></i></div></div>
        </div>
        <div class="na-telefonie"><span class="tel">📱</span>Dokończ zdanie na telefonie — nikt nie zobaczy, kto co napisał</div>
        <div class="kk-gotowi"></div>`;
      return;
    }
    const k = kk.karta || {};
    el.innerHTML = `${naglKonk(kk, true)}<div class="kto-tv">
        <div class="kto-tv-karta"><div class="kto-tv-pocz">${h(kk.zdanie)}</div><div class="kto-tv-tekst">${h(k.tekst)}</div>
          <div class="kto-tv-podpis"><span class="kto-tv-znak">?</span><b>Kto to napisał?</b></div></div>
        <div class="kto-tv-typy"></div>
      </div>
      <div class="na-telefonie"><span class="tel">📱</span>Typuj autora na telefonie</div>
      <div class="kk-gotowi"></div>`;
    d.odkryta = false;
    dopasuj($('.kto-tv-tekst', el), remPx() * 18, 6, 3.4);
  }
  function aktualizujKto(s, el, d) {
    const kk = s.konkurencja;
    const k = kk.karta;
    if (kk.etap !== 'odslona' || !k || d.odkryta) { gotowiKonk(el, s); return; }
    d.odkryta = true;
    el.classList.add('odslona');
    dopasuj($('.kto-tv-tekst', el), remPx() * 20, 4.6, 2.6);
    const autor = gracz(k.autor);
    const podpis = $('.kto-tv-podpis', el);
    if (autor) podpis.innerHTML = `${awatar(autor)}<b>${h(autor.imie)}</b>`;
    podpis.classList.add('odkryty');
    const typy = k.typy || [];
    const ile = typy.filter((t) => t.trafil).length;
    const P = K.PUNKTY;
    $('.kto-tv-typy', el).innerHTML = `<h3>${ile ? `Rozpoznali: ${ile} z ${typy.length}` : typy.length ? 'Nikt nie zgadł! 🕵️' : 'Nikt nie typował'}</h3>
      <div class="kto-tv-lista">${typy.map((t, i) => {
        const g = gracz(t.id);
        const na = gracz(t.na);
        if (!g) return '';
        return `<div class="kto-tv-typ${t.trafil ? ' ok' : ''}" style="animation-delay:${(0.5 + i * 0.12).toFixed(2)}s">${awatar(g)}<span class="im">${h(g.imie)}</span>
          <span class="str">→</span>${na ? awatar(na) : ''}<span class="kk-pkt">${t.trafil ? '+' + P.ktoTrafienie : '✖'}</span></div>`;
      }).join('')}</div>
      ${autor && ile ? `<div class="kto-tv-autor-pkt">✍️ ${h(autor.imie)} +${ile * P.ktoAutor}</div>` : ''}`;
    Dzwiek.ding();
  }

  // ── (022) Zapamiętaj: siatka 6 obrazków (patrz) → zakryta (pytanie na telefonach) → odsłona z zaznaczeniem ──
  const pytanieZapTv = (t) => (t.typ === 'nie' ? 'Którego <em>NIE</em> było?' : `Co było na polu ${t.pozycja + 1}?`);
  function budujZap(s, el, d) {
    const kk = s.konkurencja;
    const t = kk.tura || {};
    d.siatka = t.siatka || null;
    d.etap = null;
    el.innerHTML = `${naglKonk(kk, true)}<div class="zap-tv-napis"></div>
      <div class="zap-tv"><div class="zap-siatka">${Array.from({ length: 6 }, (_, i) => `<div class="zap-pole" style="--d:${(0.08 * i).toFixed(2)}s">
          <span class="zap-nr">${i + 1}</span><div class="zap-in"><b class="przod">${h(d.siatka ? d.siatka[i] : '')}</b><b class="tyl">?</b></div></div>`).join('')}</div>
        <div class="zap-bok"></div></div>
      <div class="na-telefonie"></div>
      <div class="kk-gotowi"></div>`;
  }
  function aktualizujZap(s, el, d) {
    const kk = s.konkurencja;
    const t = kk.tura || {};
    if (t.siatka && !d.siatka) {
      d.siatka = t.siatka;
      $$('.zap-pole .przod', el).forEach((b, i) => { b.textContent = t.siatka[i]; });
    }
    if (d.etap !== kk.etap) {
      d.etap = kk.etap;
      el.dataset.etap = kk.etap;
      const napis = $('.zap-tv-napis', el);
      const tel = $('.na-telefonie', el);
      if (kk.etap === 'patrz') {
        napis.innerHTML = '👀 Zapamiętaj!';
        tel.innerHTML = '<span class="tel">⏱</span>Za chwilę obrazki znikną';
      } else if (kk.etap === 'pytanie') {
        napis.innerHTML = pytanieZapTv(t);
        tel.innerHTML = '<span class="tel">📱</span>Odpowiadaj na telefonie';
        if (t.typ === 'pozycja') $$('.zap-pole', el)[t.pozycja].classList.add('szukane');
        Dzwiek.kategoria();
      } else if (kk.etap === 'odslona') {
        napis.innerHTML = pytanieZapTv(t);
        const dobra = t.opcje[t.dobra];
        if (t.typ === 'pozycja') $$('.zap-pole', el)[t.pozycja].classList.add('dobre');
        else $('.zap-bok', el).innerHTML = `<div class="zap-nie"><small>Nie było:</small><b>${h(dobra)}</b></div>`;
        const odp = t.odpowiedzi || [];
        const ok = odp.filter((x) => x.dobrze).length;
        tel.innerHTML = odp.length ? `✔ Dobrze: ${ok} z ${odp.length}` : 'Nikt nie odpowiedział';
        $('.kk-gotowi', el).innerHTML = odp.map((x) => { const g = gracz(x.id); return g ? `<span class="kk-g jest${x.dobrze ? '' : ' zle'}">${awatar(g)}<b>${h(g.imie)}</b><i>${x.dobrze ? '✓' : '✖'}</i></span>` : ''; }).join('');
        $('.kk-gotowi', el).dataset.t = 'odslona';
        Dzwiek.ding();
      }
    }
    if (kk.etap !== 'odslona') gotowiKonk(el, s);
  }

  SCENY.konkurencja_gra = {
    buduj(s, el, d) {
      const kk = s.konkurencja;
      if (kk.rodzaj === 'kto') return budujKto(s, el, d);
      if (kk.rodzaj === 'zapamietaj') return budujZap(s, el, d);
      let srodek = '';
      if (kk.rodzaj === 'refleks') {
        srodek = '<div class="kk-tv-ref czerwone"><b>Czekaj…</b><small>📱 stukaj na telefonie, gdy zrobi się zielono</small></div>';
      } else if (kk.rodzaj === 'uloz') {
        srodek = `<div class="tresc-box"><p class="tresc kk-polecenie">🔢 ${h(kk.polecenie)}</p></div>
          <div class="kk-tv-el">${kk.elementy.map((t, i) => `<div class="kk-karta" style="--d:${(0.1 + i * 0.12).toFixed(2)}s"><span>${String.fromCharCode(65 + i)}</span>${h(t)}</div>`).join('')}</div>
          <div class="na-telefonie"><span class="tel">📱</span>Ułóż na telefonie</div>`;
      } else {
        srodek = `<div class="tresc-box"><p class="tresc kk-polecenie">${h(kk.pytanie)}</p></div>
          <div class="kk-tv-opcje" style="--n:${kk.opcje.length}">${kk.opcje.map((o, i) => `<div class="kk-opcja" style="--kk:${K.KOLORY_ODPOWIEDZI[i]};--d:${(0.1 + i * 0.12).toFixed(2)}s"><span class="ksztalt">${K.KSZTALTY[i]}</span>${h(o)}</div>`).join('')}</div>
          <div class="na-telefonie"><span class="tel">📱</span>Co wybierze większość? Głosuj na telefonie</div>`;
      }
      el.innerHTML = `${naglKonk(kk, kk.rodzaj !== 'refleks')}${srodek}<div class="kk-gotowi"></div>`;
      d.zielone = false;
    },
    aktualizuj(s, el, d) {
      const kk = s.konkurencja;
      if (kk.rodzaj === 'kto') return aktualizujKto(s, el, d);
      if (kk.rodzaj === 'zapamietaj') return aktualizujZap(s, el, d);
      if (kk.rodzaj === 'refleks' && kk.etap === 'teraz' && !d.zielone) {
        d.zielone = true;
        const r = $('.kk-tv-ref', el);
        r.classList.replace('czerwone', 'zielone');
        $('b', r).textContent = 'TERAZ!';
        Dzwiek.ding();
      }
      gotowiKonk(el, s);
    },
  };
  SCENY.konkurencja_wynik = {
    buduj(s, el) {
      const kk = s.konkurencja;
      const w = kk.wynik || { podium: [], wyniki: [] };
      const sek = (ms) => (ms / 1000).toFixed(3).replace('.', ',') + '\u00a0s';
      let lewa = '';
      if (kk.rodzaj === 'refleks') {
        const lista = w.wyniki.map((x) => ({ x, g: gracz(x.id) })).filter((y) => y.g && (y.x.czasMs != null || y.x.falstart))
          .sort((a, b) => (a.x.falstart - b.x.falstart) || (a.x.czasMs - b.x.czasMs));
        lewa = `<h3>⚡ Czasy reakcji</h3><div class="kk-wiersze">${lista.map((y, i) => `<div class="kk-w${y.x.falstart ? ' zle' : ''}" style="animation-delay:${(0.2 + i * 0.08).toFixed(2)}s">
          <span class="m">${y.x.miejsce ? y.x.miejsce + '.' : '–'}</span>${awatar(y.g)}<span class="im">${h(y.g.imie)}</span>
          <span class="cz">${y.x.falstart ? 'FALSTART' : sek(y.x.czasMs)}</span><span class="kk-pkt">${y.x.punkty ? zeZnakiem(y.x.punkty) : ''}</span></div>`).join('') || '<div class="kk-w">Nikt nie stuknął</div>'}</div>`;
      } else if (kk.rodzaj === 'kto') {
        // (022) wszystkie karty z autorami i liczbą trafień
        const karty = w.karty || [];
        lewa = `<h3>🕵️ ${h(kk.zdanie)}</h3><div class="kk-wiersze kto-wiersze">${karty.map((x, i) => {
          const a = gracz(x.autor);
          const ok = (x.typy || []).filter((t) => t.trafil).length;
          return `<div class="kk-w kto-w" style="animation-delay:${(0.2 + i * 0.15).toFixed(2)}s"><span class="txt">„${h(x.tekst)}”</span>
            ${a ? awatar(a) : ''}<span class="cz">${ok}/${(x.typy || []).length} ✔</span></div>`;
        }).join('') || '<div class="kk-w">Nikt nic nie napisał 🤐</div>'}</div>`;
      } else if (kk.rodzaj === 'zapamietaj') {
        // (022) gracze z trafieniami w obu turach i sumą czasu trafień
        const tury = w.tury || [];
        const lista = w.wyniki.map((x) => ({ x, g: gracz(x.id) })).filter((y) => y.g && Array.isArray(y.x.odp) && y.x.odp.some((o) => o != null))
          .sort((a, b) => (a.x.miejsce || 99) - (b.x.miejsce || 99) || (b.x.trafione || 0) - (a.x.trafione || 0));
        lewa = `<h3>🧠 ${tury.map((t, i) => `tura ${i + 1}: ${h(t.opcje[t.dobra])}`).join(' · ')}</h3><div class="kk-wiersze">${lista.map((y, i) => `<div class="kk-w" style="animation-delay:${(0.2 + i * 0.08).toFixed(2)}s">
          <span class="m">${y.x.miejsce ? y.x.miejsce + '.' : '–'}</span>${awatar(y.g)}<span class="im">${h(y.g.imie)}</span>
          <span class="zap-znaki">${tury.map((t, j) => (y.x.odp[j] == null ? '<i>–</i>' : y.x.odp[j] === t.dobra ? '<i class="ok">✔</i>' : '<i class="zle">✖</i>')).join('')}</span>
          <span class="cz">${y.x.czasMs != null ? K.tekstCzasu(y.x.czasMs) : ''}</span><span class="kk-pkt">${y.x.punkty ? zeZnakiem(y.x.punkty) : ''}</span></div>`).join('') || '<div class="kk-w">Nikt nie odpowiedział</div>'}</div>`;
      } else if (kk.rodzaj === 'uloz') {
        const u = w.ulozenie;
        lewa = `<h3>🔢 ${h(kk.polecenie)}</h3><div class="kk-wiersze">${u.elementy.map((t, i) => `<div class="kk-w ok" style="animation-delay:${(0.2 + i * 0.25).toFixed(2)}s">
          <span class="m">${i + 1}.</span><span class="im">${h(t)}</span>${u.podpisy ? `<span class="cz">${h(u.podpisy[i])}</span>` : ''}</div>`).join('')}</div>`;
      } else {
        const suma = (w.rozklad || []).reduce((a, b) => a + b, 0) || 1;
        lewa = `<h3>👥 ${h(kk.pytanie)}</h3><div class="kk-slupki">${kk.opcje.map((o, i) => {
          const ile = (w.rozklad || [])[i] || 0;
          const kto = w.wyniki.filter((x) => x.odp === i).map((x) => gracz(x.id)).filter(Boolean);
          return `<div class="kk-slupek${(w.zwycieskie || []).includes(i) ? ' wygrywa' : ''}" style="--kk:${K.KOLORY_ODPOWIEDZI[i]};--p:${(ile / suma).toFixed(3)}">
            <i></i><span class="ksztalt">${K.KSZTALTY[i]}</span><span class="im">${h(o)}</span><span class="kto">${kto.slice(0, 5).map(awatar).join('')}</span><b>${ile}</b></div>`;
        }).join('')}</div>`;
      }
      const top = w.podium.slice(0, 3).map((p) => ({ p, g: gracz(p.id) })).filter((x) => x.g);
      const k = top.length;
      const st = (x, i) => (x ? `<div class="np-st m${Math.min(3, x.p.miejsce)}" style="--d:${(0.8 + (k - 1 - i) * 0.6).toFixed(2)}s;--k:${h(x.g.kolor)}">
          <div class="np-kto"><span class="np-aw">${awatar(x.g)}<i class="np-medal">${MEDAL[Math.min(3, x.p.miejsce) - 1]}</i></span>
          <b class="np-im">${h(x.g.imie)}</b><span class="np-czas">+${x.p.punkty}</span></div>
          <div class="np-blok"><span>${x.p.miejsce}</span></div></div>` : '');
      el.innerHTML = `${naglKonk(kk, false)}<div class="kk-wynik"><div class="kk-lewa">${lewa}</div>
        <aside class="najszybsi kk-podium"><h3>🏆 ${kk.punktyZaMiejsca === false ? 'Najlepsi' : 'Bonus'}</h3>${k ? `<div class="np-podium n${k}">${st(top[1], 1)}${st(top[0], 0)}${st(top[2], 2)}</div>` : `<div class="kk-pusto">${kk.punktyZaMiejsca === false ? 'Nikt nie zdobył punktów' : 'Nikt nie zdobył bonusu'}</div>`}</aside></div>`;
      Dzwiek.ding();
      if (k && top[0].p.miejsce === 1) setTimeout(() => { if (el.isConnected && !el.classList.contains('wychodzi')) Dzwiek.podium(); }, (0.8 + (k - 1) * 0.6) * 1000 + 150);
    },
    aktualizuj() {},
  };

  // ── zakład ──
  SCENY.zaklad = {
    buduj(s, el, d) {
      const kat = s.kategoria && s.kategoria.opcje && s.kategoria.opcje[0];
      const n = s.gracze.length;
      el.innerHTML = `
        <div class="final-napis">FINAŁ</div>
        ${kat ? `<div class="zaklad-kat">Kategoria pytania finałowego<b>${ikonaKat(kat)} ${h(kat)}</b></div>` : ''}
        <div class="zaklad-info">Postawcie część swoich punktów na telefonach
          <small>dobra odpowiedź: + stawka · zła albo brak: − stawka</small></div>
        <div class="zaklad-gracze" style="--f:${n > 12 ? 1.5 : n > 6 ? 1.8 : 2.2}rem"></div>
        <div class="pasek-czasu" data-zegar="pasek"><i></i></div>`;
      d.lista = $('.zaklad-gracze', el);
      d.el = new Map();
    },
    aktualizuj(s, el, d) {
      for (const g of s.gracze) {
        let e = d.el.get(g.id);
        if (!e) {
          e = document.createElement('div');
          e.className = 'zaklad-g';
          e.innerHTML = `${awatar(g)}<span class="im">${h(g.imie)}</span><span class="st"></span>`;
          d.lista.appendChild(e);
          d.el.set(g.id, e);
        }
        e.classList.toggle('jest', !!g.odpowiedzial);
        $('.st', e).textContent = g.odpowiedzial ? '✓ postawione' : 'myśli…';
      }
    },
  };

  // ── koniec ──
  SCENY.koniec = {
    buduj(s, el, d) {
      const g = s.gracze;
      const stopien = (x, m, d) => (x ? `<div class="stopien s${m}" style="--d:${d}s">
          <div class="kto">${m === 1 ? '<div class="korona">👑</div>' : ''}${awatar(x)}<div class="im">${h(x.imie)}</div><div class="pkt">${fmt(x.punkty)} pkt</div></div>
          <div class="blok">${m}</div></div>` : '');
      el.innerHTML = `
        <h2>Koniec gry!</h2>
        <div class="podium">${stopien(g[1], 2, 1.0)}${stopien(g[0], 1, 1.6)}${stopien(g[2], 3, 0.6)}</div>
        <div class="reszta">${g.slice(3).map((x, i) => `<div class="reszta-g"><span class="m">${i + 4}.</span>${awatar(x)}<span class="im">${h(x.imie)}</span><span class="p">${fmt(x.punkty)}</span></div>`).join('')}</div>
        <div class="koniec-dol"><button class="btn" type="button" data-akcja="nowa_gra">Nowa gra ↻</button></div>
        <div class="dymek-przemowy" hidden></div>`;
      d.dymek = $('.dymek-przemowy', el);
      d.stanP = '';
      setTimeout(() => { if (el.isConnected) { Dzwiek.fanfara(); Konfetti.start(); } }, 1500);
    },
    // (008) Przemowa zwycięzcy: „<imię> pisze przemowę…”, potem duży dymek z wiadomością nad podium.
    aktualizuj(s, el, d) {
      const p = s.przemowa;
      const st = !p ? '' : p.trwa ? 'pisze' : p.tekst ? 'mowi:' + p.tekst : '';
      if (st === d.stanP) return;
      d.stanP = st;
      const autor = p && s.gracze.find((g) => g.id === p.autor);
      el.classList.toggle('z-przemowa', st.startsWith('mowi'));
      el.classList.toggle('z-dymkiem', !!(st && autor));
      if (!st || !autor) { d.dymek.hidden = true; return; }
      d.dymek.hidden = false;
      d.dymek.classList.toggle('pisze', st === 'pisze');
      d.dymek.innerHTML = st === 'pisze'
        ? `<div class="dp-kto">${awatar(autor)}<span>${h(autor.imie)} pisze przemowę</span><span class="kropki"><i></i><i></i><i></i></span></div>`
        : `<div class="dp-kto">${awatar(autor)}<span>${h(autor.imie)} mówi:</span></div><div class="dp-tekst">„${h(p.tekst)}”</div>`;
      ulozDymek(el, d);
      // podium jeszcze wjeżdża (animacja do ~2,3 s) — popraw położenie po animacji; resize też
      clearTimeout(d.tUloz);
      d.tUloz = setTimeout(() => { if (el.isConnected && !d.dymek.hidden) ulozDymek(el, d); }, 2600);
      d.dopasuj = () => { if (!d.dymek.hidden) ulozDymek(el, d); };
    },
  };
  // Dymek obok zwycięzcy (stopień 1), po stronie z większym miejscem; nie wyżej niż awatar sąsiada po tej stronie.
  // Tekst (do 80 szerokich znaków) zmniejsza font, aż się zmieści.
  function ulozDymek(el, d) {
    const r = remPx();
    const sc = el.getBoundingClientRect();
    const zw = $('.stopien.s1 .awatar', el);
    if (!zw || !sc.width) return;
    const a = zw.getBoundingClientRect();
    const lewo = (a.left - sc.left) / r;
    const prawo = (sc.right - a.right) / r;
    const naPrawo = prawo >= lewo;
    const szer = Math.max(16, Math.min(40, (naPrawo ? prawo : lewo) - 3));
    const top = 2.4;
    // sąsiedzi po wybranej stronie: dymek kończy się nad ich awatarami
    let dol = 30;
    for (const k of $$('.stopien:not(.s1) .kto', el)) {
      const b = k.getBoundingClientRect();
      const poStronie = naPrawo ? b.right > a.right : b.left < a.left;
      if (poStronie) dol = Math.min(dol, (b.top - sc.top) / r - 1);
    }
    const dy = d.dymek;
    dy.style.top = top + 'rem';
    dy.style.maxWidth = szer + 'rem';
    dy.style.width = dy.classList.contains('pisze') ? 'auto' : szer + 'rem';
    dy.style.left = (naPrawo ? (a.right - sc.left) / r + 1.2 : (a.left - sc.left) / r - 1.2 - szer) + 'rem';
    dy.classList.toggle('ogon-prawo', !naPrawo);
    const t = $('.dp-tekst', dy);
    if (t) {
      const naglowek = ($('.dp-kto', dy).getBoundingClientRect().height / r) + 4.2; // nagłówek + padding + odstęp
      dopasuj(t, Math.max(4, dol - top - naglowek) * r, 3, 1.5, 0.1);
    }
    if (!naPrawo && dy.classList.contains('pisze')) dy.style.left = Math.max(1, (a.left - sc.left) / r - 1.2 - dy.getBoundingClientRect().width / r) + 'rem';
  }

  // ───────── konfetti (canvas) ─────────
  const Konfetti = {
    cz: [], raf: null, koniec: 0,
    start() {
      const cv = $('#konfetti');
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
      const W = cv.width; const H = cv.height;
      const kolory = K.KOLORY.concat(['#ffffff', '#ffd23f']);
      const skala = W / 1920;
      // wystrzał z dołu środka + deszcz z góry przez kilka sekund
      this.cz = Array.from({ length: 320 }, (_, i) => (i < 120 ? {
        x: W * (0.3 + Math.random() * 0.4), y: H * 0.75,
        vx: (Math.random() - 0.5) * 22 * skala, vy: -(12 + Math.random() * 14) * skala,
      } : {
        x: Math.random() * W, y: -Math.random() * H * 1.6,
        vx: (Math.random() - 0.5) * 2 * skala, vy: (1.5 + Math.random() * 2.5) * skala,
      })).map((c) => Object.assign(c, {
        r: (8 + Math.random() * 10) * skala, k: kolory[Math.floor(Math.random() * kolory.length)],
        a: Math.random() * 6.28, va: (Math.random() - 0.5) * 0.3, f: Math.random() * 6.28,
      }));
      this.koniec = performance.now() + 9000;
      const ctx = cv.getContext('2d');
      const krok = (t) => {
        ctx.clearRect(0, 0, W, H);
        for (const c of this.cz) {
          c.vy = Math.min(c.vy + 0.35 * skala, 4.5 * skala); c.vx *= 0.985; c.x += c.vx + Math.sin(c.f += 0.05) * skala; c.y += c.vy; c.a += c.va;
          ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.a);
          ctx.fillStyle = c.k; ctx.fillRect(-c.r / 2, -c.r / 4, c.r, c.r / 2);
          ctx.restore();
        }
        if (t < this.koniec) this.raf = requestAnimationFrame(krok);
        else { ctx.clearRect(0, 0, W, H); this.raf = null; }
      };
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(krok);
    },
    stop() {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = null;
      const cv = $('#konfetti');
      cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
    },
  };

  // ───────── grafika: maskotka, ikony, cząsteczki ─────────
  const IKONY = [
    [/fina[lł]/, 'final'], [/histor|dziej|wojn|kr[oó]l|staro/, 'historia'], [/geograf|kraj|stolic|[sś]wiat|podr[oó]/, 'geografia'],
    [/nauk|fizyk|chemi|biolog|medycyn|wynalaz/, 'nauka'], [/zwierz|fauna/, 'zwierzeta'], [/przyrod|natur|ro[sś]li|ekolog/, 'przyroda'],
    [/sport|pi[lł]k|olimp/, 'sport'], [/muzyk|piose|zesp[oó]/, 'muzyka'], [/film|kino|serial|telewiz/, 'film'],
    [/literat|ksi[aą][zż]|pisar|poez/, 'ksiazka'], [/kosmos|astronom|planet|gwiazd/, 'kosmos'],
    [/jedzen|kuchn|kulinar|potraw|nap[oó]j/, 'jedzenie'], [/techn|komput|internet|informat|gry/, 'technika'],
    [/sztuk|malar/, 'sztuka'], [/liczb|matem/, 'liczby'], [/j[eę]zyk|s[lł]ow/, 'jezyk'], [/mieszan|r[oó][zż]n|og[oó]ln/, 'mieszanka'],
  ];
  function ikonaKat(nazwa) {
    const n = String(nazwa || '').toLowerCase();
    const t = (IKONY.find(([re]) => re.test(n)) || [null, 'ogolne'])[1];
    return `<svg class="ik" aria-hidden="true"><use href="/grafika/ikony.svg#i-${t}"/></svg>`;
  }
  function nastroj(faza) {
    if (faza === 'odkrycie' || faza === 'koniec') return 'radosc';
    if (faza === 'kategoria' || faza === 'przeszkadzajki' || faza === 'pytanie' || faza === 'odpowiedz' || faza === 'zaklad') return 'mysli';
    return 'macha';
  }
  function ustawNastroj(s) {
    const m = $('#maskotka');
    const n = nastroj(s.faza);
    if (!m.classList.contains(n)) {
      m.classList.remove('macha', 'mysli', 'radosc');
      m.classList.add(n);
    }
  }
  fetch('/grafika/maskotka.svg').then((r) => (r.ok ? r.text() : '')).then((svg) => {
    if (!svg) return;
    $('#maskotka').innerHTML = svg;
    $('.start-maskotka').innerHTML = svg;
  }).catch(() => {});

  function mow(s) {
    const r = lektor('powiedz', (s.lektor.kwestie || []).slice(), Array.isArray(s.lektor.pliki) ? s.lektor.pliki.slice() : undefined);
    return r;
  }
  // (006) Po przeczytaniu porcji zgłoś `lektor_koniec` — serwer dokłada pauzę, zanim przejdzie dalej.
  // (008) Tylko ekran z włączonym głosem: niewłączona karta TV nic nie czyta i nic nie zgłasza (serwer i tak
  // liczy tylko `{t:'tv', glos:true}`), więc nie skraca pauzy.
  function czytajPorcje(s) {
    if (!odblokowany || podglad) return;
    const seq = s.lektor.seq;
    if (!(s.lektor.kwestie || []).length) lektor('stop'); // (010) pusta porcja = cisza, także dla poprzedniej
    const r = (s.lektor.kwestie || []).length ? mow(s) : null;
    if (r && typeof r.then === 'function') r.then(() => wyslij('lektor_koniec', { seq }), () => wyslij('lektor_koniec', { seq }));
    else wyslij('lektor_koniec', { seq });
  }
  try {
    if (window.Lektor && typeof Lektor.onMowi === 'function') {
      Lektor.onMowi((tak) => {
        document.body.classList.toggle('lektor-mowi', !!tak);
        if (Dzwiek.master && Dzwiek.ctx) Dzwiek.master.gain.setTargetAtTime(tak ? 0.07 : 0.16, Dzwiek.ctx.currentTime, 0.1);
      });
    }
  } catch (e) { /* starszy lektor bez onMowi */ }

  const Czasteczki = {
    start() {
      const cv = $('#czasteczki');
      const ctx = cv.getContext('2d');
      let W = 0; let H = 0; let cz = [];
      const rozmiar = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 1);
        W = cv.width = Math.round(innerWidth * dpr); H = cv.height = Math.round(innerHeight * dpr);
        const kol = ['198,255,61', '51,225,255', '255,61,139', '255,255,255', '255,210,63'];
        cz = Array.from({ length: 70 }, () => ({
          x: Math.random() * W, y: Math.random() * H, r: (0.6 + Math.random() * 2.2) * W / 1920,
          vy: -(0.08 + Math.random() * 0.35) * W / 1920, vx: (Math.random() - 0.5) * 0.15, f: Math.random() * 6.28,
          k: kol[Math.floor(Math.random() * kol.length)], a: 0.25 + Math.random() * 0.55,
        }));
      };
      rozmiar();
      window.addEventListener('resize', rozmiar);
      const krok = () => {
        ctx.clearRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'lighter';
        for (const c of cz) {
          c.y += c.vy; c.x += c.vx + Math.sin(c.f += 0.01) * 0.2;
          if (c.y < -10) { c.y = H + 10; c.x = Math.random() * W; }
          const a = c.a * (0.6 + 0.4 * Math.sin(c.f * 3));
          const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r * 4);
          g.addColorStop(0, `rgba(${c.k},${a})`); g.addColorStop(1, `rgba(${c.k},0)`);
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(c.x, c.y, c.r * 4, 0, 6.283); ctx.fill();
        }
        requestAnimationFrame(krok);
      };
      requestAnimationFrame(krok);
    },
  };
  Czasteczki.start();

  // ───────── pętla zegara ─────────
  function petla() {
    requestAnimationFrame(petla);
    odliczaniePauzy();
    if (!stan || !widok) return;
    const r = pozostalo();
    const dl = stan.dlugoscFazy || 1;
    const p = r == null ? 1 : Math.max(0, Math.min(1, r / dl));
    const zLiczbami = stan.faza === 'odpowiedz' || stan.faza === 'przeszkadzajki' || stan.faza === 'konkurencja_gra';
    const malo = stan.faza === 'przeszkadzajki' ? 3000 : 5000;
    for (const z of $$('[data-zegar]', widok.el)) {
      z.style.setProperty('--p', p.toFixed(4));
      if (z.dataset.zegar === 'liczby' && zLiczbami) {
        const b = $('b', z);
        const t = r == null ? '' : String(Math.ceil(r / 1000));
        if (b.textContent !== t) b.textContent = t;
      }
      z.classList.toggle('malo', zLiczbami && r != null && r > 0 && r <= malo);
    }
    if (stan.faza === 'odpowiedz' && r != null && r > 0) {
      const sek = Math.ceil(r / 1000);
      if (sek <= 5 && sek !== ostSekunda) { ostSekunda = sek; Dzwiek.tik(sek === 1); }
    } else {
      ostSekunda = null;
    }
  }

  // ───────── sterowanie ─────────
  function odblokuj() {
    if (!kod) return utworzPokoj(); // pierwsza próba się nie udała albo jeszcze trwa
    if (odblokowany || podglad) return;
    odblokowany = true;
    Dzwiek.init();
    $('#start').classList.add('znika');
    let r = null;
    try { r = window.Lektor && Lektor.init(); } catch (e) { r = null; }
    zglosEkran(); // od teraz ten ekran czyta i zgłasza lektor_koniec
    Promise.resolve(r).catch(() => {}).then(() => {
      lektor('wycisz', wyciszony);
      if (stan && stan.lektor && stan.lektor.gotowe !== false) { seqLektor = stan.lektor.seq; czytajPorcje(stan); }
    });
  }
  function przelaczWycisz() {
    wyciszony = !wyciszony;
    try { localStorage.setItem('bystrzak.tv.wycisz', wyciszony ? '1' : '0'); } catch (e) { /* nic */ }
    lektor('wycisz', wyciszony);
    $('#wycisz').classList.toggle('ukryty', !wyciszony);
    document.body.classList.toggle('wyciszony', wyciszony);
  }
  function pelnyEkran() {
    try {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    } catch (e) { /* nic */ }
  }

  $('#wlacz').addEventListener('click', (e) => { e.currentTarget.blur(); odblokuj(); });
  $('#pauza-btn').addEventListener('click', (e) => { e.currentTarget.blur(); przelaczPauze(); });
  $('#pauza-wznow').addEventListener('click', (e) => { e.currentTarget.blur(); przelaczPauze(); });
  scena.addEventListener('click', (e) => {
    const b = e.target.closest('[data-akcja]');
    if (!b || podglad) return;
    b.blur();
    if (!odblokowany) odblokuj();
    wyslij(b.dataset.akcja);
  });
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || koniecPokoju) return;
    const k = e.key;
    if (k === ' ' || k === 'Enter') {
      e.preventDefault();
      if (podglad) return;
      if (!odblokowany) odblokuj();
      else wyslij('dalej');
    } else if (k === 'p' || k === 'P' || k === 'Escape') {
      // (019) Esc w pełnym ekranie przeglądarka zabiera na wyjście z pełnego ekranu — pewny jest P
      if (k === 'Escape' && document.fullscreenElement) return;
      przelaczPauze();
    } else if (k === 'm' || k === 'M') {
      przelaczWycisz();
    } else if (k === 'f' || k === 'F') {
      pelnyEkran();
    }
  });
  let tResize = null;
  window.addEventListener('resize', () => {
    clearTimeout(tResize);
    tResize = setTimeout(() => { if (widok && widok.d.dopasuj) widok.d.dopasuj(); }, 150);
  });

  $('#wycisz').classList.toggle('ukryty', !wyciszony);
  document.body.classList.toggle('wyciszony', wyciszony);

  // Do testów (zrzuty, zgodność zegara).
  window.BystrzakTV = {
    get stan() { return stan; },
    get wyciszony() { return wyciszony; },
    get polaczony() { return polaczony; },
    get odblokowany() { return odblokowany; },
    get podglad() { return podglad; },
    pozostaloMs: pozostalo,
  };

  if (podglad) ustawPodglad(true);
  if (kod) polacz(); else utworzPokoj();
  requestAnimationFrame(petla);
})();
