// Design (hell/dunkel) so früh wie möglich setzen
try {
  const th = JSON.parse(localStorage.getItem('theme') || '"auto"');
  if (th !== 'auto') document.documentElement.dataset.theme = th;
  document.documentElement.dataset.palette = JSON.parse(localStorage.getItem('palette') || '"orbit"');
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
new MutationObserver(updateThemeColor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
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
  if ($('#clock')) $('#clock').textContent = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  $('#date').textContent = now.toLocaleDateString('de-DE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });
  const h = now.getHours();
  $('#greeting').textContent =
    h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend';
}

function updateStats() {
  // Zahlen der Startseite zeigen jetzt die Widgets (widgets.js) – hier nur noch, falls vorhanden
  if ($('#stat-todos')) $('#stat-todos').textContent = todos.filter((t) => !t.done && !t.hw).length;
  const avg = window.gradeAverage ? window.gradeAverage() : null;
  if ($('#stat-grade')) $('#stat-grade').textContent = avg == null ? '–' : formatGrade(avg);
}

// ---------- Aufgaben ----------
let todos = store.get('todos', []);

// Aufgaben = nur Privates. Hausaufgaben (mit Fach, „hw“) liegen zwar in derselben Liste `todos`,
// erscheinen aber ausschließlich unter „Hausaufgaben“, im Stundenplan und in der Seitenleiste.
const privateTodos = () => todos.filter((t) => !t.hw);

// ---- mehrere Listen (wie „Erinnerungen“): jede private Aufgabe gehört zu einer Liste ----
const TODO_INBOX = 'inbox';
const LIST_COLORS = ['#0a84ff', '#34c759', '#ff9f0a', '#ff375f', '#af52de', '#30b0c7', '#ffcc00', '#8e8e93'];
let todoLists = store.get('todoLists', null) || [{ id: TODO_INBOX, name: 'Aufgaben', color: LIST_COLORS[0] }];
if (!todoLists.some((l) => l.id === TODO_INBOX)) todoLists.unshift({ id: TODO_INBOX, name: 'Aufgaben', color: LIST_COLORS[0] });
let todoListSel = store.get('todoList', TODO_INBOX);       // gewählte Liste oder 'all'
const todoListOf = (t) => (t.list && todoLists.some((l) => l.id === t.list) ? t.list : TODO_INBOX);
const saveTodoLists = () => store.set('todoLists', todoLists);
const listById = (id) => todoLists.find((l) => l.id === id) || todoLists[0];

function renderTodoLists() {
  const bar = $('#todo-lists');
  if (!bar) return;
  if (todoListSel !== 'all' && !todoLists.some((l) => l.id === todoListSel)) todoListSel = TODO_INBOX;
  bar.innerHTML = '';
  const open = (id) => privateTodos().filter((t) => !t.done && (id === 'all' || todoListOf(t) === id)).length;
  const chip = (id, name, color) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip todo-chip' + (todoListSel === id ? ' active' : '');
    if (color) b.style.setProperty('--lc', color);
    const n = open(id);
    b.innerHTML = (color ? '<i class="tl-dot"></i>' : '') + '<span></span>' + (n ? ` <small>${n}</small>` : '') + (todoListSel === id && id !== 'all' ? ' <em class="tl-edit" aria-hidden="true">⋯</em>' : '');
    b.querySelector('span').textContent = name;
    if (todoListSel === id && id !== 'all') { b.title = 'Liste bearbeiten'; b.setAttribute('aria-label', `${name}, Liste bearbeiten`); }
    b.addEventListener('click', () => {
      if (todoListSel === id && id !== 'all') return openTodoListDialog(listById(id));   // nochmal antippen = bearbeiten
      todoListSel = id;
      store.set('todoList', id);
      renderTodos();
    });
    bar.append(b);
  };
  if (todoLists.length > 1) chip('all', 'Alle');
  todoLists.forEach((l) => chip(l.id, l.name, l.color));
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'chip add';
  add.textContent = '＋ Liste';
  add.addEventListener('click', () => openTodoListDialog(null));
  bar.append(add);
  const cur = todoListSel === 'all' ? null : listById(todoListSel);
  $('#todo-input').placeholder = cur ? `Neue Aufgabe in „${cur.name}“ …` : 'Neue Aufgabe …';
}

function renderTodos() {
  renderTodoLists();
  const list = $('#todo-list');
  list.innerHTML = '';
  const all = todoListSel === 'all';
  // offene zuerst, erledigte unten
  const mine = privateTodos().filter((t) => all || todoListOf(t) === todoListSel).sort((a, b) => Number(!!a.done) - Number(!!b.done));
  mine.forEach((todo) => {
    const li = document.createElement('li');
    if (todo.done) li.classList.add('done');
    li.style.setProperty('--lc', listById(todoListOf(todo)).color);

    const check = document.createElement('button');
    check.className = 'check';
    check.textContent = todo.done ? '✓' : '';
    check.setAttribute('aria-label', 'Erledigt');
    check.onclick = () => { todo.done = !todo.done; saveTodos(); };

    const text = document.createElement('span');
    text.className = 'todo-text';
    text.textContent = todo.text;
    text.title = 'Zum Bearbeiten antippen';
    text.addEventListener('click', () => editTodoInline(text, todo));

    li.append(check, text);
    if (all && todoLists.length > 1) {
      const tag = document.createElement('span');
      tag.className = 'todo-listtag';
      tag.textContent = listById(todoListOf(todo)).name;
      li.append(tag);
    }
    // in eine andere Liste verschieben
    if (todoLists.length > 1) {
      const mv = document.createElement('select');
      mv.className = 'todo-move';
      mv.setAttribute('aria-label', 'In Liste verschieben');
      mv.title = 'In andere Liste verschieben';
      mv.innerHTML = '';
      todoLists.forEach((l) => { const o = document.createElement('option'); o.value = l.id; o.textContent = l.name; mv.append(o); });
      mv.value = todoListOf(todo);
      mv.addEventListener('change', () => { todo.list = mv.value === TODO_INBOX ? undefined : mv.value; if (!todo.list) delete todo.list; saveTodos(); toast(`Nach „${listById(mv.value).name}“ verschoben`); });
      li.append(mv);
    }

    const del = document.createElement('button');
    del.className = 'delete';
    del.textContent = '×';
    del.setAttribute('aria-label', 'Löschen');
    del.onclick = () => {
      listRemove(todos, todo);
      saveTodos();
    };

    li.append(del);
    list.append(li);
  });
  $('#todo-empty').hidden = mine.length > 0;
}

// Liste anlegen / umbenennen / Farbe / löschen
function openTodoListDialog(l) {
  let dlg = $('#todo-list-dialog');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'todo-list-dialog';
    document.body.append(dlg);
  }
  let color = l ? l.color : LIST_COLORS[todoLists.length % LIST_COLORS.length];
  const isInbox = l && l.id === TODO_INBOX;
  dlg.innerHTML = `<form method="dialog" class="tl-form"><h3>${l ? 'Liste bearbeiten' : 'Neue Liste'}</h3>` +
    '<input class="text-input" name="name" maxlength="30" placeholder="Name, z. B. Einkaufen" required enterkeyhint="done">' +
    `<div class="tl-colors">${LIST_COLORS.map((c) => `<button type="button" class="tl-color" data-c="${c}" style="--lc:${c}" aria-label="Farbe"></button>`).join('')}</div>` +
    `<div class="dlg-actions">${l && !isInbox ? '<button type="button" class="btn danger-text" data-del>Löschen</button>' : ''}<span class="spacer"></span><button type="button" class="btn" data-x>Abbrechen</button><button type="submit" class="btn primary">${l ? 'Speichern' : 'Anlegen'}</button></div></form>`;
  const f = dlg.querySelector('form');
  f.elements.name.value = l ? l.name : '';
  const paint = () => dlg.querySelectorAll('.tl-color').forEach((b) => b.classList.toggle('active', b.dataset.c === color));
  dlg.querySelectorAll('.tl-color').forEach((b) => b.addEventListener('click', () => { color = b.dataset.c; paint(); }));
  paint();
  dlg.querySelector('[data-x]').addEventListener('click', () => dlg.close());
  const del = dlg.querySelector('[data-del]');
  if (del) del.addEventListener('click', () => {
    const n = privateTodos().filter((t) => todoListOf(t) === l.id).length;
    if (!confirm(`Liste „${l.name}“${n ? ` mit ${n === 1 ? 'einer Aufgabe' : n + ' Aufgaben'}` : ''} löschen?`)) return;
    todos = todos.filter((t) => t.hw || todoListOf(t) !== l.id);
    todoLists = todoLists.filter((x) => x !== l);
    saveTodoLists();
    todoListSel = TODO_INBOX;
    store.set('todoList', todoListSel);
    dlg.close();
    saveTodos();
  });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = f.elements.name.value.trim();
    if (!name) return;
    if (l) Object.assign(l, { name, color });
    else {
      const nl = { id: 'l' + Date.now().toString(36), name, color };
      todoLists.push(nl);
      todoListSel = nl.id;
      store.set('todoList', nl.id);
    }
    saveTodoLists();
    dlg.close();
    renderTodos();
  });
  dlg.showModal();
  setTimeout(() => f.elements.name.focus(), 50);
}

// Aufgabe direkt in der Liste umbenennen: antippen → Feld; Enter/Wegtippen speichert, Escape bricht ab
function editTodoInline(span, todo, after) {
  if (span.querySelector('input')) return;
  const inp = document.createElement('input');
  inp.className = 'todo-edit';
  inp.value = todo.text;
  inp.maxLength = 300;
  inp.enterKeyHint = 'done';
  span.textContent = '';
  span.append(inp);
  inp.focus();
  inp.setSelectionRange(inp.value.length, inp.value.length);
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    const changed = save && v && v !== todo.text;
    if (changed) todo.text = v;
    span.textContent = todo.text;          // Feld zuerst weg – sonst überspringt das Auffrischen diese Stelle
    if (changed) saveTodos();
    if (after) after();
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('click', (e) => e.stopPropagation());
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
  const t = { text, done: false };
  if (todoListSel !== 'all' && todoListSel !== TODO_INBOX) t.list = todoListSel;
  todos.push(t);
  input.value = '';
  saveTodos();
});

// ---------- Info ----------
function updateInfo() {
  $('#info-standalone').textContent = isStandalone ? 'Ja' : 'Nein (Browser)';
  $('#info-screen').textContent = `${window.innerWidth} × ${window.innerHeight}`;
}
window.addEventListener('resize', updateInfo);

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

// Sicherung in ZWEI Schritten: Das iPad öffnet das Teilen-Menü nur direkt nach einem Tipp. Das
// Zusammenstellen (mit PDF-Seiten) dauert aber – danach würde das Teilen-Menü blockiert. Darum:
// 1. Tipp erstellt die Datei, 2. Tipp teilt/sichert sie sofort.
let backupFile = null;
function backupBtnReset() {
  const b = $('#backup-save');
  b.disabled = false;
  b.textContent = 'Sicherung speichern';
  b.classList.remove('primary');
}
async function buildBackupFile() {
  await flushAll();
  const local = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    // Untis-Passwort, Konto-Anmeldung und Cloud-Schlüssel nie in die Sicherungsdatei
    if (['untisPass', 'accountToken', 'cloudKey', 'cloudState', 'cloudCache', 'pkOwn', 'pkPending'].includes(k)) continue;
    local[k] = localStorage.getItem(k);
  }
  // Notizen MÜSSEN lesbar sein – sonst keine Sicherung (früher entstand still eine ohne Notizen)
  let notes;
  try { notes = await noteDb.all(); } catch (err) {
    throw new Error('Notizen nicht lesbar (' + (err && err.message ? err.message : 'Datenbank') + ') – App schließen, neu öffnen, nochmal versuchen');
  }
  // Seitenbilder (PDF-Seiten) liegen getrennt – für die Sicherung wieder dazupacken
  for (const n of notes) await noteDb.hydrate(n);
  // Gegenprobe: jede Notiz mit Seitenbild muss ihr Bild enthalten
  const missing = notes.filter((n) => (n.pages || []).some((pg) => pg && pg.bg && pg.bg.ref && !pg.bg.data)).length;
  if (missing) throw new Error(`${missing} Notiz(en) ohne Seitenbilder lesbar – App schließen, neu öffnen, nochmal versuchen`);
  const json = JSON.stringify({ app: 'Orbit', backup: 1, date: new Date().toISOString(), local, notes },
    (k, v) => (v instanceof Uint8Array ? { __u8: bytesToB64(v) } : v));
  const d = new Date();
  const name = `Orbit-Sicherung-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  let file = new File([json], name, { type: 'application/json' });
  // manche Geräte teilen JSON nicht – dann als Text (Name bleibt .json)
  if (navigator.canShare && !navigator.canShare({ files: [file] })) file = new File([json], name, { type: 'text/plain' });
  return { file, notes: notes.length };
}
$('#backup-save').addEventListener('click', async () => {
  const btn = $('#backup-save');
  if (backupFile) {
    // 2. Tipp: sofort teilen (noch innerhalb des Tipps)
    const f = backupFile;
    backupFile = null;
    backupBtnReset();
    shareFiles([f], 'Orbit-Sicherung');
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Sicherung wird erstellt …';
  try {
    const r = await buildBackupFile();
    backupFile = r.file;
    btn.disabled = false;
    btn.classList.add('primary');
    const sz = r.file.size < 1048576 ? Math.max(1, Math.round(r.file.size / 1024)) + ' KB' : (r.file.size / 1048576).toFixed(1).replace('.', ',') + ' MB';
    btn.textContent = `Jetzt sichern (${sz}) ›`;
    toast(`Sicherung mit ${r.notes} ${r.notes === 1 ? 'Notiz' : 'Notizen'} bereit – nochmal tippen, dann „In Dateien sichern“`);
  } catch (err) {
    backupBtnReset();
    toast('Sicherung fehlgeschlagen: ' + (err && err.message ? err.message : 'unbekannter Fehler'));
  }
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
  // Diagramme aus der Datei absichern (die Datei könnte von jemand anderem stammen)
  if (typeof docSafe === 'function') data.notes.forEach((n) => {
    if (n && (n.kind === 'kmap' || n.kind === 'cmp') && n[n.kind]) n[n.kind] = docSafe(n[n.kind]);
    if (n && typeof n.title === 'string') n.title = docSafe(n.title);
  });
  // erst ansehen: einzelne Notizen/Bereiche wählen – oder „Alles laden“ wie bisher
  if (typeof rpOpen === 'function') return rpOpen(rpFromBackup(data, () => backupRestoreAll(data, true)));
  backupRestoreAll(data);
});

async function backupRestoreAll(data, asked = false) {
  const when = data.date ? new Date(data.date).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '?';
  const cnt = (k) => { try { const v = JSON.parse(data.local[k] || 'null'); return Array.isArray(v) ? v.length : 0; } catch { return 0; } };
  const summary = `${data.notes.length} Notizen · ${cnt('noteFolders')} Ordner · ${cnt('exams')} Schulaufgaben · ${cnt('todos')} Aufgaben · ${cnt('subjects')} Fächer · ${cnt('pyPrograms')} Python-Programme`;
  if (data.notesOnly) {
    // nur Notizen (z. B. vom Server zurückgeholte Diagramme) – Einstellungen bleiben unverändert
    if (!asked && !confirm(`${data.notes.length} Notizen hinzufügen?\n\n${data.notes.map((n) => '– ' + (n.title || '(ohne Titel)')).slice(0, 15).join('\n')}\n\nDeine jetzigen Notizen und Einstellungen bleiben erhalten.`)) return;
    try {
      await flushAll();
      for (const n of data.notes) await noteDb.put(n);
    } catch (err) { return toast('Laden fehlgeschlagen: ' + (err && err.message ? err.message : 'unbekannter Fehler')); }
    toast(`${data.notes.length} Notizen hinzugefügt`);
    setTimeout(() => location.reload(), 900);
    return;
  }
  const keep = data.notes.length ? 'Notizen aus der Sicherung werden hinzugefügt bzw. ersetzt – deine jetzigen anderen Notizen bleiben erhalten.' : 'Diese Sicherung enthält KEINE Notizen – deine jetzigen Notizen bleiben erhalten.';
  if (!asked && !confirm(`Sicherung vom ${when} laden?\n\n${summary}\n\n${keep}\nEinstellungen, Noten, Aufgaben usw. werden durch die Sicherung ersetzt.`)) return;
  try {
    await flushAll();
    window.appRestoring = true;
    // vorhandene Notizen NICHT löschen – nur die aus der Sicherung hinzufügen/ersetzen
    for (const n of data.notes) await noteDb.put(n);
    const pass = localStorage.getItem('untisPass'), accTok = localStorage.getItem('accountToken'), acc = localStorage.getItem('account');
    const dev = {};      // Cloud-Einstellungen gehören zu diesem Gerät
    ['cloudKey', 'cloudState', 'cloudCache'].forEach((k) => { const v = localStorage.getItem(k); if (v !== null) dev[k] = v; });
    localStorage.clear();
    for (const [k, v] of Object.entries(data.local)) if (!['accountToken', 'cloudKey', 'cloudState', 'cloudCache'].includes(k)) localStorage.setItem(k, v);
    for (const [k, v] of Object.entries(dev)) localStorage.setItem(k, v);
    if (pass) localStorage.setItem('untisPass', pass);
    // Anmeldung am Konto bleibt die dieses Geräts
    if (accTok) { localStorage.setItem('accountToken', accTok); if (acc) localStorage.setItem('account', acc); } else localStorage.removeItem('account');
  } catch (err) {
    window.appRestoring = false;
    return toast('Laden fehlgeschlagen: ' + (err && err.message ? err.message : 'unbekannter Fehler'));
  }
  window.appRestoring = true;   // beim Neuladen nichts Altes mehr über die Sicherung schreiben
  location.reload();
}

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
