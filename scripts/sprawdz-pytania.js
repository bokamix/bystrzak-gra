#!/usr/bin/env node
// Walidator zestawu pytań: node scripts/sprawdz-pytania.js pytania/x.json [kolejne.json …]
// Kod wyjścia 1, gdy którykolwiek plik ma błędy. Ostrzeżenia nie blokują.
'use strict';

const fs = require('fs');
const path = require('path');
const { wczytajPlik } = require('../shared/pytania');
const { wszystkieKwestie, kwestieKonkurencji } = require('../shared/lektor-teksty');
const KK = require('../shared/konkurencje');

function main(argv) {
  const pliki = argv.length ? argv : [path.join(__dirname, '..', 'pytania', 'przyklad.json')];
  let zle = 0;
  for (const plik of pliki) {
    // (018) pliki z polem "rodzaj" to treści mini-konkurencji (pytania/konkurencje/*.json)
    let surowy = null;
    try { surowy = JSON.parse(fs.readFileSync(plik, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { /* błąd pokaże walidator zestawu */ }
    if (surowy && typeof surowy === 'object' && !Array.isArray(surowy) && 'rodzaj' in surowy) {
      const w = KK.wczytajPlikKonkurencji(plik);
      console.log(`\n📄 ${plik}`);
      for (const b of w.bledy) console.log(`  ❌ ${b}`);
      for (const o of w.ostrzezenia) console.log(`  ⚠️  ${o}`);
      if (w.bledy.length) { zle++; console.log(`  Wynik: ${w.bledy.length} błędów — popraw plik.`); continue; }
      console.log(`  ✅ Konkurencja „${w.rodzaj}”: ${w.tresci.length} treści, ${w.ostrzezenia.length} ostrzeżeń.`);
      console.log(`  Kwestie lektora do nagrania: ${kwestieKonkurencji({ [w.rodzaj]: w.tresci }).length}`);
      continue;
    }
    const { zestaw, bledy, ostrzezenia } = wczytajPlik(plik);
    console.log(`\n📄 ${plik}`);
    for (const b of bledy) console.log(`  ❌ ${b}`);
    for (const o of ostrzezenia) console.log(`  ⚠️  ${o}`);
    if (bledy.length) {
      zle++;
      console.log(`  Wynik: ${bledy.length} błędów, ${ostrzezenia.length} ostrzeżeń — popraw plik.`);
      continue;
    }
    const kat = {};
    const typy = {};
    for (const q of zestaw.pytania) {
      kat[q.kategoria] = (kat[q.kategoria] || 0) + 1;
      const t = q.pf ? 'prawda_falsz' : q.typ;
      typy[t] = (typy[t] || 0) + 1;
    }
    console.log(`  ✅ „${zestaw.tytul}”: ${zestaw.pytania.length} pytań, ${ostrzezenia.length} ostrzeżeń.`);
    console.log(`  Kategorie: ${Object.entries(kat).map(([k, n]) => `${k} (${n})`).join(', ')}`);
    console.log(`  Typy:${Object.entries(typy).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    console.log(`  Kwestie lektora do nagrania: ${wszystkieKwestie(zestaw).length}`);
  }
  return zle ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main };
