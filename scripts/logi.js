#!/usr/bin/env node
// Bystrzak — czytelny przebieg gry z logu serwera (013).
//   npm run logi -- <KOD> [--plik logi/2026-12-19.jsonl …] [--katalog logi] [--wszystko]
//   npm run logi                      → lista pokoi w logach
// Domyślnie czyta wszystkie pliki *.jsonl z LOGI_DIR (albo logi/ w repo). Format logu: serwer/logi.js, docs/HOSTING.md.
'use strict';

const fs = require('fs');
const path = require('path');

const KORZEN = path.join(__dirname, '..');
const LITERY = 'ABCDEFGH';

/**
 * Czyta pliki JSONL linia po linii (strumieniem — 14 dni logu nie trafia naraz do pamięci) i woła `naZdarzenie(z)`.
 * Z `kod` parsuje tylko linie z `"pokoj":"KOD"` (szybki filtr tekstowy przed JSON.parse). Zwraca liczbę uszkodzonych linii.
 */
async function przegladaj(pliki, kod, naZdarzenie) {
  const readline = require('readline');
  const znacznik = kod ? `"pokoj":${JSON.stringify(String(kod).toUpperCase())}` : '"pokoj":';
  let zle = 0;
  for (const p of pliki) {
    let strumien;
    try { strumien = fs.createReadStream(p, { encoding: 'utf8' }); } catch (e) { continue; }
    const czytnik = readline.createInterface({ input: strumien, crlfDelay: Infinity });
    try {
      for await (const linia of czytnik) {
        if (!linia.includes(znacznik)) continue;
        let z;
        try { z = JSON.parse(linia); } catch (e) { zle++; continue; }
        naZdarzenie(z);
      }
    } catch (e) { /* plik zniknął w trakcie (sprzątanie) — pomijamy */ }
  }
  return zle;
}

/** Zdarzenia z plików JSONL naraz (małe pliki, testy); uszkodzone linie są pomijane i liczone. */
function wczytaj(pliki) {
  const zd = [];
  let zle = 0;
  for (const p of pliki) {
    let tekst;
    try { tekst = fs.readFileSync(p, 'utf8'); } catch (e) { continue; }
    for (const linia of tekst.split('\n')) {
      if (!linia.trim()) continue;
      try { zd.push(JSON.parse(linia)); } catch (e) { zle++; }
    }
  }
  zd.zle = zle;
  return zd;
}

function plikiZKatalogu(katalog) {
  let nazwy = [];
  try { nazwy = fs.readdirSync(katalog); } catch (e) { return []; }
  return nazwy.filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().map((f) => path.join(katalog, f));
}

const godz = (ts) => (ts ? String(ts).replace('T', ' ').replace(/\.\d+Z$/, 'Z') : '?');
const tnij = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const dopelnij = (s, n) => { s = String(s); return s.length >= n ? s : s + ' '.repeat(n - s.length); };
const zLewej = (s, n) => { s = String(s); return s.length >= n ? s : ' '.repeat(n - s.length) + s; };

/** „(500 baza + 312 szybkość + 100 seria) × 2 runda × 2 podwójna” */
function opisRozbicia(r) {
  if (!r) return '?';
  if (r.stawka != null) return `${r.stawka >= 0 ? '+' : ''}${r.stawka} zakład`;
  if (r.konkurencja != null) return `${r.konkurencja} konkurencja`; // (018)
  if (r.falstart != null) return `${r.falstart} falstart`;
  if (r.trafienia != null || r.autor != null) { // (022) Kto to napisał?
    return [r.trafienia ? `${r.trafienia} trafienia` : '', r.autor ? `${r.autor} rozpoznany autor` : ''].filter(Boolean).join(' + ');
  }
  const skl = [['baza', 'baza'], ['szybkosc', 'szybkość'], ['miejsce', 'miejsce'], ['dokladnie', 'dokładnie'], ['seria', 'seria']]
    .filter(([k]) => r[k]).map(([k, n]) => `${r[k]} ${n}`);
  const mn = [];
  if (r.mnoznik && r.mnoznik !== 1) mn.push(`× ${r.mnoznik} runda`);
  if (r.podwojna) mn.push(`× ${r.podwojna} podwójna`);
  if (!skl.length) return mn.length ? `0 (${mn.join(' ').replace(/× /g, '×')})` : '0';
  const baza = skl.length > 1 && mn.length ? `(${skl.join(' + ')})` : skl.join(' + ');
  return [baza, ...mn].join(' ');
}

function opisOdpowiedzi(w, q) {
  if (w.odp == null) return '—';
  if (q.typPytania === 'liczba') return String(w.odp) + (w.roznica != null && w.roznica !== 0 ? ` (±${+w.roznica.toFixed(6)})` : '');
  const t = q.odpowiedzi && q.odpowiedzi[w.odp];
  return `${LITERY[w.odp] || w.odp}${t != null ? ' ' + tnij(t, 18) : ''}`;
}

function opisPoprawnej(q) {
  if (q.typPytania === 'liczba') return `${q.poprawna}${q.jednostka ? ' ' + q.jednostka : ''}`;
  const t = q.odpowiedzi && q.odpowiedzi[q.poprawna];
  return `${LITERY[q.poprawna] || q.poprawna}${t != null ? ' „' + tnij(t, 40) + '”' : ''}`;
}

/** Tabela jednego pytania (zdarzenie `wyniki`). */
function tabelaPytania(q, imiona) {
  const out = [];
  const naglowek = q.final ? 'FINAŁ (zakład)' : `runda ${q.runda}, pytanie ${q.pytanieNr}`;
  out.push(`#${q.nr} · ${naglowek} · ${q.typPytania}${q.mnoznik && q.mnoznik !== 1 ? ` · mnożnik ×${q.mnoznik}` : ''} · ` +
    `czas na odpowiedź ${q.czasOdpowiedzi} ms · koniec: ${q.powod === 'wszyscy' ? 'wszyscy odpowiedzieli' : 'czas'} po ${q.trwala} ms`);
  out.push(`   „${tnij(q.tresc, 90)}” → ${opisPoprawnej(q)}`);
  const pulapki = (q.pulapki || []).filter((r) => r.rodzaj !== 'tarcza');
  const tarcze = (q.pulapki || []).filter((r) => r.rodzaj === 'tarcza');
  if (pulapki.length || tarcze.length) {
    const im = (id) => imiona.get(id) || id;
    out.push('   pułapki: ' + [
      ...pulapki.map((r) => `${im(r.od)} → ${im(r.cel)}: ${r.rodzaj}${r.zablokowane ? ' (zablokowana)' : ''}`),
      ...tarcze.map((r) => `${im(r.od)}: tarcza`),
    ].join('; '));
  }
  const kol = ['gracz', 'odpowiedź', 'ok', 'czas', 'odebrano', 'start', 'serwer', 'telefon', 'punkty = rozbicie'];
  const wiersze = (q.wyniki || []).map((w) => {
    const uwagi = [];
    if (w.odp != null) {
      if (w.slimak) uwagi.push(w.slimakPodbil ? 'ślimak podbił czas' : 'ślimak');
      if (w.czasKlienta != null && !w.klientPrzyjety) uwagi.push('czas telefonu odrzucony');
      if (!w.pokazano) uwagi.push('bez pokazano');
      if (w.podwojna || (w.rozbicie && w.rozbicie.podwojna)) uwagi.push('podwójna');
    }
    if (q.final && w.zaklad != null) uwagi.push(`zakład ${w.zaklad}`);
    if (w.online === false) uwagi.push('offline');
    if (w.seria > 1 && !q.final) uwagi.push(`seria ${w.seria}`);
    return [
      tnij(w.imie || w.id, 12),
      opisOdpowiedzi(w, q),
      w.odp == null ? '' : (w.poprawnie ? '✓' : (w.miejsce ? `${w.miejsce}.` : '✗')),
      w.czasMs == null ? '' : w.czasMs,
      w.odebrano == null ? '' : w.odebrano,
      w.startGracza == null ? '' : '+' + w.startGracza,
      w.czasSerwera == null ? '' : w.czasSerwera,
      w.czasKlienta == null ? '' : Math.round(w.czasKlienta),
      `${w.punkty} = ${opisRozbicia(w.rozbicie)}${uwagi.length ? '   [' + uwagi.join(', ') + ']' : ''}`,
    ];
  });
  const szer = kol.map((k, i) => Math.max(k.length, ...wiersze.map((r) => String(r[i]).length)));
  const liczbowe = new Set([3, 4, 5, 6, 7]);
  const linia = (r) => '   ' + r.map((x, i) => (i === r.length - 1 ? String(x) : liczbowe.has(i) ? zLewej(x, szer[i]) : dopelnij(x, szer[i]))).join(' │ ');
  out.push(linia(kol));
  out.push('   ' + szer.map((n, i) => '─'.repeat(i === szer.length - 1 ? Math.max(n, 17) : n)).join('─┼─'));
  for (const r of wiersze) out.push(linia(r));
  return out;
}

/**
 * Przebieg gier z pokoju `kod` jako tekst. Pokój o tym samym kodzie mógł istnieć kilka razy (kody wracają) —
 * każde `pokoj_utworzony` zaczyna nowy; w pokoju każde przejście lobby → zaczynamy zaczyna nową grę.
 */
function raport(zdarzenia, kod, o = {}) {
  kod = String(kod || '').toUpperCase();
  const moje = zdarzenia.filter((z) => z.pokoj === kod);
  if (!moje.length) return `Brak zdarzeń pokoju ${kod}.`;
  const out = [];
  let imiona = new Map();
  let nrGry = 0;
  let bledy = 0;
  for (const z of moje) {
    switch (z.typ) {
      case 'pokoj_utworzony':
        imiona = new Map();
        nrGry = 0;
        out.push('', `━━ Pokój ${kod} · utworzony ${godz(z.ts)} · zestaw „${z.zestaw || '?'}”${z.ip ? ' · ip ' + z.ip : ''}${z.szybko ? ' · SZYBKO' : ''}`);
        break;
      case 'gracz_dolaczyl':
        imiona.set(z.id, z.imie);
        out.push(`   + ${z.imie} (${z.id}) dołącza ${godz(z.ts)}${z.ip ? ', ip ' + z.ip : ''}${z.faza && z.faza !== 'lobby' ? `, w fazie ${z.faza}` : ''}`);
        break;
      case 'gracz_wrocil':
        imiona.set(z.id, z.imie);
        if (o.wszystko) out.push(`   ↺ ${z.imie} (${z.id}) wraca ${godz(z.ts)}`);
        break;
      case 'profil': { // (017) zmiana nicku/awatara w lobby — dalej w raporcie nowe imię
        imiona.set(z.id, z.imie);
        const p = z.przed || {};
        out.push(`   ✏️ ${p.imie || z.id} ${p.awatar || ''} → ${z.imie} ${z.awatar || ''} (${z.id}) ${godz(z.ts)}`);
        break;
      }
      case 'gracz_rozlaczony':
        if (o.wszystko || z.faza !== 'lobby') out.push(`   − ${imiona.get(z.id) || z.id} rozłączony ${godz(z.ts)} (faza ${z.faza}${z.online ? ', ma inne połączenie' : ''})`);
        break;
      case 'faza':
        if (z.z === 'lobby' && z.do === 'zaczynamy') out.push('', `══ Gra ${++nrGry} · start ${godz(z.ts)} ══`);
        else if (o.wszystko) out.push(`   faza ${z.z} → ${z.do} (trwała ${z.trwala} ms)`);
        break;
      case 'kategoria':
        out.push('', `── Runda ${z.runda}: kategoria „${z.wybrana}”${z.obowiazkowa ? ' (obowiązkowa)' : z.auto ? ' (losowo)' : z.wybierajacy ? ` (wybrał(a) ${imiona.get(z.wybierajacy) || z.wybierajacy})` : ''}`);
        break;
      case 'zaklad':
        if (o.wszystko) out.push(`   zakład ${imiona.get(z.id) || z.id}: ${z.przyjeta}`);
        break;
      case 'wyniki':
        out.push('');
        out.push(...tabelaPytania(z, imiona));
        break;
      case 'konkurencja_wyniki': { // (018)
        const tr = z.tresc ? (z.tresc.polecenie || z.tresc.pytanie || z.tresc.zdanie || '') : '';
        out.push('', `── Konkurencja ${z.konkurencja} po rundzie ${z.runda}: ${z.rodzaj}${tr ? ` „${tr}”` : ''}`);
        if (z.rodzaj === 'wiekszosc' && z.tresc) out.push(`   głosy: ${z.tresc.opcje.map((o, i) => `${o} ${(z.rozklad || [])[i] || 0}${(z.zwycieskie || []).includes(i) ? ' ✔' : ''}`).join(' · ')}`);
        // (022) karty Kto to napisał? (autor i typy) oraz tury Zapamiętaj
        for (const [i, k] of (z.karty || []).entries()) {
          out.push(`   karta ${i + 1}: „${tnij(k.tekst, 60)}” — ${imiona.get(k.autor) || k.autor}; typy: ${(k.typy || []).map((t) => `${imiona.get(t.id) || t.id}→${imiona.get(t.na) || t.na}${t.trafil ? ' ✔' : ''}`).join(', ') || '—'}`);
        }
        for (const [i, t] of (z.tury || []).entries()) {
          out.push(`   tura ${i + 1}: ${t.siatka.join('')} · ${t.typ === 'nie' ? 'którego nie było' : `pole ${t.pozycja + 1}`} → ${t.opcje[t.dobra]}`);
        }
        for (const w of z.wyniki || []) {
          const co = w.falstart ? 'FALSTART' : z.rodzaj === 'kto' ? `trafione ${w.trafione}, rozpoznali ${w.rozpoznali}` + (w.odp ? ` „${tnij(w.odp, 30)}”` : '')
            : z.rodzaj === 'zapamietaj' ? `trafione ${w.trafione == null ? 0 : w.trafione}/2`
              : w.odp == null ? '—' : z.rodzaj === 'uloz' ? `trafione ${w.trafione}/4` : z.rodzaj === 'wiekszosc' && z.tresc ? (z.tresc.opcje[w.odp] || w.odp) : 'tap';
          out.push(`   ${tnij(w.imie || w.id, 16).padEnd(16)} ${String(co).padEnd(18)} czas ${w.czasMs == null ? '—' : w.czasMs + ' ms'}`
            + `${w.miejsce ? ` · ${w.miejsce}. miejsce` : ''} · ${w.punkty > 0 ? '+' : ''}${w.punkty} (${opisRozbicia(w.rozbicie)}) = ${w.suma}`);
        }
        break;
      }
      case 'koniec_gry':
        out.push('', `   Ranking końcowy: ${(z.ranking || []).map((r, i) => `${i + 1}. ${r.imie} ${r.punkty}`).join(' · ')}`);
        break;
      case 'pokoj_zamkniety':
        out.push('', `━━ Pokój ${kod} zamknięty ${godz(z.ts)} (${z.powod})`);
        break;
      default:
        if (/^blad/.test(z.typ)) {
          bledy++;
          out.push(`   ⚠ ${z.typ} ${godz(z.ts)}: ${tnij(String(z.blad || '').split('\n')[0], 120)}`);
        }
    }
  }
  out.push('', 'Kolumny: czas = czas do punktów (ms od własnego startu gracza); odebrano = kiedy serwer dostał odpowiedź (ms od startu',
    'fazy odpowiedzi); start = własny start gracza (pokazano, ms od startu fazy); serwer/telefon = czas zmierzony przez serwer i telefon.');
  if (bledy) out.push(`Błędów w logu pokoju: ${bledy}.`);
  return out.join('\n').replace(/^\n/, '');
}

/** Zbiera skrót pokoi zdarzenie po zdarzeniu (bez trzymania zdarzeń w pamięci). */
function zbieraczPokoi() {
  const p = new Map();
  return {
    p,
    dodaj(z) {
      if (!z.pokoj) return;
      const x = p.get(z.pokoj) || { od: z.ts, do: z.ts, gry: 0, pytan: 0, gracze: new Set() };
      x.do = z.ts;
      if (z.typ === 'faza' && z.z === 'lobby' && z.do === 'zaczynamy') x.gry++;
      if (z.typ === 'wyniki') x.pytan++;
      if (z.typ === 'gracz_dolaczyl') x.gracze.add(z.imie);
      if (z.typ === 'profil' && z.przed && z.przed.imie !== z.imie) { x.gracze.delete(z.przed.imie); x.gracze.add(z.imie); }
      p.set(z.pokoj, x);
    },
  };
}

/** Lista pokoi w logach. */
function listaPokoi(zdarzenia) {
  const zb = zbieraczPokoi();
  for (const z of zdarzenia) zb.dodaj(z);
  return opisPokoi(zb.p);
}

function opisPokoi(p) {
  if (!p.size) return 'Brak pokoi w logach.';
  return ['Pokoje w logach (npm run logi -- <KOD>):', ...[...p].map(([k, x]) =>
    `  ${k}  ${godz(x.od)} … ${godz(x.do)}  gier ${x.gry}, pytań ${x.pytan}, gracze: ${[...x.gracze].join(', ') || '—'}`)].join('\n');
}

async function main(argv) {
  const pliki = [];
  let katalog = process.env.LOGI_DIR || path.join(KORZEN, 'logi');
  let kod = null;
  let wszystko = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--plik') pliki.push(argv[++i]);
    else if (a === '--katalog') katalog = argv[++i];
    else if (a === '--wszystko') wszystko = true;
    else if (a === '-h' || a === '--help') { console.log('Użycie: npm run logi -- [KOD] [--plik x.jsonl]… [--katalog dir] [--wszystko]'); return 0; }
    else kod = a;
  }
  const lista = pliki.length ? pliki : plikiZKatalogu(katalog);
  if (!lista.length) { console.error(`Brak plików logu w ${katalog}.`); return 1; }
  let zle;
  if (kod) {
    const zd = [];
    zle = await przegladaj(lista, kod, (z) => zd.push(z));
    console.log(raport(zd, kod, { wszystko }));
  } else {
    const zb = zbieraczPokoi();
    zle = await przegladaj(lista, null, (z) => zb.dodaj(z));
    console.log(opisPokoi(zb.p));
  }
  if (zle) console.error(`(pominięto ${zle} uszkodzonych linii)`);
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((k) => { process.exitCode = k; });

module.exports = { wczytaj, przegladaj, plikiZKatalogu, raport, listaPokoi, opisRozbicia };
