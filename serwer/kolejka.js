// Bystrzak — jedna kolejka syntezy lektora na cały serwer (011): najwyżej `naraz` syntez naraz, reszta pokoi czeka.
// (014) WILGA ma jeden proces na serwer i robi kwestie po kolei; `naraz` ogranicza, ile czeka u niej w kolejce.
// Limit czasu liczy się od wstawienia do kolejki (TV i tak czeka najwyżej tyle), więc zadanie, które nie doczekało się
// miejsca, w ogóle nie rusza i daje null → kwestię przeczyta głos przeglądarki.
'use strict';

const ZAPAS_MS = 250; // zadanie ma własny limit; miejsce zwalniamy chwilę później także wtedy, gdy nigdy nie odpowie

class Kolejka {
  constructor(naraz = 1) {
    this.naraz = Math.max(1, naraz);
    this.aktywne = 0;
    this.czeka = [];
  }

  /**
   * @param {function} zadanie  (pozostaloMs) => Promise<wynik>
   * @param {object} o { limitMs, sygnal: AbortSignal — wyrzuca czekające zadanie }
   * @returns {Promise} wynik zadania albo null (błąd, limit, przerwanie). Spóźniony wynik też przychodzi.
   */
  dodaj(zadanie, { limitMs, sygnal } = {}) {
    return new Promise((ok) => {
      if (sygnal && sygnal.aborted) return ok(null);
      const w = { zadanie, ok, doKiedy: Date.now() + limitMs };
      w.wyrzuc = () => {
        const i = this.czeka.indexOf(w);
        if (i < 0) return;
        this.czeka.splice(i, 1);
        w.posprzataj();
        ok(null);
      };
      w.zegar = setTimeout(w.wyrzuc, limitMs);
      w.posprzataj = () => { clearTimeout(w.zegar); if (sygnal) sygnal.removeEventListener('abort', w.wyrzuc); };
      if (sygnal) sygnal.addEventListener('abort', w.wyrzuc);
      this.czeka.push(w);
      this._ruszaj();
    });
  }

  _ruszaj() {
    while (this.aktywne < this.naraz && this.czeka.length) {
      const w = this.czeka.shift();
      w.posprzataj();
      const pozostalo = w.doKiedy - Date.now();
      if (pozostalo <= 0) { w.ok(null); continue; }
      this.aktywne++;
      let zajete = true;
      const zwolnij = () => {
        if (!zajete) return;
        zajete = false;
        clearTimeout(limit);
        this.aktywne--;
        this._ruszaj();
      };
      const limit = setTimeout(zwolnij, pozostalo + ZAPAS_MS);
      Promise.resolve().then(() => w.zadanie(pozostalo)).catch(() => null).then((r) => { zwolnij(); w.ok(r || null); });
    }
  }
}

module.exports = { Kolejka };
