// Design (hell/dunkel) so früh wie möglich setzen
try {
  const th = JSON.parse(localStorage.getItem('theme') || '"auto"');
  if (th !== 'auto') document.documentElement.dataset.theme = th;
} catch {}

// Funktionen, die vor einem Update/Neuladen offene Änderungen speichern
window.appFlush = [];

// ---------- Speicher (bleibt auf dem Gerät erhalten) ----------
// Eintrag aus einer Liste nehmen – nur wenn er noch drin ist (sonst würde splice(-1) den letzten löschen)
const listRemove = (list, it) => { const i = list.indexOf(it); if (i >= 0) list.splice(i, 1); };

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }
};

const $ = (sel) => document.querySelector(sel);
const isStandalone =
  window.navigator.standalone === true ||
  window.matchMedia('(display-mode: standalone)').matches;

// Note schön anzeigen: 2.25 → "2,25"
const formatGrade = (n) => n.toFixed(2).replace('.', ',');

// ---------- Kleine Meldung oben ----------
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), 2500);
}

// Alle Dialoge: Buttons mit data-close schließen, Tippen auf den Hintergrund auch
document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('click', (e) => {
    const r = d.getBoundingClientRect();
    const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if ((e.target === d && outside) || e.target.closest('[data-close]')) d.close();
  });
});

// ---------- Farbe für Statusleiste / Home-Leiste (iPad) ----------
// Das iPad färbt die Ränder mit theme-color. Die muss zur Farbe passen, die die App gerade
// zeigt – nach Orbits eigenem Design (nicht nach der Systemeinstellung) und je nach Ansicht.
function updateThemeColor() {
  const css = getComputedStyle(document.documentElement);
  const v = document.body.dataset.view === 'notes' ? '--bar-bg' : '--bg';
  const c = css.getPropertyValue(v).trim();
  const m = document.getElementById('theme-color');
  if (c && m && m.content !== c) m.content = c;
}
new MutationObserver(updateThemeColor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
new MutationObserver(updateThemeColor).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateThemeColor);

// ---------- Navigation ----------
// Ansichten ohne eigenen Navigations-Knopf gehören zu einem anderen (z. B. Klasse → Sonstiges)
const NAV_PARENT = { orbit: 'more', braces: 'more', python: 'more', video: 'more' };
function showView(name) {
  if (!document.getElementById('view-' + name)) name = 'home';   // z. B. der entfernte Zähler
  const nav = NAV_PARENT[name] || name;
  document.querySelectorAll('.nav-item').forEach((b) =>
    b.classList.toggle('active', b.dataset.view === nav)
  );
  document.querySelectorAll('.view').forEach((v) =>
    v.classList.toggle('active', v.id === 'view-' + name)
  );
  $('.content').scrollTop = 0;
  store.set('view', name);
  document.body.dataset.view = name;
  updateStats();
  window.dispatchEvent(new CustomEvent('viewchange', { detail: name }));
}

document.querySelectorAll('.nav-item').forEach((btn) =>
  btn.addEventListener('click', () => {
    // „Notizen“ öffnet die Übersicht aller Notizen – zuerst die Übersicht, dann die Ansicht dahinter,
    // damit nicht kurz die zuletzt offene Notiz zu sehen ist
    if (btn.dataset.view === 'notes' && typeof showNotesList === 'function') showNotesList();
    showView(btn.dataset.view);
  })
);
// Kacheln / Zurück-Knöpfe: data-go="ansicht"
document.addEventListener('click', (e) => {
  const g = e.target.closest && e.target.closest('[data-go]');
  if (g) showView(g.dataset.go);
});

// ---------- Start ----------
function updateClock() {
  const now = new Date();
  $('#clock').textContent = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  $('#date').textContent = now.toLocaleDateString('de-DE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });
  const h = now.getHours();
  $('#greeting').textContent =
    h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend';
}

function updateStats() {
  $('#stat-todos').textContent = todos.filter((t) => !t.done).length;
  const avg = window.gradeAverage ? window.gradeAverage() : null;
  $('#stat-grade').textContent = avg == null ? '–' : formatGrade(avg);
}

// ---------- Aufgaben ----------
let todos = store.get('todos', []);

function renderTodos() {
  const list = $('#todo-list');
  list.innerHTML = '';
  todos.forEach((todo) => {
    const li = document.createElement('li');
    if (todo.done) li.classList.add('done');

    const check = document.createElement('button');
    check.className = 'check';
    check.textContent = todo.done ? '✓' : '';
    check.setAttribute('aria-label', 'Erledigt');
    check.onclick = () => { todo.done = !todo.done; saveTodos(); };

    const text = document.createElement('span');
    text.className = 'todo-text';
    text.textContent = todo.text;
    // Hausaufgabe aus dem Stundenplan: Fach und Fälligkeit dazu
    if (todo.hw) {
      const meta = document.createElement('span');
      meta.className = 'todo-meta';
      const due = new Date(todo.hw.due + 'T00:00');
      const days = Math.round((due - new Date(new Date().toDateString())) / 864e5);
      const su = document.createElement('b');
      su.textContent = todo.hw.su;
      meta.append(su, ` · fällig ${days === 0 ? 'heute' : days === 1 ? 'morgen' : due.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })}`);
      if (days < 0 && !todo.done) meta.classList.add('late');
      text.append(meta);
    }

    const del = document.createElement('button');
    del.className = 'delete';
    del.textContent = '×';
    del.setAttribute('aria-label', 'Löschen');
    del.onclick = () => {
      if (todo.shared && orbitCanEdit(todo) && !confirm('Für die ganze Klasse löschen?')) return;
      if (todo.shared) orbitRemove('homework', todo);
      listRemove(todos, todo);
      saveTodos();
    };

    li.append(check, text, del);
    list.append(li);
  });
  $('#todo-empty').hidden = todos.length > 0;
}

function saveTodos() {
  store.set('todos', todos);
  renderTodos();
  updateStats();
}

$('#todo-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#todo-input');
  const text = input.value.trim();
  if (!text) return;
  todos.push({ text, done: false });
  input.value = '';
  saveTodos();
});

// ---------- Info ----------
function updateInfo() {
  $('#info-standalone').textContent = isStandalone ? 'Ja' : 'Nein (Browser)';
  $('#info-screen').textContent = `${window.innerWidth} × ${window.innerHeight}`;
}
window.addEventListener('resize', updateInfo);

// ---------- Hinweis: einmal neu zum Home-Bildschirm hinzufügen ----------
// Die Statusleiste ist jetzt „default“ (keine Unschärfe oben). iPadOS liest diese Einstellung aber
// nur beim Hinzufügen zum Home-Bildschirm. Läuft die App noch mit der alten, durchsichtigen
// Statusleiste, reicht der Inhalt unter die Statusleiste (Abstand oben > 0) – dann Hinweis zeigen.
function needsReinstall() {
  const ios = /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!ios || !isStandalone) return false;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;height:0;padding-top:env(safe-area-inset-top);visibility:hidden';
  document.body.append(probe);
  const inset = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  return inset > 0;
}
function showReinstall() { if (!$('#reinstall-dialog').open) $('#reinstall-dialog').showModal(); }
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-reinstall]')) showReinstall(); });
$('#reinstall-later').addEventListener('click', () => { store.set('reinstallLater', Date.now()); $('#reinstall-dialog').close(); });
$('#reinstall-backup').addEventListener('click', () => $('#backup-save').click());
setTimeout(() => {
  if (!needsReinstall()) return;
  $('#reinstall-card').hidden = false;
  // höchstens einmal am Tag von selbst
  if (Date.now() - store.get('reinstallLater', 0) > 24 * 3600 * 1000) showReinstall();
}, 1500);

// ---------- Install-Hinweis ----------
if (!isStandalone && !store.get('bannerClosed', false)) {
  $('#install-banner').hidden = false;
}
$('#banner-close').addEventListener('click', () => {
  $('#install-banner').hidden = true;
  store.set('bannerClosed', true);
});

// ---------- Service Worker (Offline) & Updates ----------
// Die Daten (IndexedDB/localStorage) liegen getrennt vom App-Speicher des Service Workers –
// ein Update tauscht nur die Programmdateien aus. Vorher wird trotzdem alles fertig gespeichert.
async function flushAll() {
  for (const f of window.appFlush) {
    try { await f(); } catch {}
  }
}
async function applyUpdate() {
  await flushAll();
  location.reload();
}
function showUpdateBanner() {
  $('#install-banner').hidden = true;
  $('#update-banner').hidden = false;
}
$('#update-now').addEventListener('click', applyUpdate);

// ---------- Versionsnummer ----------
// Es gibt genau EINE Versionsnummer: APP_VERSION in sw.js (Hauptversion.Funktionen.Korrekturen).
// Angezeigt wird die Version, die gerade wirklich läuft – also die des aktiven Service Workers,
// aus dessen Speicher alle App-Dateien kommen.
function askSwVersion(sw) {
  return new Promise((resolve) => {
    if (!sw) return resolve(null);
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 2000);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data && e.data.version); };
    sw.postMessage({ type: 'version' }, [ch.port2]);
  });
}
// „11.2.1-beta“ → „11.2.1 Beta“ (Vorabversion nach Semantic Versioning)
const CHANNELS = { alpha: 'Alpha', beta: 'Beta', rc: 'Release Candidate' };
function niceVersion(v) {
  if (!v) return v;
  const [num, pre] = v.split('-');
  if (!pre) return num;
  const [ch, n] = pre.split('.');
  return `${num} ${CHANNELS[ch] || ch}${n ? ' ' + n : ''}`;
}
function showChannel(v) {
  const pre = v && v.split('-')[1], ch = pre && pre.split('.')[0];
  $('#channel-badge').hidden = !ch;
  $('#channel-badge').textContent = ch ? (CHANNELS[ch] || ch) : '';
  $('#channel-hint').hidden = !ch;
  $('#channel-hint').textContent = ch === 'beta' ? 'Beta: Alle Funktionen sind nutzbar, es kommen aber noch neue dazu und es können Fehler auftauchen. Deine Daten bleiben bei Updates erhalten – mach trotzdem ab und zu eine Sicherung.'
    : ch === 'alpha' ? 'Alpha: Zum Ausprobieren – Funktionen können sich noch stark ändern.' : '';
}
const swVersionOf = (text) => ((/APP_VERSION\s*=\s*'([^']+)'/.exec(text) || [])[1] || null);
async function showVersion() {
  let v = null;
  if ('serviceWorker' in navigator) v = await askSwVersion(navigator.serviceWorker.controller);
  if (!v) {
    // ohne aktiven Service Worker (erster Start, Browser): Version aus der Datei lesen
    try { v = swVersionOf(await (await fetch('sw.js', { cache: 'no-store' })).text()); } catch {}
  }
  $('#info-version').textContent = v ? niceVersion(v) : 'unbekannt';
  window.appVersion = v;
  showChannel(v);
  return v;
}
// Neueste Version auf dem Server (nur zur Anzeige, ändert nichts)
async function checkLatest() {
  if (!navigator.onLine) return null;
  try {
    const latest = swVersionOf(await (await fetch('sw.js?check=' + Date.now(), { cache: 'no-store' })).text());
    const cur = window.appVersion;
    $('#info-latest-row').hidden = !latest || latest === cur;
    if (latest) $('#info-latest').textContent = niceVersion(latest) + (cur && latest !== cur ? ' – Update verfügbar' : '');
    return latest;
  } catch { return null; }
}
window.addEventListener('viewchange', (e) => { if (e.detail === 'info') showVersion().then(checkLatest); });

let swReg = null;
if ('serviceWorker' in navigator) {
  let controlled = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    // erste Installation: nur die Version anzeigen; jeder weitere Wechsel ist ein Update
    if (!controlled) { controlled = true; return showVersion(); }
    // neue Version ist installiert, die Seite läuft noch mit der alten
    const v = await askSwVersion(navigator.serviceWorker.controller);
    $('#update-banner-text').textContent = v ? `Version ${niceVersion(v)} ist bereit` : 'Neue Version verfügbar';
    showUpdateBanner();
  });
  navigator.serviceWorker.register('sw.js')
    .then((reg) => { swReg = reg; $('#info-sw').textContent = 'Aktiv'; showVersion(); })
    .catch(() => { $('#info-sw').textContent = 'Nicht verfügbar'; });
} else {
  $('#info-sw').textContent = 'Nicht unterstützt';
}

$('#update-check').addEventListener('click', async () => {
  const btn = $('#update-check');
  if (!navigator.onLine) return toast('Keine Internetverbindung');
  btn.disabled = true;
  btn.textContent = 'Suche…';
  try {
    await flushAll();
    const reg = swReg || (await navigator.serviceWorker?.getRegistration());
    if (!reg) { location.reload(); return; }
    await reg.update();
    const sw = reg.installing || reg.waiting;
    if (sw) {
      btn.textContent = 'Update wird geladen…';
      await new Promise((resolve) => {
        if (sw.state === 'activated') return resolve();
        sw.addEventListener('statechange', () => (sw.state === 'activated' || sw.state === 'redundant') && resolve());
        setTimeout(resolve, 15000);
      });
      toast('Update installiert');
      setTimeout(applyUpdate, 400);
      return;
    }
    toast(`Du hast bereits die neueste Version (${niceVersion(await showVersion()) || '?'})`);
  } catch {
    toast('Update-Suche fehlgeschlagen');
  }
  btn.disabled = false;
  btn.textContent = 'Nach Update suchen';
});

// ---------- Datensicherung (Datei) ----------
function bytesToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBytes(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

$('#backup-save').addEventListener('click', async () => {
  await flushAll();
  const local = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k === 'untisPass') continue;     // Untis-Passwort nie in die Sicherungsdatei
    local[k] = localStorage.getItem(k);
  }
  let notes = [];
  try { notes = await noteDb.all(); } catch {}
  // Seitenbilder (PDF-Seiten) liegen getrennt – für die Sicherung wieder dazupacken
  for (const n of notes) await noteDb.hydrate(n).catch(() => {});
  const json = JSON.stringify({ app: 'Orbit', backup: 1, date: new Date().toISOString(), local, notes },
    (k, v) => (v instanceof Uint8Array ? { __u8: bytesToB64(v) } : v));
  const d = new Date();
  const name = `Orbit-Sicherung-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  shareFiles([new File([json], name, { type: 'application/json' })], 'Orbit-Sicherung');
});

$('#backup-load').addEventListener('click', () => $('#backup-file').click());
$('#backup-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text(), (k, v) => (v && typeof v === 'object' && typeof v.__u8 === 'string' ? b64ToBytes(v.__u8) : v));
  } catch { data = null; }
  if (!data || !['Orbit', 'Lernheft'].includes(data.app) || !data.local || !Array.isArray(data.notes)) return toast('Keine gültige Orbit-Sicherung');
  const when = data.date ? new Date(data.date).toLocaleDateString('de-DE') : '?';
  if (!confirm(`Sicherung vom ${when} laden?\n${data.notes.length} Notizen. Deine jetzigen Daten werden dabei ersetzt.`)) return;
  try {
    await flushAll();
    window.appRestoring = true;
    for (const n of await noteDb.all()) await noteDb.del(n.id);
    for (const n of data.notes) await noteDb.put(n);
    const pass = localStorage.getItem('untisPass');
    localStorage.clear();
    for (const [k, v] of Object.entries(data.local)) localStorage.setItem(k, v);
    if (pass) localStorage.setItem('untisPass', pass);
  } catch {
    window.appRestoring = false;
    return toast('Laden fehlgeschlagen');
  }
  window.appRestoring = true;   // beim Neuladen nichts Altes mehr über die Sicherung schreiben
  location.reload();
});

// ---------- Start ----------
renderTodos();
updateClock();
updateInfo();
setInterval(updateClock, 1000);
{
  const start = store.get('startView', 'last');
  showView(start === 'last' ? store.get('view', 'home') : start);
}
updateThemeColor();
