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
    { label: 'Entwickler-Tools', hint: 'Zusätzliche Werkzeuge unter „Sonstiges“ (z. B. Lernvideo-Studio). Einschalten: Info → 7× auf „Version“ tippen', get: () => devTools, set: setDevTools },
    { label: 'Eingabe-Anzeige', hint: 'Zeigt in Notizen klein an, was die App gerade für Stift, Finger, Handballen und Zoom hält – für Fehlerberichte (Screenshot schicken)', get: () => store.get('inputDiag', false), set: (v) => { store.set('inputDiag', !!v); inputDiag(!!v); } }
  ] });
}

// ---------- Eingabe-Anzeige (Fehlersuche Scrollen/Zoomen) ----------
let diagEl = null, diagTimer = 0;
const diagLog = [];
function diagNote(e) {
  diagLog.unshift(`${e.type.replace('pointer', 'p')} ${e.pointerType || (e.touches ? 'touch×' + e.touches.length : '')}${e.pointerId != null ? '#' + e.pointerId : ''}${e.defaultPrevented ? ' ⛔' : ''}`);
  diagLog.length = Math.min(diagLog.length, 8);
}
function inputDiag(on) {
  clearInterval(diagTimer);
  ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'gesturestart', 'gestureend'].forEach((t) => document.removeEventListener(t, diagNote, true));
  if (diagEl) { diagEl.remove(); diagEl = null; }
  if (!on) return;
  ['pointerdown', 'pointerup', 'pointercancel', 'gesturestart', 'gestureend'].forEach((t) => document.addEventListener(t, diagNote, true));
  // touchstart/-end erst nach den App-Handlern ansehen (dann sieht man ⛔ = Scrollen gesperrt)
  ['touchstart', 'touchend', 'touchcancel'].forEach((t) => document.addEventListener(t, (e) => setTimeout(() => diagNote(e), 0), { passive: true }));
  diagEl = document.createElement('div');
  diagEl.className = 'diag-box';
  document.body.append(diagEl);
  diagTimer = setInterval(() => {
    if (!diagEl) return;
    diagEl.hidden = document.body.dataset.view !== 'notes';
    if (diagEl.hidden) return;
    const now = performance.now(), ago = (t) => (t ? Math.round(now - t) + ' ms' : '–');
    diagEl.textContent = [
      `iPad-Modus ${IS_IOS ? 'ja' : 'nein'} · Finger zeichnet ${fingerDraw ? 'an' : 'aus'} · Ballen ${store.get('palm', 'normal')} (ab ${PALM_SIZE} px, letzter Finger ${lastTouchSize ? lastTouchSize.join('×') + (lastTouchPalm ? ' = Ballen' : ' = Finger') : '–'})`,
      `Finger gemerkt ${touches.size} · Stift nah ${penNear() ? 'JA' : 'nein'} (Stift ${ago(lastPenTime)}, schwebt ${ago(lastPenHover)})`,
      `Strich ${active ? active.pointerType + ' ' + ago(active.t0) : '–'} · Textfeld ziehen ${textAction ? (textAction.touch ? 'Finger ' : 'Stift ') + ago(textAction.t0) : '–'}`,
      `Zoom ${Math.round(zoom * 100)} %${zoomPrev ? ' (Vorschau)' : ''}${gestureStart != null ? ' · Geste' : ''} · Scroll ${Math.round(pagesBox.scrollTop)}/${pagesBox.scrollHeight - pagesBox.clientHeight}`,
      ...diagLog
    ].join('\n');
  }, 200);
}
if (store.get('inputDiag', false)) inputDiag(true);

