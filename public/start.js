// Bystrzak — strona startowa: kod pokoju → telefon gracza, „Stwórz grę” → /tv (011).
(function () {
  'use strict';
  const P = window.BystrzakPokoj;
  document.getElementById('sowa').replaceWith(P.maskotka('sowa macha'));
  const pole = P.poleKodu({ przycisk: 'Dołącz do gry', naKod: (kod) => { location.href = '/p/' + kod; } });
  document.getElementById('kod').append(pole);
  // Na komputerze od razu można pisać; na telefonie klawiatura zasłoniłaby pół strony.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) pole.querySelector('input').focus();
})();
