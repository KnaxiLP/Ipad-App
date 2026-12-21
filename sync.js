// ---------- Geräte-Abgleich (Etappe 4 der Cloud) ----------
// Aus der Cloud-Sicherung wird ein Abgleich zwischen allen Geräten eines Kontos (iPad, Surface, Handy …):
// Jedes Gerät lädt hoch, was sich bei ihm geändert hat, und holt sich, was sich woanders geändert hat –
// beim Öffnen der App, laufend während sie offen ist und kurz nach jeder Änderung.
//
// Grundidee: Drei-Wege-Abgleich. Das Gerät merkt sich den Stand vom letzten Abgleich („Basis“).
//   hier = Basis, Cloud anders  → von der Cloud holen
//   Cloud = Basis, hier anders  → hochladen
//   beide anders               → Konflikt: bei Notizen gewinnt die neuere, die andere bleibt als Kopie
//                                 („… (Konflikt)“); bei Einstellungen gewinnt die spätere Änderung.
// Gelöscht wird nur, was nach dem letzten Abgleich auf einem Gerät gelöscht wurde – nie etwas, das ein
// Gerät einfach (noch) nicht hat. Viele Löschungen auf einmal hält Orbit an und fragt.
//
// Jeder Abgleich ist zugleich eine Version in der Cloud (Versionen & Wiederherstellen wie bisher).
// Was abgeglichen wird, stellt man je Gerät ein (Einstellungen → Konto → Cloud).

const SYNC_CATS = [
  { id: 'notes', label: 'Notizen, Ordner & PDFs', def: true },
  { id: 'grades', label: 'Noten & Prüfungen', def: true },
  { id: 'todos', label: 'Aufgaben & Hausaufgaben', def: true },
  { id: 'school', label: 'Stundenplan-Einstellungen', def: true },
  { id: 'tools', label: 'Werkzeuge, Stifte & Handschrift', def: true },
  { id: 'look', label: 'Aussehen, Startseite & Widgets', def: true },
  { id: 'extra', label: 'Python-Programme & Sonstiges', def: true },
  { id: 'studio', label: 'Studio-Projekt mit Videos', hint: 'kann groß sein – lieber nur im WLAN', def: false }
];
const SYNC_KEYS = {
  notes: ['noteFolders', 'notesSort', 'notePaper', 'boardPaper', 'noteOrient', 'paperSp', 'snKeys', 'snHidden', 'snAllHidden', 'snLinks2', 'snQuiz', 'snMarkOnly', 'snPdf', 'snColumn2'],
  grades: ['subjects', 'exams', 'gradeRemind', 'gradeRemindDay', 'gradeSort'],
  todos: ['todos', 'todoLists'],
  school: ['untisCfg', 'untisNotify'],
  tools: ['tbLayout', 'hiddenTools', 'penFavs', 'favMax', 'sizeSlots', 'penPalette', 'markerPalette', 'eraserMode', 'eraseMarkerOnly', 'markerStraight', 'ballDefault',
    'shapeRecog', 'textLines', 'textChem', 'textSpell', 'textReplace', 'lassoKinds', 'rulerSnap', 'coordOpt', 'brace', 'hwFont', 'penSmooth', 'kmInk', 'kmGrid', 'kmDiff', 'kmLegend'],
  look: ['theme', 'palette', 'navCfg', 'startView', 'widgets', 'wTimer', 'wMemo', 'wHoliday']
};
const SYNC_CAT_OF = Object.fromEntries(Object.entries(SYNC_KEYS).flatMap(([c, ks]) => ks.map((k) => [k, c])));
// Bleibt immer auf dem Gerät: Zugangsdaten, Geräte-Eigenheiten (Handballen, Finger, Stift), was gerade offen/gewählt ist,
// Daten, die sich von selbst ändern (Klassen-Abgleich, Stundenplan-Speicher) – sonst gäbe es ständig „Änderungen“.
const SYNC_DEVICE = new Set(['untisPass', 'accountToken', 'account', 'cloudKey', 'cloudState', 'cloudCache', 'view', 'currentNote', 'untisCache',
  'bannerClosed', 'orbitOutbox', 'orbitPendingCode', 'ppPos', 'tgLast', 'inboxKey', 'inboxLast', 'devTools', 'inputDiag', 'palm', 'holdMs',
  'fingerDraw', 'penPressure', 'slWidth', 'slTab', 'slNote', 'slFolder', 'slHwSu', 'noteTool', 'noteColors', 'toolSizes', 'shapeKind', 'laserMode',
  'kmLastType', 'kmLastTypeFree', 'kmClip', 'pyCurrent', 'ppRecent', 'ppPinned', 'ppMode', 'vpSpeed', 'clSeen', 'orbitMe', 'orbitLinked',
  'orbitClasses', 'orbitHidden', 'orbitServer', 'shPending', 'lvPending', 'snKey', 'examView', 'todoList', 'hwFilter', 'graphPts', 'graphOpts',
  'graphMode', 'graphEq', 'notesFolder', 'widgetsV2', 'linkInBrowser', 'pkOwn', 'pkPending']);
const syncDeviceKey = (k) => SYNC_DEVICE.has(k) || /^(dbg|cloud|sync|orbitShareLast_)/.test(k) || /pass|token|secret/i.test(k);
const syncCatOf = (k) => SYNC_CAT_OF[k] || (/^sn[A-Z]/.test(k) ? 'notes' : /^km[A-Z]/.test(k) ? 'tools' : /^w[A-Z]/.test(k) ? 'look' : /^untis/.test(k) ? 'school' : 'extra');

const syncOn = () => !!(cloud && cloud.sync !== false);
const syncCatOn = (c) => { const s = cloud && cloud.cats; return s && c in s ? !!s[c] : SYNC_CATS.find((x) => x.id === c).def; };
const syncedKey = (k) => !syncDeviceKey(k) && syncCatOn(syncCatOf(k));

// ---------- Basis (Stand vom letzten Abgleich) – in IndexedDB, damit sie mit den Notizen zusammen verschwindet ----------
// { snap, man (Inhaltsverzeichnis der zuletzt bekannten Cloud-Version), loc (deren Einstellungen),
//   nb {Notiz-ID: Objekt}, lb {Schlüssel: Wert|null}, sb (Studio-Objekt), oc {Notiz-ID: [updated, Objekt]}, tc {Take-ID: Objekt} }
const syncDb = {
  open() {
    return this._p || (this._p = new Promise((res, rej) => {
      const r = indexedDB.open('orbit-sync', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { r.result.onclose = () => { this._p = null; }; res(r.result); };
      r.onerror = () => { this._p = null; rej(r.error); };
    }));
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode), q = fn(t.objectStore('kv'));
      t.oncomplete = () => res(q && q.result);
      t.onerror = () => rej(t.error);
    });
  },
  get(k) { return this.run('readonly', (s) => s.get(k)); },
  put(k, v) { return this.run('readwrite', (s) => s.put(v, k)); },
  del(k) { return this.run('readwrite', (s) => s.delete(k)); }
};
const syncBaseKey = () => `base:${cloud.uid}:${cloud.mode}`;
async function syncBaseLoad() {
  const b = await syncDb.get(syncBaseKey()).catch(() => null);
  return b && typeof b === 'object' ? b : { snap: '', man: null, loc: {}, nb: {}, lb: {}, sb: '', oc: {}, tc: {} };
}

// ---------- Was hat sich auf diesem Gerät geändert? ----------
let syncDirty = true, syncTimer = 0, syncLastPush = 0, syncLastRun = 0, syncLastInput = 0, syncBusy = false, syncAgain = false, syncBackoff = 0;
let syncTouch = store.get('syncTouch', {});
// schon geholte Teile (Inhalt = Kennung, ändern sich nie): bricht ein Abgleich ab, lädt der nächste nur den Rest
const syncGot = new Map();
let syncGotBytes = 0;
async function syncGet(o) {
  if (syncGot.has(o)) return syncGot.get(o);
  const v = await cGet(o);
  const n = v && v.data instanceof Uint8Array ? v.data.length : 2000;
  if (syncGotBytes + n < 80 * 1024 * 1024) { syncGot.set(o, v); syncGotBytes += n; }
  return v;
}      // Schlüssel → wann hier zuletzt geändert (für „spätere Änderung gewinnt“)
let syncApplying = false, syncTouchT = 0;
function syncMarkDirty(why) {
  syncDirty = true;
  if (!syncOn() || !cloudReady() || !cloud.auto) return;
  clearTimeout(syncTimer);
  // kurz warten (es kommt meist noch mehr), höchstens alle 40 s eine neue Version
  const wait = Math.max(8000, 40000 - (Date.now() - syncLastPush));
  syncTimer = setTimeout(() => syncRun('Änderung' + (why ? ' (' + why + ')' : '')), wait);
}
(() => {
  const P = Storage.prototype, set = P.setItem, rem = P.removeItem;
  const note = (st, k, old, now) => {
    if (st !== localStorage || syncApplying || old === now || k === 'syncTouch' || !syncedKey(k)) return;
    syncTouch[k] = Date.now();
    clearTimeout(syncTouchT);
    syncTouchT = setTimeout(() => { try { set.call(localStorage, 'syncTouch', JSON.stringify(syncTouch)); } catch {} }, 1500);
    syncMarkDirty();
  };
  P.setItem = function (k, v) { const old = this === localStorage ? this.getItem(k) : null; set.call(this, k, v); note(this, k, old, String(v)); };
  P.removeItem = function (k) { const old = this === localStorage ? this.getItem(k) : null; rem.call(this, k); note(this, k, old, null); };
})();
// Notizen: jedes Speichern/Löschen
['put', 'del'].forEach((m) => {
  const f = noteDb[m];
  noteDb[m] = async function (...a) { const r = await f.apply(this, a); if (!syncApplying) syncMarkDirty(); return r; };
});
// studio.js kommt erst nach dieser Datei
document.addEventListener('DOMContentLoaded', () => {
  if (typeof stDb === 'undefined') return;
  const f = stDb.put;
  stDb.put = async function (...a) { const r = await f.apply(this, a); if (!syncApplying) { syncTouch.__studio = Date.now(); syncMarkDirty(); } return r; };
});
['pointerdown', 'keydown', 'input', 'touchstart', 'wheel'].forEach((t) => document.addEventListener(t, () => { syncLastInput = Date.now(); }, { capture: true, passive: true }));

// ---------- Hilfen ----------
const syncLog = (m) => { if (window.dbgLog) dbgLog('CLOUD', 'Abgleich: ' + m); };
const syncSortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
const syncNoteEmpty = (n) => { try { return typeof isEmpty === 'function' && isEmpty(n); } catch { return false; } };
const syncNid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
// gleicher Inhalt (ohne Zeitstempel)? Dann ist ein „Konflikt“ keiner
const syncSame = (a, b) => { try { const s = (n) => JSON.stringify({ ...n, updated: 0, created: 0 }, cRep); return s(a) === s(b); } catch { return false; } };
// Darf die offene Notiz gerade ersetzt werden? (niemand schreibt / tippt darin)
const syncQuiet = (ms) => Date.now() - syncLastInput > ms && !(typeof editor !== 'undefined' && editor) && !(typeof active !== 'undefined' && active);
// Darf die App neu geladen werden (für geänderte Einstellungen)? Im Hintergrund immer, sonst nur, wenn gerade nichts passiert
let syncShownAt = Date.now();
const syncReloadOk = () => document.hidden || (Date.now() - syncShownAt < 4000 && syncQuiet(0)) ||
  (syncQuiet(20000) && !document.querySelector('dialog[open]') && document.body.dataset.view !== 'studio');

async function syncHead() {
  try { return (await cloudApi('GET', '/head')).latest; } catch (err) {
    if (err.status !== 404) throw err;
    const info = await cloudApi('GET', '');          // älterer Server ohne /head
    return info.snapshots[0] || null;
  }
}

// lokaler Stand: Notizen (mit Objekt-Kennung, zwischengespeichert nach „updated“), Einstellungen, Studio
async function syncLocal(base, pending) {
  // nur fertig speichern – flushAll() würde auch ein offenes Textfeld schließen
  if (typeof flushNoteSave === 'function') { try { await flushNoteSave(); } catch {} }
  const out = { notes: new Map(), keys: {}, studio: null };
  if (syncCatOn('notes')) {
    let all;
    try { all = await noteDb.all(); } catch { throw new Error('Notizen nicht lesbar – App schließen und neu öffnen'); }
    for (const n of all) {
      if (!n || !n.id || syncNoteEmpty(n)) continue;
      const c = base.oc[n.id];
      let o = c && c[0] === (n.updated || 0) ? c[1] : null;
      if (!o) { o = await cObjId(cJson(n)); base.oc[n.id] = [n.updated || 0, o]; }
      out.notes.set(n.id, { o, n, meta: { id: n.id, o, title: String(n.title || '').slice(0, 120), kind: n.kind || '', updated: n.updated || 0 } });
    }
    for (const id of Object.keys(base.oc)) if (!out.notes.has(id)) delete base.oc[id];
  }
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (syncedKey(k)) out.keys[k] = localStorage.getItem(k);
  }
  for (const [k, v] of Object.entries(pending || {})) if (syncedKey(k)) { if (v === null) delete out.keys[k]; else out.keys[k] = v; }
  if (syncCatOn('studio') && typeof stDb !== 'undefined') {
    const p = await stDb.req('p', 'readonly', (s) => s.get('current')).catch(() => null);
    if (p) {
      const plain = cJson(p);
      out.studio = { o: await cObjId(plain), plain, takes: (p.takes || []).map((t) => t.id) };
    }
  }
  return out;
}

// ---------- Ein Abgleich ----------
async function syncRun(why, manual = false, force = false, mode = '') {
  if (!syncOn() || !cloudReady()) return;
  if (syncBusy) { syncAgain = true; return; }
  if (!manual && Date.now() < syncBackoff) return;
  syncBusy = true;
  clearTimeout(syncTimer);
  cloudBusy = true;
  cloudProgressText = 'Gleicht ab …';
  renderCloudStatus();
  let res = null;
  try {
    for (let i = 0; i < 4; i++) {
      res = await syncOnce(why, manual, force, mode);
      if (res !== 'retry') break;
      syncLog('jemand war schneller – nochmal');
    }
    cloud.err = '';
    syncBackoff = 0;
    syncGot.clear();
    syncGotBytes = 0;
  } catch (err) {
    cloud.err = err && err.message ? (/failed to fetch|load failed|networkerror/i.test(err.message) ? 'Verbindung abgebrochen' : err.message) : 'Fehler';
    if (err && err.status === 429) syncBackoff = Date.now() + 5 * 60e3;
    // Netz-Aussetzer: bald nochmal (nicht erst in 30 s); bereits Geholtes kommt dann aus dem Zwischenspeicher
    else if (!err || !err.status) setTimeout(() => syncTick('nach Verbindungsabbruch'), 8000);
    syncLog('Fehler: ' + cloud.err);
    if (manual) toast('Abgleich: ' + cloud.err);
  } finally {
    cloud.lastTry = Date.now();
    cloudSave();
    syncBusy = false;
    cloudBusy = false;
    cloudProgressText = '';
    syncLastRun = Date.now();
    renderCloud();
    if (syncAgain) { syncAgain = false; setTimeout(() => syncRun('nachgeholt'), 1500); }
  }
  return res;
}

async function syncOnce(why, manual, force, mode) {
  const head = await syncHead();
  const base = await syncBaseLoad();
  const remoteSame = !!head && head.id === base.snap && !!base.man;
  if (!syncDirty && remoteSame && !manual) return 'nichts';
  syncDirty = false;
  const pending = store.get('syncPending', null);
  const local = await syncLocal(base, pending && pending.set);

  // ---- Cloud-Stand ----
  let man = null, rloc = {};
  if (head && remoteSame) { man = base.man; rloc = base.loc || {}; }
  else if (head) {
    cloudProgressText = 'Holt den neuesten Stand …';
    renderCloudStatus();
    man = await syncGet(head.manifest);
    rloc = man.local ? await syncGet(man.local) : {};
  }
  const rIsSync = !!man && man.sync >= 2;     // ältere App-Versionen sichern nur, sie melden keine Löschungen
  const rNotes = new Map(((man && man.notes) || []).map((m) => [m.id, m]));
  const rBlobs = new Map(((man && man.blobs) || []).map((b) => [b.id, b.o]));
  const rTime = head ? head.created : 0;
  const from = head && !remoteSame ? head.device || 'einem anderen Gerät' : '';
  // Erster Abgleich auf dem Gerät, das die neueste Sicherung selbst hochgeladen hat (z. B. das iPad, das bisher
  // gesichert hat): dann ist der Cloud-Stand sein eigener früherer Stand – alles, was hier anders ist, ist neuer.
  if (!base.snap && head && man && cloud.lastAt && cloud.lastAt >= rTime - 120000) {
    rNotes.forEach((m, id) => { base.nb[id] = m.o; });
    for (const [k, v] of Object.entries(rloc || {})) if (typeof v === 'string' && !syncDeviceKey(k)) base.lb[k] = v;
    for (const k of Object.keys(local.keys)) if (!(k in base.lb)) base.lb[k] = null;
    if (man.studio) base.sb = man.studio.o;
    syncLog('erster Abgleich: der Cloud-Stand stammt von diesem Gerät');
  }

  // ---- Notizen ----
  const outNotes = new Map(), nb = { ...base.nb }, firstTime = !base.snap;
  const pull = [], copies = [], dels = [], deferred = [];
  let pushDel = 0;
  const openId = typeof note !== 'undefined' && note ? note.id : null;
  if (!syncCatOn('notes')) {
    rNotes.forEach((m, id) => outNotes.set(id, m));
  } else {
    const ids = new Set([...local.notes.keys(), ...rNotes.keys(), ...Object.keys(base.nb)]);
    for (const id of ids) {
      const L = local.notes.get(id), Lo = L ? L.o : '';
      const B = base.nb[id] || '';
      let R = rNotes.get(id), Ro = R ? R.o : '';
      if (!R && B && !rIsSync && head) { Ro = B; }                  // alte Version: „fehlt“ heißt nicht „gelöscht“
      if (!head) Ro = B;                                             // noch gar nichts in der Cloud
      const keepR = () => { if (R) outNotes.set(id, R); };
      if (Lo === Ro) { if (L) outNotes.set(id, L.meta); nb[id] = Lo; if (!Lo) delete nb[id]; continue; }
      if (B && Lo === B) {                                           // nur die Cloud hat sich geändert
        if (R) { pull.push({ id, R }); outNotes.set(id, R); }
        else if (mode === 'restore') { outNotes.set(id, L.meta); }  // „behalten“: dort gelöscht, hier bleibt sie (und kommt zurück in die Cloud)
        else dels.push(id);
        continue;
      }
      if (Ro === B || (!B && !R)) {                                  // nur hier geändert (oder neu)
        if (L) { outNotes.set(id, L.meta); nb[id] = Lo; }
        else if (mode === 'restore' && R) { pull.push({ id, R }); outNotes.set(id, R); }   // „zurückholen“
        else { pushDel++; delete nb[id]; }
        continue;
      }
      // beide geändert
      if (!L) { pull.push({ id, R }); outNotes.set(id, R); continue; }        // hier gelöscht, dort bearbeitet → behalten
      if (!R) { outNotes.set(id, L.meta); nb[id] = Lo; continue; }             // dort gelöscht, hier bearbeitet → behalten
      const remoteNewer = (R.updated || 0) > (L.meta.updated || 0);
      const copy = !!B;               // ohne Basis (erster Abgleich) ist die ältere Fassung kein eigener Stand – sie bleibt in den Versionen
      if (remoteNewer) { pull.push({ id, R, copyLocal: copy ? L : null }); outNotes.set(id, R); }
      else { outNotes.set(id, L.meta); nb[id] = Lo; if (copy) copies.push({ R }); }
    }
  }

  // Schutz: viele Löschungen auf einmal → anhalten und fragen
  const baseCount = Object.keys(base.nb).length;
  if (!force && ((pushDel >= 3 && pushDel > baseCount / 2) || (dels.length >= 3 && dels.length > local.notes.size / 2))) {
    cloud.held = { sync: true, dir: pushDel >= 3 ? 'push' : 'pull', n: pushDel >= 3 ? pushDel : dels.length, total: pushDel >= 3 ? baseCount : local.notes.size, device: head && head.device, at: rTime };
    cloudSave();
    syncLog(`angehalten: ${cloud.held.n} Löschungen (${cloud.held.dir === 'push' ? 'hier' : 'aus der Cloud'})`);
    if (manual) cloudDialog('held', {});
    return 'angehalten';
  }

  // ---- Einstellungen ----
  const outLoc = {}, lb = { ...base.lb }, keyPull = {};
  for (const [k, v] of Object.entries(rloc || {})) if (typeof v === 'string' && !syncDeviceKey(k)) outLoc[k] = v;
  const keys = new Set([...Object.keys(local.keys), ...Object.keys(outLoc), ...Object.keys(base.lb)]);
  for (const k of keys) {
    if (!syncedKey(k)) continue;
    const l = k in local.keys ? local.keys[k] : null;
    const r = !head ? (k in base.lb ? base.lb[k] : l) : k in outLoc ? outLoc[k] : null;
    const known = k in base.lb, b = base.lb[k];
    const set = (v) => { if (v === null) delete outLoc[k]; else outLoc[k] = v; };
    if (l === r) { set(l); lb[k] = l; continue; }
    if (known && l === b) { keyPull[k] = r; set(r); continue; }
    if (known && r === b) { set(l); lb[k] = l; continue; }
    // Erster Abgleich dieses Werts: die Cloud gewinnt (ein neues Gerät legt beim Start oft leere Vorgaben an –
    // die dürfen keine echten Daten überschreiben). Sonst (echter Konflikt): die spätere Änderung gewinnt.
    const takeRemote = !known ? r !== null : (syncTouch[k] || 0) <= rTime;
    if (takeRemote) { keyPull[k] = r; set(r); } else { set(l); lb[k] = l; }
  }

  // ---- Studio ----
  const rStudio = man && man.studio ? man.studio : null;
  let outStudio = rStudio, studioLocal = false, studioPull = null, sb = base.sb || '';
  if (syncCatOn('studio') && typeof stDb !== 'undefined') {
    const Lo = local.studio ? local.studio.o : '', Ro = rStudio ? rStudio.o : head ? '' : sb, B = base.sb || '';
    if (Lo === Ro) sb = Lo;
    else if (B && Lo === B) { if (rStudio) studioPull = rStudio; }
    else if (Ro === B || !Ro) { if (Lo) { studioLocal = true; sb = Lo; } }
    else if ((syncTouch.__studio || 0) > rTime) { studioLocal = true; sb = Lo; }
    else studioPull = rStudio;
  }

  // ---- Herunterladen (erst alles holen, dann schreiben) ----
  const total = pull.length + copies.length;
  let done = 0;
  const step = () => { cloudProgressText = `Holt Änderungen … ${done}/${total}`; renderCloudStatus(); };
  const got = new Map();
  if (total) step();
  // Ein Teil, das trotz Wiederholen nicht ankommt, hält den Rest nicht auf: Die Notiz bleibt beim alten Stand und kommt beim
  // nächsten Abgleich (Basis bleibt alt → wird wieder geholt)
  let missed = 0;
  await cPool([...pull.map((p) => p.R), ...copies.map((c) => c.R)], 4, async (m) => {
    if (!got.has(m.o)) { try { got.set(m.o, await syncGet(m.o)); } catch (err) { missed++; syncLog(`Notiz-Teil nicht geholt (${err.message}) – kommt beim nächsten Mal`); } }
    done++; step();
  });
  const blobKeys = new Set(syncCatOn('notes') && cloud.pdf !== 'open' && pull.length + copies.length
    ? await noteDb.tx('readonly', (s) => s.getAllKeys(), 'blobs').catch(() => []) : []);
  const needBlobs = new Map();
  if (cloud.pdf !== 'open') for (const p of [...pull, ...copies]) {
    const n = got.get(p.R.o);
    for (const pg of (n && n.pages) || []) { const ref = pg && pg.bg && pg.bg.ref; if (ref && !blobKeys.has(ref) && rBlobs.get(ref)) needBlobs.set(ref, rBlobs.get(ref)); }
  }
  const blobs = [];
  if (needBlobs.size) {
    let bd = 0;
    await cPool([...needBlobs], 3, async ([ref, o]) => {
      try { blobs.push({ id: ref, data: (await syncGet(o)).data }); } catch (err) { missed++; syncLog(`PDF-Seite nicht geholt (${err.message}) – kommt beim Öffnen`); }
      bd++; cloudProgressText = `Holt PDF-Seiten … ${bd}/${needBlobs.size}`; renderCloudStatus();
    });
  }
  let studioData = null;
  if (studioPull) {
    const quietStudio = typeof proj === 'undefined' || !proj || (document.hidden || document.body.dataset.view !== 'studio');
    if (!quietStudio) { studioPull = null; }
    else {
      cloudProgressText = 'Holt das Studio-Projekt …';
      renderCloudStatus();
      const p = await cGet(studioPull.o);
      const takes = [];
      for (const t of studioPull.takes || []) takes.push({ id: t.id, blob: new Blob([(await cGet(t.o)).data], { type: t.type || '' }) });
      studioData = { p, takes };
    }
  }

  // ---- Schreiben ----
  let changedNotes = 0, openReplaced = null, closedOpen = false;
  syncApplying = true;
  try {
    for (const b of blobs) await noteDb.tx('readwrite', (s) => s.put(b), 'blobs');
    for (const p of pull) {
      const n = got.get(p.R.o);
      if (!n || !n.id) continue;
      if (typeof docSafe === 'function') {
        if ((n.kind === 'kmap' || n.kind === 'cmp') && n[n.kind]) n[n.kind] = docSafe(n[n.kind]);
        if (typeof n.title === 'string') n.title = docSafe(n.title);
      }
      if (p.id === openId) {
        // offene Notiz: nur ersetzen, wenn gerade niemand darin schreibt und sie seit eben unverändert ist
        const L = local.notes.get(p.id);
        if (L && (!syncQuiet(4000) || note.updated !== L.n.updated)) { deferred.push(p.id); if (base.nb[p.id]) nb[p.id] = base.nb[p.id]; continue; }
        openReplaced = n;
      }
      if (p.copyLocal && !p.copyLocal.n.live && !n.live && !syncSame(p.copyLocal.n, n)) {
        const c = { ...p.copyLocal.n, id: syncNid(), title: (p.copyLocal.n.title || (typeof noteName === 'function' ? noteName(p.copyLocal.n) : 'Notiz')) + ' (Konflikt)', updated: Date.now() };
        await noteDb.tx('readwrite', (s) => s.put(c));
        const co = await cObjId(cJson(c));
        base.oc[c.id] = [c.updated, co];
        outNotes.set(c.id, { id: c.id, o: co, title: c.title.slice(0, 120), kind: c.kind || '', updated: c.updated, _n: c });
        nb[c.id] = co;
      }
      await noteDb.tx('readwrite', (s) => s.put(n));
      base.oc[p.id] = [n.updated || 0, p.R.o];
      nb[p.id] = p.R.o;
      changedNotes++;
    }
    for (const c of copies) {
      const n = got.get(c.R.o);
      if (!n) { if (base.nb[c.R.id]) nb[c.R.id] = base.nb[c.R.id]; continue; }      // nicht angekommen → Konflikt beim nächsten Mal
      const L = local.notes.get(c.R.id);
      if (!n || (L && (L.n.live || n.live || syncSame(L.n, n)))) continue;
      const cp = { ...n, id: syncNid(), title: (n.title || 'Notiz') + ' (Konflikt)', updated: Date.now() };
      await noteDb.tx('readwrite', (s) => s.put(cp));
      const co = await cObjId(cJson(cp));
      base.oc[cp.id] = [cp.updated, co];
      outNotes.set(cp.id, { id: cp.id, o: co, title: cp.title.slice(0, 120), kind: cp.kind || '', updated: cp.updated, _n: cp });
      nb[cp.id] = co;
      changedNotes++;
    }
    for (const id of dels) {
      if (id === openId && !(syncQuiet(4000) || document.hidden)) { deferred.push(id); continue; }
      if (id === openId) closedOpen = true;
      await noteDb.tx('readwrite', (s) => s.delete(id));
      delete nb[id];
      delete base.oc[id];
      changedNotes++;
    }
    if (studioData) {
      await stDb.req('p', 'readwrite', (s) => s.put(studioData.p, 'current'));
      for (const t of studioData.takes) await stDb.req('b', 'readwrite', (s) => s.put(t.blob, t.id));
      sb = studioPull.o;
    }
  } finally {
    syncApplying = false;
  }
  // Notizen, die gerade nicht ersetzt werden durften: in der Cloud bleibt deren Stand, hier kommt er später
  // (Basis bleibt alt → beim nächsten Mal wird wieder geholt)

  // ---- Einstellungen anwenden: per Neustart der App (viele Bereiche halten sie im Speicher) ----
  const keyCount = Object.keys(keyPull).length;
  let reload = false;
  if (keyCount) {
    if (syncReloadOk()) reload = true;
    else {
      for (const k of Object.keys(keyPull)) if (k in base.lb) lb[k] = base.lb[k]; else delete lb[k];
      syncLog(`${keyCount} Einstellung(en) warten, bis gerade nichts passiert`);
      setTimeout(() => syncMarkDirty('Einstellungen nachholen'), 25000);
    }
    if (reload) for (const [k, v] of Object.entries(keyPull)) lb[k] = v;
  }

  // ---- Hochladen, wenn die Cloud etwas Neues bekommen soll ----
  const outMan = {
    v: 1, sync: 2, app: 'Orbit', date: new Date().toISOString(), device: accDevice(),
    notes: [...outNotes.values()].map(({ _n, ...m }) => m).sort((a, b) => (a.id < b.id ? -1 : 1)),
    blobs: [], local: '', studio: null
  };
  const items = new Map();
  // Inhalt jeder ausgehenden Notiz (sofern bekannt): Kopie, eigene Fassung oder eben geholt
  const noteOf = (m) => m._n || ((local.notes.get(m.id) || {}).o === m.o ? local.notes.get(m.id).n : null) || got.get(m.o) || null;
  for (const m of outNotes.values()) {
    if (rNotes.get(m.id) && rNotes.get(m.id).o === m.o) continue;          // hat die Cloud schon
    const n = noteOf(m);
    if (n) items.set(m.o, { plain: cJson(n) });
  }
  // Seitenbilder: die, die eine Notiz nennt. Notizen, deren Inhalt hier unbekannt ist (Bereich aus), behalten die der Cloud.
  const refs = new Set();
  let unknown = false;
  for (const m of outNotes.values()) {
    const n = noteOf(m);
    if (!n) { unknown = true; continue; }
    for (const pg of n.pages || []) if (pg && pg.bg && pg.bg.ref) refs.add(pg.bg.ref);
  }
  if (unknown) rBlobs.forEach((_o, ref) => refs.add(ref));
  const bcache = cloudCache();
  for (const ref of [...refs].sort()) {
    let o = rBlobs.get(ref) || bcache.map[ref];
    if (!o) {
      const data = await noteDb.blob(ref).catch(() => null);
      if (data == null) continue;
      o = await cObjId(cBlobPlain(data));
    }
    bcache.map[ref] = o;
    items.set(o, { ref });
    outMan.blobs.push({ id: ref, o });
  }
  for (const ref of Object.keys(bcache.map)) if (!refs.has(ref)) delete bcache.map[ref];
  store.set('cloudCache', bcache);
  // Einstellungen
  const lplain = cJson(syncSortObj(outLoc));
  outMan.local = await cObjId(lplain);
  items.set(outMan.local, { plain: lplain });
  // Studio: eigener Stand (mit Aufnahmen bis 60 MB) oder der aus der Cloud
  if (studioLocal) {
    const p = await stDb.get().catch(() => null);
    const takes = [];
    for (const t of (p && p.takes) || []) {
      if (!t.blob || t.blob.size > 60 * 1024 * 1024) continue;       // zu große Aufnahmen bleiben auf dem Gerät
      let o = base.tc[t.id];
      if (!o) { o = await cObjId(cBlobPlain(new Uint8Array(await t.blob.arrayBuffer()))); base.tc[t.id] = o; }
      items.set(o, { take: t.blob });
      takes.push({ id: t.id, o, type: t.blob.type || '' });
    }
    items.set(local.studio.o, { plain: local.studio.plain });
    outMan.studio = { o: local.studio.o, takes };
  } else if (outStudio) outMan.studio = { o: outStudio.o, takes: outStudio.takes || [] };

  const byId = (l) => [...(l || [])].sort((a, b) => (a.id < b.id ? -1 : 1));
  const sig = (m) => JSON.stringify([byId(m.notes).map((x) => x.id + x.o), byId(m.blobs).map((x) => x.id + x.o), m.local || '', m.studio ? m.studio.o : '', m.studio ? (m.studio.takes || []).map((t) => t.o) : []]);
  const needPush = !man || sig(outMan) !== sig(man);
  let snapId = head ? head.id : '', snapAt = rTime;
  if (needPush) {
    const ids = new Set([outMan.local, ...outMan.notes.map((x) => x.o), ...outMan.blobs.map((x) => x.o)]);
    if (outMan.studio) { ids.add(outMan.studio.o); (outMan.studio.takes || []).forEach((t) => ids.add(t.o)); }
    const { missing } = await cloudApi('POST', '/missing', { ids: [...ids] });
    let up = 0;
    const ustep = () => { cloudProgressText = `Lädt hoch … ${up}/${missing.length}`; renderCloudStatus(); };
    ustep();
    await cPool(missing, 3, async (o) => {
      const it = items.get(o);
      if (!it) throw new Error('Ein Teil fehlt in der Cloud – bitte „Jetzt abgleichen“');
      const data = it.plain ? null : it.take ? new Uint8Array(await it.take.arrayBuffer()) : await noteDb.blob(it.ref);
      if (!it.plain && data == null) throw new Error('Ein Seitenbild fehlt auf diesem Gerät und in der Cloud');
      const plain = it.plain || cBlobPlain(data);
      await cloudApi('PUT', '/obj/' + o, null, await cPack(plain));
      up++;
      ustep();
    });
    const mp = cJson(outMan);
    const mo = await cObjId(mp);
    await cloudApi('PUT', '/obj/' + mo, null, await cPack(mp));
    try {
      const r = await cloudApi('POST', '/snap', { manifest: mo, refs: [...ids], device: accDevice(), notes: outMan.notes.length, parent: head ? head.id : '' });
      snapId = r.id;
      snapAt = r.created;
    } catch (err) {
      if (err.status === 409) { syncDirty = true; return 'retry'; }
      throw err;
    }
    syncLastPush = Date.now();
    outMan.manifest = mo;
  }

  // ---- neue Basis ----
  const newBase = { snap: snapId, man: needPush ? outMan : man, loc: needPush ? syncSortObj(outLoc) : rloc, nb, lb, sb, oc: base.oc, tc: base.tc };
  if (deferred.length || missed) syncDirty = true;
  if (missed) setTimeout(() => syncTick('fehlende Teile nachholen'), 15000);
  cloud.missed = missed;
  if (reload) {
    // erst die Änderungen ablegen (werden beim Start vor allem anderen übernommen), dann die Basis
    store.set('syncPending', { set: keyPull, from: from || (head && head.device) || '', at: Date.now() });
  }
  await syncDb.put(syncBaseKey(), newBase);
  Object.assign(cloud, { lastAt: Date.now(), lastNotes: outMan.notes.length, held: null, lastFrom: from || cloud.lastFrom || '' });
  cloudSave();

  const msg = [];
  if (changedNotes) msg.push(changedNotes === 1 ? '1 Notiz' : changedNotes + ' Notizen');
  if (keyCount && reload) msg.push(keyCount === 1 ? '1 Einstellung' : keyCount + ' Einstellungen');
  if (studioData) msg.push('Studio');
  syncLog(`${why}: ${needPush ? 'hochgeladen' : 'nichts hochzuladen'}${msg.length ? ', geholt: ' + msg.join(', ') + (from ? ' von ' + from : '') : ''}` +
    `${deferred.length ? ', ' + deferred.length + ' offene Notiz(en) später' : ''}${keyCount && !reload ? ', Einstellungen später' : ''}`);

  if (changedNotes) syncRefreshNotes(openReplaced, closedOpen, from);
  if (reload) {
    await flushAll();
    syncApplying = true;          // was die App beim Beenden noch speichert, ist keine neue Änderung
    location.reload();
    return 'neu laden';
  }
  if (manual) toast(msg.length ? `Abgeglichen – neu: ${msg.join(', ')}` : needPush ? 'Abgeglichen – deine Änderungen sind in der Cloud' : 'Alles auf dem neuesten Stand');
  return needPush ? 'hochgeladen' : 'aktuell';
}

// Ansicht auffrischen, nachdem Notizen aus der Cloud kamen
async function syncRefreshNotes(openReplaced, closedOpen, from) {
  try {
    if (openReplaced && typeof openNote === 'function') {
      const box = $('#pages'), st = box ? [box.scrollTop, box.scrollLeft] : null;
      await openNote(openReplaced);
      if (box && st) { box.scrollTop = st[0]; box.scrollLeft = st[1]; }
      toast('Diese Notiz wurde auf ' + (from || 'einem anderen Gerät') + ' geändert – neuer Stand geladen');
    } else if (closedOpen && typeof showNotesList === 'function') {
      note = null;
      toast('Diese Notiz wurde auf ' + (from || 'einem anderen Gerät') + ' gelöscht');
      showNotesList();
    }
    if ($('#notes-dialog') && $('#notes-dialog').open && typeof showNotesList === 'function') showNotesList();
    if (typeof slRender === 'function') slRender();
  } catch {}
}

// ---------- Nicht gleich alle PDF-Seiten laden (z. B. Handy): erst beim Öffnen einer Notiz ----------
(() => {
  const fetchBlob = async (ref) => {
    if (!syncOn() || !cloudReady() || !navigator.onLine) return null;
    const base = await syncBaseLoad();
    const b = base.man && (base.man.blobs || []).find((x) => x.id === ref);
    if (!b) return null;
    const data = (await cGet(b.o)).data;
    await noteDb.tx('readwrite', (s) => s.put({ id: ref, data }), 'blobs');
    return data;
  };
  const blob = noteDb.blob;
  noteDb.blob = async function (id) { const d = await blob.call(this, id); return d != null ? d : fetchBlob(id).catch(() => null); };
  const hydrate = noteDb.hydrate;
  noteDb.hydrate = async function (n) {
    const r = await hydrate.call(this, n);
    const miss = ((n && n.pages) || []).filter((p) => p && p.bg && p.bg.ref && !p.bg.data);
    if (miss.length && syncOn() && cloudReady() && navigator.onLine) {
      toast('Lädt PDF-Seiten aus der Cloud …');
      for (const p of miss) { const d = await fetchBlob(p.bg.ref).catch(() => null); if (d) p.bg = { ...p.bg, data: d }; }
    }
    return r;
  };
})();

// ---------- Anbindung an die Cloud-Sicherung ----------
// „Jetzt sichern“, die 10-Minuten-Automatik und „Trotzdem sichern“ laufen über den Abgleich
const cloudSyncBackup = cloudSync;
cloudSync = function (manual = false, force = false) {
  if (!syncOn()) return cloudSyncBackup(manual, force);
  if (force && cloud) { cloud.held = null; cloudSave(); }
  return syncRun(manual ? 'von Hand' : 'Automatik', manual, force);
};
// Einrichten auf einem weiteren Gerät: gleich abgleichen (Notizen von beiden Seiten bleiben, Einstellungen kommen aus der Cloud)
const cloudEnableBackup = cloudEnable;
cloudEnable = async function (mode, info) {
  if (info && info.snapshots && info.snapshots.length) {
    cloud = { uid: account.id, mode, on: true, auto: true, sync: true, lastFp: '', lastAt: 0, held: null, err: '' };
    cKeys = null;
    cloudSave();
    renderCloud();
    toast('Cloud verbunden – gleicht mit deinen anderen Geräten ab …');
    syncDirty = true;
    return syncRun('eingerichtet', true);
  }
  return cloudEnableBackup(mode, info);
};

// ---------- Wann abgleichen ----------
function syncTick(why) {
  if (!syncOn() || !cloudReady() || !cloud.auto || cloud.held || navigator.onLine === false || document.hidden) return;
  syncRun(why);
}
setTimeout(() => syncTick('Start'), 2500);
setInterval(() => { if (Date.now() - syncLastRun > 25000) syncTick('regelmäßig'); }, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { syncShownAt = Date.now(); setTimeout(() => syncTick('zurück in Orbit'), 400); }
  else if (syncDirty && syncOn() && cloudReady() && cloud.auto && !cloud.held) syncRun('beim Verlassen');   // geänderte Sachen noch schnell hoch
});
window.addEventListener('online', () => setTimeout(() => syncTick('wieder online'), 1500));
window.addEventListener('pageshow', (e) => { if (e.persisted) { syncShownAt = Date.now(); syncTick('zurück in Orbit'); } });

// nach einem Neustart wegen neuer Einstellungen kurz Bescheid geben
(() => {
  const a = store.get('syncApplied', null);
  if (!a) return;
  localStorage.removeItem('syncApplied');
  if (Date.now() - a.at < 60000) setTimeout(() => toast(`🔄 Neuer Stand${a.from ? ' vom ' + a.from : ''} übernommen`), 900);
})();

// ---------- Einstellungen ----------
function syncDevicesHtml(info) {
  const seen = new Map();
  for (const s of (info && info.snapshots) || []) if (s.device && !seen.has(s.device)) seen.set(s.device, s.created);
  if (!seen.size) return '';
  return [...seen].map(([d, t]) => `<span class="sync-dev">${untisEsc(d)}${d === accDevice() ? ' (dieses)' : ''} · ${cloudAgo(t)}</span>`).join('');
}
function renderSyncSettings() {
  const box = $('#cloud-settings');
  if (!box || !cloud || !cloud.on || !account || cloud.uid !== account.id) return;
  const sec = document.createElement('div');
  sec.className = 'sync-settings';
  sec.innerHTML = '<h3 class="set-title">Geräte-Abgleich</h3><div class="list-group">' +
    '<div class="row set-row"><div class="set-label"><span>Mit meinen anderen Geräten abgleichen</span><span class="muted small-text">Holt beim Öffnen und laufend den neuesten Stand, lädt Änderungen gleich hoch</span></div>' +
    `<label class="switch"><input type="checkbox" id="sync-on"${syncOn() ? ' checked' : ''}><span></span></label></div>` +
    '<div class="row set-row sync-devs-row"><div class="set-label"><span>Geräte</span><span class="muted small-text sync-devs">…</span></div></div>' +
    '</div>' +
    `<div class="sync-cats"${syncOn() ? '' : ' hidden'}><h3 class="set-title">Was abgeglichen wird (auf diesem Gerät)</h3><div class="list-group">` +
    SYNC_CATS.map((c) => `<div class="row set-row"><div class="set-label"><span>${c.label}</span>${c.hint ? `<span class="muted small-text">${c.hint}</span>` : ''}</div>` +
      `<label class="switch"><input type="checkbox" data-synccat="${c.id}"${syncCatOn(c.id) ? ' checked' : ''}><span></span></label></div>`).join('') +
    '<div class="row set-row"><div class="set-label"><span>PDF-Seiten</span><span class="muted small-text">„Beim Öffnen“ spart Platz und Daten (z. B. auf dem Handy)</span></div>' +
    `<select id="sync-pdf"><option value="now"${cloud.pdf !== 'open' ? ' selected' : ''}>Sofort laden</option><option value="open"${cloud.pdf === 'open' ? ' selected' : ''}>Beim Öffnen</option></select></div>` +
    '</div><p class="muted small-text set-note">Nie abgeglichen werden Passwörter, dein Untis-Zugang und Geräte-Eigenheiten wie Handballen-Erkennung und Finger-Einstellungen. ' +
    'Ist ein Bereich hier aus, bleibt er in der Cloud trotzdem erhalten – dieses Gerät holt ihn nur nicht.</p></div>';
  box.append(sec);
  sec.querySelector('#sync-on').addEventListener('change', (e) => {
    cloud.sync = e.target.checked;
    cloudSave();
    renderCloud();
    if (cloud.sync) { syncDirty = true; syncRun('eingeschaltet', true); }
  });
  sec.querySelectorAll('[data-synccat]').forEach((el) => el.addEventListener('change', async () => {
    cloud.cats = { ...(cloud.cats || {}), [el.dataset.synccat]: el.checked };
    cloudSave();
    if (el.checked) {
      // neu dazu: für diesen Bereich gilt der Cloud-Stand als Ausgangspunkt (Konflikt → spätere Änderung gewinnt)
      const base = await syncBaseLoad();
      if (el.dataset.synccat === 'notes') base.nb = {};
      else if (el.dataset.synccat === 'studio') base.sb = '';
      else for (const k of Object.keys(base.lb)) if (syncCatOf(k) === el.dataset.synccat) delete base.lb[k];
      await syncDb.put(syncBaseKey(), base).catch(() => {});
      syncDirty = true;
      syncRun('Bereich eingeschaltet', true);
    }
  }));
  sec.querySelector('#sync-pdf').addEventListener('change', (e) => { cloud.pdf = e.target.value; cloudSave(); });
  cloudApi('GET', '').then((info) => { const el = sec.querySelector('.sync-devs'); if (el) el.innerHTML = syncDevicesHtml(info) || 'Noch keine'; }).catch(() => {
    const el = sec.querySelector('.sync-devs');
    if (el) el.textContent = '–';
  });
}
const renderCloudBackup = renderCloud;
renderCloud = function () {
  renderCloudBackup();
  try { renderSyncSettings(); } catch (err) { console.error(err); }
  const st = $('#cloud-status');
  if (st && cloud && syncOn() && !cloudBusy) st.textContent = syncStatusText();
  const now = document.querySelector('#cloud-settings [data-cloud="now"]');
  if (now && syncOn()) now.textContent = 'Jetzt abgleichen';
  const auto = $('#cloud-auto');
  const lab = auto && auto.closest('.set-row') && auto.closest('.set-row').querySelector('.set-label');
  if (lab && syncOn()) lab.innerHTML = '<span>Automatisch</span><span class="muted small-text">Beim Öffnen, laufend und kurz nach jeder Änderung</span>';
};
function syncStatusText() {
  if (cloud.held) return '⚠️ Abgleich angehalten – tippen';
  if (cloud.err) return '⚠️ ' + cloud.err;
  if (!cloud.lastAt) return 'Noch nicht abgeglichen';
  return `✓ Abgeglichen ${cloudAgo(cloud.lastAt)}${cloud.missed ? ` · ${cloud.missed} Teil${cloud.missed > 1 ? 'e' : ''} kommt noch` : ''}${cloud.lastFrom ? ' · zuletzt neu von ' + cloud.lastFrom : ''}`;
}
const cloudStatusTextBackup = cloudStatusText;
cloudStatusText = function () { return cloud && syncOn() && !cloudBusy ? syncStatusText() : cloudStatusTextBackup(); };

// „Angehalten“-Hinweis für den Abgleich (viele Löschungen auf einmal)
const cloudDialogBackup = cloudDialog;
cloudDialog = function (mode, ctx) {
  cloudDialogBackup(mode, ctx);
  const h = cloud && cloud.held;
  if (mode !== 'held' || !h || !h.sync || !cloudDlg) return;
  const p = cloudDlg.querySelector('form > p');
  const n = h.n === 1 ? '1 Notiz' : h.n + ' Notizen';
  if (p) p.innerHTML = h.dir === 'push'
    ? `Auf diesem Gerät fehlen <b>${n}</b> (von ${h.total}), die beim letzten Abgleich noch da waren. Würde Orbit jetzt abgleichen, wären sie auch auf deinen anderen Geräten weg – deshalb wartet es auf dich.`
    : `Auf ${untisEsc(h.device || 'einem anderen Gerät')} wurden <b>${n}</b> (von ${h.total}) gelöscht. Damit nichts aus Versehen verschwindet, wartet Orbit, bevor es sie hier auch löscht.`;
  const force = cloudDlg.querySelector('[data-cforce]');
  if (force) force.textContent = h.dir === 'push' ? 'Ja, überall löschen' : 'Ja, hier auch löschen';
  const fix = cloudDlg.querySelector('[data-cgo="versions"]');
  if (fix) { fix.removeAttribute('data-cgo'); fix.dataset.csyncfix = '1'; fix.textContent = h.dir === 'push' ? 'Zurückholen' : 'Hier behalten'; }
  const t = cloudDlg.querySelector('h3');
  if (t) t.textContent = '⚠️ Abgleich angehalten';
};
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-csyncfix]');
  if (!b) return;
  if (cloudDlg) cloudDlg.close();
  if (cloud) { cloud.held = null; cloudSave(); }
  syncDirty = true;
  syncRun('zurückholen/behalten', true, false, 'restore');
});
