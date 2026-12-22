'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { sprawdz, sprawdzTekst, normalizujZestaw } = require('../shared/pytania');
const LT = require('../shared/lektor-teksty');
const K = require('../shared/konfig');
const { PRZYKLAD, przyklad } = require('./pomoc');

const SKRYPT = path.join(__dirname, '..', 'scripts', 'sprawdz-pytania.js');
const ok = (q) => Object.assign({ kategoria: 'A', typ: 'wybor', pytanie: 'Ile?', odpowiedzi: ['a', 'b', 'c'], poprawna: 1 }, q);

test('przyklad.json: 0 błędów, 0 ostrzeżeń, ≥48 pytań, 8 kategorii, mieszanka typów', () => {
  const w = sprawdzTekst(require('fs').readFileSync(PRZYKLAD, 'utf8'));
  assert.deepEqual(w.bledy, []);
  assert.deepEqual(w.ostrzezenia, []);
  const p = w.zestaw.pytania;
  assert.ok(p.length >= 48);
  const kat = {};
  for (const q of p) kat[q.kategoria] = (kat[q.kategoria] || 0) + 1;
  assert.equal(Object.keys(kat).length, 8);
  assert.ok(Object.values(kat).every((n) => n >= 6), 'min. 6 pytań na kategorię');
  assert.ok(p.some((q) => q.pf) && p.some((q) => q.typ === 'liczba'));
  const pf = p.filter((q) => q.pf);
  const falsz = pf.filter((q) => q.poprawna === 1).length;
  assert.ok(falsz >= 3 && pf.length - falsz >= 3, 'prawda/fałsz: mieszanka prawdziwych i fałszywych');
  assert.ok(p.some((q) => q.typ === 'wybor' && !q.pf && q.trudnosc === 3), 'jest kandydat na finał');
  assert.deepEqual(new Set(p.map((q) => q.trudnosc)), new Set([1, 2, 3]));
  assert.ok(p.every((q) => !q.ciekawostka || q.ciekawostka.length <= 200));
});

test('walidator: zły JSON', () => {
  const w = sprawdzTekst('{ "tytul": "x", ');
  assert.equal(w.zestaw, null);
  assert.match(w.bledy[0], /Zły JSON/);
});

test('walidator: brak pól, zły typ, poprawna poza zakresem — z numerem pytania', () => {
  const w = sprawdz({
    tytul: 'T',
    pytania: [
      ok(),
      { typ: 'wybor', odpowiedzi: ['a', 'b'], poprawna: 0 },                 // 2: brak kategorii i treści
      ok({ typ: 'quiz' }),                                                    // 3: zły typ
      ok({ poprawna: 3 }),                                                    // 4: poza zakresem
      ok({ typ: 'prawda_falsz', poprawna: 'tak' }),                           // 5: nie boolean
      ok({ typ: 'liczba', poprawna: 'sto' }),                                 // 6: nie liczba
      ok({ odpowiedzi: ['a'] , poprawna: 0 }),                                // 7: za mało odpowiedzi
      ok({ trudnosc: 5 }),                                                    // 8: zła trudność
      ok({ odpowiedzi: 'abc' }),                                              // 9: brak tablicy
    ],
  });
  assert.equal(w.zestaw, null);
  const b = w.bledy.join('\n');
  assert.match(b, /Pytanie 2: brak pola "kategoria"/);
  assert.match(b, /Pytanie 2: brak pola "pytanie"/);
  assert.match(b, /Pytanie 3: zły "typ"/);
  assert.match(b, /Pytanie 4: "poprawna" = 3 poza zakresem/);
  assert.match(b, /Pytanie 5: "poprawna" musi być true albo false/);
  assert.match(b, /Pytanie 6: "poprawna" musi być liczbą/);
  assert.match(b, /Pytanie 7: "odpowiedzi" musi mieć 2–6/);
  assert.match(b, /Pytanie 8: "trudnosc"/);
  assert.match(b, /Pytanie 9: brak tablicy "odpowiedzi"/);
  assert.ok(!/Pytanie 1:/.test(b));
  assert.ok(sprawdz({ pytania: [] }).bledy.some((x) => /tytul/.test(x)));
  assert.ok(sprawdz([]).bledy.length);
  assert.ok(sprawdz({ tytul: 'x' }).bledy.some((x) => /pytania/.test(x)));
});

test('walidator: duplikaty, mało pytań i kategorii → ostrzeżenia (nie błędy)', () => {
  const w = sprawdz({ tytul: 'T', pytania: [ok({ pytanie: 'Jaki kolor ma niebo?' }), ok({ pytanie: 'jaki kolor ma  niebo' })] });
  assert.deepEqual(w.bledy, []);
  assert.ok(w.zestaw);
  const o = w.ostrzezenia.join('\n');
  assert.match(o, /Pytanie 2: duplikat pytania 1/);
  assert.match(o, /Za mało pytań/);
  assert.match(o, /Za mało kategorii/);
});

test('normalizacja: prawda_falsz → wybor ["Prawda","Fałsz"], trudność domyślna 2, idempotentna', () => {
  const w = sprawdz({ tytul: 'T', pytania: [ok({ typ: 'prawda_falsz', poprawna: false, odpowiedzi: undefined })] });
  const q = w.zestaw.pytania[0];
  assert.equal(q.typ, 'wybor');
  assert.equal(q.pf, true);
  assert.deepEqual(q.odpowiedzi, ['Prawda', 'Fałsz']);
  assert.equal(q.poprawna, 1);
  assert.equal(q.trudnosc, 2);
  assert.deepEqual(normalizujZestaw(w.zestaw), w.zestaw);
});

test('skrypt walidatora: kod 0 dla przykładu, 1 dla błędów', () => {
  const out = execFileSync(process.execPath, [SKRYPT, PRZYKLAD], { encoding: 'utf8' });
  assert.match(out, /0 ostrzeżeń/);
  const fs = require('fs');
  const os = require('os');
  const zly = path.join(os.tmpdir(), `bystrzak-zly-${process.pid}.json`);
  fs.writeFileSync(zly, '{"tytul":"x","pytania":[{"kategoria":"A","typ":"wybor","pytanie":"?","odpowiedzi":["a","b"],"poprawna":5}]}');
  try {
    const r = spawnSync(process.execPath, [SKRYPT, zly], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /Pytanie 1: "poprawna" = 5 poza zakresem/);
  } finally {
    fs.unlinkSync(zly);
  }
});

test('lektor-teksty: kwestie z pytań, stałe ≤120 znaków, 2–4 warianty, bez duplikatów', () => {
  const z = przyklad();
  const wszystkie = LT.wszystkieKwestie(z);
  assert.equal(new Set(wszystkie).size, wszystkie.length);
  for (const k of Object.keys(LT.STALE)) {
    assert.ok(LT.STALE[k].length >= 2 && LT.STALE[k].length <= 4, k);
    for (const t of LT.STALE[k]) assert.ok(wszystkie.includes(t));
  }
  const grunwald = z.pytania.find((q) => /Grunwald/.test(q.pytanie));
  assert.equal(LT.kwestiaOdkrycia(grunwald), 'Poprawna odpowiedź: rok 1410.');
  assert.equal(LT.tekstPoprawnej(grunwald), '1410');
  const maraton = z.pytania.find((q) => /maratonu/.test(q.pytanie));
  assert.equal(LT.kwestiaOdkrycia(maraton), 'Poprawna odpowiedź: 42,195 km.');
  assert.equal(LT.tekstPoprawnej(maraton), '42,195 km');
  assert.equal(LT.kwestiaOdkrycia(z.pytania.find((q) => q.pf && q.poprawna === 0)), 'To prawda!');
  assert.equal(LT.kwestiaOdkrycia(z.pytania.find((q) => q.pf && q.poprawna === 1)), 'To fałsz!');
  assert.equal(LT.kwestiaOdkrycia({ typ: 'prawda_falsz', poprawna: false }), 'To fałsz!');
  assert.equal(LT.kwestiaOdkrycia({ typ: 'prawda_falsz', poprawna: true }), 'To prawda!');
  assert.equal(LT.kwestiaOdkrycia({ typ: 'liczba', poprawna: 2.5 }), 'Poprawna odpowiedź: 2,5.');
  for (const q of z.pytania) {
    assert.ok(wszystkie.includes(LT.kwestiaPytania(q)));
    assert.ok(wszystkie.includes(LT.kwestiaOdkrycia(q)));
    assert.ok(wszystkie.includes(LT.kwestiaKategorii(q.kategoria)));
    if (q.ciekawostka) assert.ok(wszystkie.includes(q.ciekawostka));
  }
});

test('konfig: AWATARY (~40 emoji, z myszką), KOLORY graczy, kolory i kształty odpowiedzi (6)', () => {
  assert.ok(K.AWATARY.length >= 36 && K.AWATARY.length <= 48);
  assert.ok(K.AWATARY.includes('🐭'));
  // (017) dawne 16 awatarów nadal ważne (zapamiętane w telefonach)
  for (const a of ['🦊', '🐼', '🐸', '🦉', '🐙', '🦄', '🐯', '🐧', '🐵', '🦁', '🐨', '🐢', '🦖', '🐝', '🐳', '🦩']) assert.ok(K.AWATARY.includes(a), a);
  assert.equal(new Set(K.AWATARY).size, K.AWATARY.length);
  assert.ok(K.KOLORY.length >= 8 && K.KOLORY.every((k) => /^#[0-9a-f]{6}$/i.test(k)));
  assert.equal(K.KSZTALTY.length, 6);
  assert.equal(K.KOLORY_ODPOWIEDZI.length, 6);
});

test('UMD: shared/konfig.js i lektor-teksty.js działają jako <script> (window.Bystrzak*)', () => {
  const vm = require('vm');
  const fs = require('fs');
  for (const [plik, nazwa] of [['konfig.js', 'BystrzakKonfig'], ['lektor-teksty.js', 'BystrzakLektorTeksty'], ['pytania.js', 'BystrzakPytania']]) {
    const okno = {};
    okno.self = okno;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'shared', plik), 'utf8'), okno);
    assert.ok(okno[nazwa], `${plik} → window.${nazwa}`);
  }
});
