// ---------- Entwickler-Tools ----------
// Entwickler-Tools: unter Info 7× auf „Version“ tippen (aus: Einstellungen → Allgemein → Entwickler).
// Dann gibt es unter „Sonstiges“ das Lernvideo-Studio (studio.js).
// Aufgenommen wird nur die eigene Stimme (und auf Wunsch Kamera), und nur, solange „Aufnahme“ läuft.

let devTools = store.get('devTools', false);
function setDevTools(v) {
  devTools = !!v;
  store.set('devTools', devTools);
  applyDevTools();
  if (typeof renderSettings === 'function') renderSettings();
}
function applyDevTools() {
  const tile = $('#more-explain');
  if (tile) tile.hidden = !devTools;
  if (!devTools && document.body.dataset.view === 'explain') showView('more');
}
// 7× auf die Version tippen
(() => {
  const row = $('#info-version') && $('#info-version').closest('.row');
  if (!row) return;
  let n = 0, t = 0;
  row.style.cursor = 'default';
  row.addEventListener('click', () => {
    const now = Date.now();
    n = now - t < 1500 ? n + 1 : 1;
    t = now;
    if (n >= 4 && n < 7 && !devTools) toast(`Noch ${7 - n}× tippen für die Entwickler-Tools`);
    if (n === 7) {
      n = 0;
      if (devTools) return toast('Entwickler-Tools sind schon an');
      setDevTools(true);
      toast('🛠 Entwickler-Tools sind an – zu finden unter „Sonstiges“');
    }
  });
})();
if (typeof SETTINGS !== 'undefined') {
  SETTINGS.push({ title: 'Entwickler', page: 'look', when: () => devTools, items: [
    { label: 'Entwickler-Tools', hint: 'Zusätzliche Werkzeuge unter „Sonstiges“ (z. B. Lernvideo-Studio). Einschalten: Info → 7× auf „Version“ tippen', get: () => devTools, set: setDevTools }
  ] });
}

