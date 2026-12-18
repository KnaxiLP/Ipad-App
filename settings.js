// ---------- Einstellungen ----------
// Alles an einer Stelle. Wird nach notes.js geladen und greift direkt auf deren Werte zu.
const TOOLBAR_OPTIONAL = [
  ['#fav-group', 'favs', 'Stift-Favoriten'], ['[data-tool="pen"]', 'pen', 'Füller'], ['[data-tool="brush"]', 'brush', 'Pinsel'], ['[data-tool="laser"]', 'laser', 'Laserpointer'], ['[data-tool="marker"]', 'marker', 'Textmarker'],
  ['[data-tool="text"]', 'text', 'Text'], ['[data-tool="shapes"]', 'shapes', 'Formen'], ['[data-tool="lasso"]', 'lasso', 'Lasso'], ['[data-tool="select"]', 'select', 'Auswahl-Pfeil'],
  ['#image-insert', 'image', 'Bild einfügen'], ['[data-tool="snote"]', 'snote', 'Side Notes'], ['[data-tool="math"]', 'math', 'Formel'],
  ['[data-tool="coord"]', 'coord', 'Koordinatensystem'], ['[data-tool="graph"]', 'graph', 'Kurven-Werkzeug'], ['#ruler-toggle', 'ruler', 'Lineal'], ['#shape-toggle', 'shape', 'Formerkennung-Knopf'],
  ['.zoom-group', 'zoom', 'Zoom-Knöpfe'], ['#finger-toggle', 'finger', 'Finger-Knopf']
];
let hiddenTools = new Set(store.get('hiddenTools', []).filter((id) => id !== 'ball'));

function applyTools() {
  for (const [selector, id] of TOOLBAR_OPTIONAL) {
    document.querySelectorAll('#toolbar ' + selector).forEach((el) => { el.hidden = hiddenTools.has(id); });
  }
  // ausgeblendetes Werkzeug war aktiv → zurück zum Kugelschreiber
  const cur = document.querySelector(`#toolbar [data-tool="${tool}"]`);
  if (cur && cur.hidden) document.querySelector('#toolbar [data-tool="ball"]').click();
  tgUpdate();
}

function applyTheme(v) {
  if (v === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = v;
}

// Farbthemen: Name, Akzent + Verlaufsfarbe (hell), Akzent + Verlaufsfarbe (dunkel) – Farben selbst in style.css
const PALETTES = {
  orbit: ['Orbit-Blau', '#1f4e9e', '#4f8ff7', '#4a80e8', '#2a4f9c'],
  ocean: ['Ozean', '#0b6e80', '#2ec4d6', '#1592a6', '#0b5563'],
  forest: ['Wald', '#1f7a45', '#4cc38a', '#2f9656', '#1b5c35'],
  sunset: ['Sonnenuntergang', '#c2531c', '#f5a524', '#d9682f', '#8f3a14'],
  lavender: ['Lavendel', '#6b3fc9', '#b07cf5', '#8a5ce6', '#4a2a91'],
  blossom: ['Kirschblüte', '#b8336e', '#f58bb5', '#d04c86', '#7d2350'],
  night: ['Mitternacht', '#3f42b8', '#8b7cf6', '#6a6fe6', '#2e2f8a'],
  graphite: ['Graphit', '#3a3f47', '#8a94a3', '#7d8693', '#363b43']
};
function applyPalette(v) {
  document.documentElement.dataset.palette = PALETTES[v] ? v : 'orbit';
}

const SETTINGS = [
  { title: 'Allgemein', page: 'look', items: [
    { label: 'Design', key: 'theme', def: 'auto', opts: [['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']], apply: applyTheme },
    { label: 'Farbthema', hint: 'Farben der ganzen App – hell und dunkel', key: 'palette', def: 'orbit', palette: true, apply: applyPalette },
    { label: 'Beim Öffnen', key: 'startView', def: 'last', opts: [['last', 'Zuletzt'], ['home', 'Start'], ['notes', 'Notizen']] }
  ] },
  { title: 'Stift', page: 'pen', items: [
    { label: 'Druckempfindlichkeit', hint: 'Wie stark der Füller auf Druck reagiert', key: 'penPressure', def: 2, opts: [[0, 'Aus'], [1, 'Leicht'], [2, 'Normal'], [3, 'Stark']], apply: (v) => { penPressure = v; resetInkCache(); } },
    { label: 'Glättung', hint: 'Aus = genau wie geschrieben, stark = sehr ruhige Linien', key: 'penSmooth', def: 2, opts: [[0, 'Aus'], [1, 'Wenig'], [2, 'Normal'], [4, 'Stark']], apply: (v) => { penSmooth = v; resetInkCache(); } },
    { label: 'Mit dem Finger zeichnen', hint: 'Aus: nur der Stift schreibt, der Finger scrollt', get: () => fingerDraw, set: (v) => setFingerDraw(v) },
    { label: 'Handballen-Erkennung', hint: 'Stark: Hand wird länger und früher ignoriert', key: 'palm', def: 'normal', opts: [['off', 'Aus'], ['normal', 'Normal'], ['strong', 'Stark']], apply: (v) => { [PALM_MS, PALM_SIZE] = PALM_LEVELS[v]; } },
    { label: 'Formerkennung', hint: 'Am Ende des Strichs kurz halten → saubere Form', get: () => shapeRecog, set: (v) => { shapeRecog = v; store.set('shapeRecog', v); renderShapeToggle(); } },
    { label: 'Haltedauer für Formen', key: 'holdMs', def: 450, opts: [[300, 'Kurz'], [450, 'Normal'], [700, 'Lang']], apply: (v) => { HOLD_MS = v; } },
    { label: 'Radierer', get: () => eraserMode, set: (v) => { eraserMode = v; store.set('eraserMode', v); renderColors(); }, opts: [['stroke', 'Ganzer Strich'], ['part', 'Teil']] }
  ] },
  { title: 'Papier & Lineal', page: 'notes', items: [
    { label: 'Papier für neue Notizen', key: 'notePaper', def: 'lines', opts: [['blank', 'Blanko'], ['lines', 'Liniert'], ['grid', 'Kariert'], ['dots', 'Punkte']] },
    { label: 'Lineal rastet bei 45° ein', get: () => rulerSnap, set: (v) => { rulerSnap = v; store.set('rulerSnap', v); } }
  ] },
  { title: 'Text', page: 'notes', items: [
    { label: 'Rechtschreibprüfung', get: () => textSpell, set: (v) => { textSpell = v; store.set('textSpell', v); } },
    { label: 'Schnell-Ersetzen beim Tippen', hint: '-> wird →, ^2 wird ², \\pi wird π …', get: () => textReplace, set: (v) => { textReplace = v; store.set('textReplace', v); } }
  ] },
  { title: 'Side Notes', page: 'notes', items: [
    { label: 'Side Notes anzeigen', get: () => !snAllHidden, set: (v) => { snAllHidden = !v; snSaveKeys(); refreshSn(); } },
    { label: 'Spalte neben der Seite', get: () => snColumn, set: (v) => { snColumn = v; store.set('snColumn2', v); refreshSn(); } },
    { label: 'Verbindungslinien immer zeigen', hint: 'Sonst nur, wenn eine Notiz mit mehreren Stellen geöffnet ist', get: () => snLinks, set: (v) => { snLinks = v; store.set('snLinks2', v); refreshSn(); } },
    { label: 'Im Export', get: () => snPdf, set: (v) => { snPdf = v; store.set('snPdf', v); renderSnPdf(); }, opts: [['off', 'Aus'], ['marks', 'Markiert'], ['list', 'Mit Liste']] }
  ] }
];

function settingsValue(it) { return it.get ? it.get() : store.get(it.key, it.def); }
function settingsSet(it, v) {
  if (it.set) it.set(v);
  else { store.set(it.key, v); if (it.apply) it.apply(v); }
  renderSettings();
}

// ---------- Aufbau: Übersicht mit Kategorien, jede Kategorie eine eigene Seite ----------
const SET_ICON = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const SET_PAGES = [
  { id: 'account', title: 'Konto & Cloud', color: '#0a84ff', icon: SET_ICON('<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>'),
    sub: () => (typeof account !== 'undefined' && account ? account.email : 'Nicht angemeldet') },
  { id: 'look', title: 'Darstellung', color: '#af52de', icon: SET_ICON('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 000 17z" fill="currentColor"/>'),
    sub: () => `${{ auto: 'Automatisch', light: 'Hell', dark: 'Dunkel' }[store.get('theme', 'auto')]} · ${(PALETTES[store.get('palette', 'orbit')] || PALETTES.orbit)[0]} · Navigation` },
  { id: 'home', title: 'Startseite', color: '#ff9f0a', icon: SET_ICON('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="7" rx="1.5"/>'),
    sub: () => { const n = typeof wCfg !== 'undefined' ? wCfg.filter((w) => w.on).length : 0; return n === 1 ? '1 Widget' : `${n} Widgets`; } },
  { id: 'pen', title: 'Stift & Schreiben', color: '#34c759', icon: SET_ICON('<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 013 3L8 18.5z"/><path d="M13.5 7l3 3"/>'),
    sub: () => `Druck ${['aus', 'leicht', 'normal', 'stark'][store.get('penPressure', 2)] || 'normal'} · Finger ${fingerDraw ? 'zeichnet' : 'scrollt'}` },
  { id: 'toolbar', title: 'Werkzeugleiste', color: '#5e5ce6', icon: SET_ICON('<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 12h.01M11 12h.01M15 12h.01"/>'),
    sub: () => { const n = TOOLBAR_OPTIONAL.length - hiddenTools.size; return `${n} von ${TOOLBAR_OPTIONAL.length} Werkzeugen`; } },
  { id: 'notes', title: 'Papier, Text & Side Notes', color: '#ff375f', icon: SET_ICON('<path d="M6 3.5h9l3 3v14H6z"/><path d="M9 10h6M9 13.5h6M9 17h4"/>'),
    sub: () => ({ blank: 'Blanko', lines: 'Liniert', grid: 'Kariert', dots: 'Punkte' }[store.get('notePaper', 'lines')] || 'Liniert') + ' für neue Notizen' },
  { id: 'untis', title: 'Stundenplan (Untis)', color: '#30b0c7', icon: SET_ICON('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3"/>'),
    sub: () => (typeof untisReady === 'function' && untisReady() ? 'Verbunden' : 'Nicht verbunden') },
  { id: 'class', title: 'Klasse', color: '#ff6b35', icon: SET_ICON('<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.3"/><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5"/><path d="M14.5 14.6c.8-.4 1.6-.6 2.5-.6 2.2 0 3.8 1.4 4.3 4"/>'),
    sub: () => 'Hausaufgaben & Schulaufgaben teilen' },
  { id: 'import', title: 'Dateien importieren (iPad)', color: '#64d2ff', icon: SET_ICON('<path d="M12 3.5v11M8 10.5l4 4 4-4"/><path d="M5 14.5v4a2 2 0 002 2h10a2 2 0 002-2v-4"/>'),
    sub: () => (typeof inboxKey !== 'undefined' && inboxKey ? 'Teilen → „In Orbit importieren“' : 'Kurzbefehl fürs Teilen-Menü einrichten') },
  { id: 'debug', title: 'Fehlersuche (Debug-Log)', color: '#ff453a', icon: SET_ICON('<path d="M9 7.5V6a3 3 0 016 0v1.5"/><rect x="7" y="7.5" width="10" height="11" rx="5"/><path d="M12 11v7.5M3.5 12.5H7M17 12.5h3.5M4.5 7.5l2.8 2M19.5 7.5l-2.8 2M4.5 18l2.8-2M19.5 18l-2.8-2"/>'),
    sub: () => (typeof dbg !== 'undefined' && dbg.on ? `Läuft · ${dbg.lines.length.toLocaleString('de-DE')} Einträge` : 'Aus') },
  { id: '#info', title: 'Updates & Datensicherung', color: '#8e8e93', icon: SET_ICON('<path d="M12 4v11M8 11l4 4 4-4"/><path d="M5 19.5h14"/>'),
    sub: () => 'Version, Update-Log, Sicherung' }
];
let setPage = '';
function showSetPage(id) {
  setPage = id || '';
  const pg = SET_PAGES.find((x) => x.id === setPage);
  document.querySelectorAll('#view-settings .set-page').forEach((el) => { el.hidden = el.dataset.page !== setPage; });
  $('#set-back').hidden = !setPage;
  $('#set-title').textContent = pg ? pg.title : 'Einstellungen';
  $('.content').scrollTop = 0;
  if (!setPage) renderSetCats();
  if (setPage === 'import' && typeof renderInboxSettings === 'function') renderInboxSettings();
  if (setPage === 'debug' && typeof renderDebugSettings === 'function') renderDebugSettings();
}
function renderSetCats() {
  const box = $('#set-cats');
  box.innerHTML = '';
  for (const pg of SET_PAGES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'set-cat';
    b.innerHTML = `<span class="set-cat-ico" style="background:${pg.color}">${pg.icon}</span><span class="set-cat-t"><b></b><small></small></span><span class="set-cat-chev">›</span>`;
    b.querySelector('b').textContent = pg.title;
    try { b.querySelector('small').textContent = pg.sub(); } catch {}
    b.addEventListener('click', () => (pg.id === '#info' ? showView('info') : showSetPage(pg.id)));
    box.append(b);
  }
}
$('#set-back').addEventListener('click', () => showSetPage(''));
// von außen direkt eine Kategorie öffnen (z. B. „Startseite anpassen“)
window.openSettings = (id) => { showView('settings'); showSetPage(id || ''); };

function settingsRow(it) {
  const row = document.createElement('div');
  row.className = 'row set-row' + (it.opts && it.opts.length > 3 ? ' wide' : '');
  const label = document.createElement('div');
  label.className = 'set-label';
  label.innerHTML = `<span>${it.label}</span>` + (it.hint ? `<span class="muted small-text">${it.hint}</span>` : '');
  row.append(label);
  const v = settingsValue(it);
  if (it.palette) {
    // kompakt: eine Reihe Farbpunkte, der Name der gewählten Farbe steht daneben
    row.classList.add('palette-row');
    label.querySelector('span').textContent = `${it.label}: ${(PALETTES[v] || PALETTES.orbit)[0]}`;
    const dark = matchMedia('(prefers-color-scheme: dark)').matches ? document.documentElement.dataset.theme !== 'light' : document.documentElement.dataset.theme === 'dark';
    const grid = document.createElement('div');
    grid.className = 'palette-dots';
    for (const [key, [name, a, b, da, db]] of Object.entries(PALETTES)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-pick' + (key === v ? ' active' : '');
      btn.dataset.palette = key;
      btn.title = name;
      btn.setAttribute('aria-label', name);
      btn.style.background = `linear-gradient(135deg, ${dark ? da : a}, ${dark ? db : b})`;
      btn.addEventListener('click', () => settingsSet(it, key));
      grid.append(btn);
    }
    row.append(grid);
  } else if (it.opts) {
    const seg = document.createElement('div');
    seg.className = 'segmented small-seg';
    for (const [val, text] of it.opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.className = val === v ? 'active' : '';
      b.addEventListener('click', () => settingsSet(it, val));
      seg.append(b);
    }
    row.append(seg);
  } else {
    const sw = document.createElement('label');
    sw.className = 'switch';
    sw.innerHTML = `<input type="checkbox"${v ? ' checked' : ''}><span></span>`;
    sw.querySelector('input').addEventListener('change', (e) => settingsSet(it, e.target.checked));
    row.append(sw);
  }
  return row;
}

function renderSettings() {
  for (const id of ['look', 'pen', 'notes', 'toolbar']) { const b = $('#set-list-' + id); if (b) b.innerHTML = ''; }
  for (const sec of SETTINGS) {
    const box = $('#set-list-' + sec.page);
    if (!box || (sec.when && !sec.when())) continue;
    // Abschnittsüberschrift nur, wenn eine Seite mehrere Abschnitte hat
    if (SETTINGS.filter((x) => x.page === sec.page && (!x.when || x.when())).length > 1) {
      const h = document.createElement('h3');
      h.className = 'set-title';
      h.textContent = sec.title;
      box.append(h);
    }
    const group = document.createElement('div');
    group.className = 'list-group';
    for (const it of sec.items) group.append(settingsRow(it));
    box.append(group);
  }
  // Werkzeugleiste: Anordnung, Sichtbarkeit, Darstellung (leiste.js)
  const box = $('#set-list-toolbar');
  if (typeof renderToolbarSettings === 'function') renderToolbarSettings(box);
  if (!setPage) renderSetCats();
}

$('#note-settings').addEventListener('click', () => { $('#more-dialog').close(); openSettings('pen'); });
// Einstellungen öffnen immer mit der Übersicht – außer es wurde gezielt eine Kategorie angefordert
let setPageWanted = null;
const _openSettings = window.openSettings;
window.openSettings = (id) => { setPageWanted = id || ''; _openSettings(id); setPageWanted = null; };
window.addEventListener('viewchange', (e) => {
  if (e.detail !== 'settings') return;
  renderSettings();
  if (setPageWanted === null) showSetPage('');
});
applyTools();
renderSettings();
