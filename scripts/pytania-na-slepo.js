// Wypisuje pytania zestawu BEZ poprawnej odpowiedzi i ciekawostki — dla weryfikatora, który odpowiada na ślepo.
// Użycie: node scripts/pytania-na-slepo.js pytania/baza/<slug>.json
'use strict';
const fs = require('fs');
const plik = process.argv[2];
if (!plik) { console.error('Podaj plik zestawu.'); process.exit(1); }
const z = JSON.parse(fs.readFileSync(plik, 'utf8'));
(z.pytania || []).forEach((q, i) => {
  let linia = `${i + 1}. [${q.typ}] ${q.pytanie}`;
  if (q.typ === 'wybor') linia += '\n   ' + q.odpowiedzi.map((o, j) => `${'ABCDEF'[j]}) ${o}`).join('   ');
  if (q.typ === 'prawda_falsz') linia += '\n   (prawda / fałsz)';
  if (q.typ === 'liczba') linia += `\n   (liczba${q.jednostka ? ', jednostka: ' + q.jednostka : ''})`;
  console.log(linia);
});
