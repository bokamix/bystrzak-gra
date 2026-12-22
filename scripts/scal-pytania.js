// Scala pytania/baza/*.json (bez plików zaczynających się od _) w jeden zestaw do gry.
// Użycie: node scripts/scal-pytania.js [wyjście=pytania/wielki.json] [--z-przykladem]
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const BAZA = path.join(ROOT, 'pytania', 'baza');
const args = process.argv.slice(2);
const wyj = path.resolve(ROOT, args.find(a => !a.startsWith('--')) || 'pytania/wielki.json');
const pliki = fs.readdirSync(BAZA).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort();
if (args.includes('--z-przykladem')) pliki.unshift('../przyklad.json');
// kategorie z pytania/przyklad.json → nazwy z bazy (żeby nie było „Kino i seriale” obok „Kino”)
const MAPA = { 'Geografia': 'Geografia świata', 'Historia': 'Historia świata', 'Nauka': 'Nauka i wynalazki',
  'Kino i seriale': 'Kino', 'Jedzenie': 'Jedzenie i kuchnia', 'Polska': 'Historia Polski' };
const widziane = new Set();
const pytania = [];
let duplikaty = 0;
for (const f of pliki) {
  const z = JSON.parse(fs.readFileSync(path.join(BAZA, f), 'utf8'));
  for (const q of z.pytania || []) {
    const k = String(q.pytanie).toLowerCase().replace(/\s+/g, ' ').trim();
    if (widziane.has(k)) { duplikaty++; continue; }
    widziane.add(k);
    pytania.push(MAPA[q.kategoria] ? { ...q, kategoria: MAPA[q.kategoria] } : q);
  }
}
const kategorie = [...new Set(pytania.map(q => q.kategoria))];
// (023) Bez kategorii obowiązkowej — „Święta” to zwykła kategoria w wyborze.
const wynik = { tytul: 'Wielki Bystrzak', opis: `${pytania.length} pytań, ${kategorie.length} kategorii`, pytania };
fs.writeFileSync(wyj, JSON.stringify(wynik, null, 2) + '\n');
console.log(`${path.relative(ROOT, wyj)}: ${pytania.length} pytań, ${kategorie.length} kategorii` + (duplikaty ? `, pominięte duplikaty: ${duplikaty}` : ''));
