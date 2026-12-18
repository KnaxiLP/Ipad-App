// ---------- Dateien aus dem iPad-Teilen-Menü (Kurzbefehl „In Orbit importieren“) ----------
// Home-Bildschirm-Apps dürfen auf dem iPad nicht ins Teilen-Menü. Der Umweg: Ein Kurzbefehl schickt die
// Datei an den Orbit-Server (inbox.py), Orbit holt sie beim Öffnen ab und fragt, wohin damit.
// Einrichten: Einstellungen → „Dateien importieren (iPad)“. Der Schlüssel in der Adresse ist geheim –
// nur wer ihn kennt, kann Dateien in deinen Eingang legen oder abholen.

let inboxKey = store.get('inboxKey', '');
let inboxBusy = 0, inboxSnooze = 0, inboxLast = store.get('inboxLast', 0);
const inboxBase = () => (orbitServer || '').replace(/\/+$/, '') + '/api/inbox';
function inboxEnsureKey() {
  if (!inboxKey) {
    const a = crypto.getRandomValues(new Uint8Array(24));
    inboxKey = btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    store.set('inboxKey', inboxKey);
  }
  return inboxKey;
}
const inboxPutUrl = () => `${inboxBase()}/put?k=${inboxEnsureKey()}`;
const inboxSize = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB');
const inboxKind = (f) => (f.type === 'application/x-orbit' || /\.orbit$/i.test(f.name) ? 'orbit' : f.type === 'application/pdf' ? 'pdf' : (f.type || '').startsWith('image/') ? 'image' : f.type === 'application/x-goodnotes' || /\.goodnotes$/i.test(f.name) ? 'goodnotes' : 'other');
const INBOX_ICON = { pdf: '📄', image: '🖼️', goodnotes: '📓', orbit: '🪐', other: '📦' };

async function inboxFetch(path, opts, ms) {
  // Zeitlimit: Eine Anfrage, die hängt (z. B. weil iPadOS Orbit beim Wechsel in den Kurzbefehl angehalten hat),
  // darf das Nachsehen nicht minutenlang blockieren
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), ms || 12e3);
  let r;
  try { r = await fetch(inboxBase() + path, { cache: 'no-store', signal: ac.signal, ...opts }); }
  finally { clearTimeout(tm); }
  if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch {} const e = new Error(m || 'HTTP ' + r.status); e.status = r.status; throw e; }
  return r;
}

// ---- nachsehen, ob etwas angekommen ist ----
// Ein anderer offener Dialog (Einstellungen o. Ä.) verschiebt die Frage nur, bis er zu ist – die Notiz-Bibliothek nicht.
// „Später“ gilt nur für die Dateien, die gerade da waren; neue Dateien werden sofort gemeldet.
let inboxSnoozed = new Set(), inboxWaiting = false, inboxSeq = 0;
const inboxBlocker = () => [...document.querySelectorAll('dialog[open]')].find((d) => d.id !== 'notes-dialog' && d.id !== 'inbox-dialog');
async function inboxCheck(force, why) {
  if (!inboxKey || !orbitServer || document.hidden || !navigator.onLine) return;
  if (inboxBusy && Date.now() - inboxBusy < 15e3) return;
  if (!force && inboxBlocker()) { inboxWaiting = true; return; }
  const seq = ++inboxSeq;
  inboxBusy = Date.now();
  const t0 = performance.now();
  try {
    const { files } = await (await inboxFetch(`/list?k=${encodeURIComponent(inboxKey)}`)).json();
    if (seq !== inboxSeq) return;
    const all = files || [];
    if (window.dbgLog && (all.length || why)) dbgLog('NETZ', `Eingang (${why || 'Intervall'}): ${all.length} Datei(en), ${Math.round(performance.now() - t0)} ms`);
    const fresh = all.filter((f) => !inboxSnoozed.has(f.id) || Date.now() >= inboxSnooze);
    if (all.length) {
      inboxLast = Math.max(inboxLast, ...all.map((f) => f.at || 0));
      store.set('inboxLast', inboxLast);
    }
    if (fresh.length && (force || !inboxDlg || !inboxDlg.open)) {      // offenen Eingangs-Dialog nicht mitten im Antippen neu bauen
      if (!force && inboxBlocker()) inboxWaiting = true;
      else inboxShow(all);
    }
    inboxStatus('ok');
  } catch (err) {
    if (seq !== inboxSeq) return;
    if (window.dbgLog) dbgLog('NETZ', `Eingang (${why || 'Intervall'}): Fehler ${err.status || err.name || ''} nach ${Math.round(performance.now() - t0)} ms`);
    inboxStatus(err.status === 501 || err.status === 404 ? 'old' : 'off');
  } finally {
    if (seq === inboxSeq) inboxBusy = 0;
  }
}

// ---- Dialog: was soll mit der Datei passieren? ----
let inboxDlg = null;
function inboxShow(files) {
  if (!inboxDlg) {
    inboxDlg = document.createElement('dialog');
    inboxDlg.id = 'inbox-dialog';
    document.body.append(inboxDlg);
  }
  const target = typeof note !== 'undefined' && note && !note.kind ? note : null;
  const tname = target ? (noteName(target).length > 22 ? noteName(target).slice(0, 21) + '…' : noteName(target)) : '';
  inboxDlg.innerHTML = `<h3>📥 ${files.length === 1 ? 'Eine Datei' : files.length + ' Dateien'} aus dem Teilen-Menü</h3><div class="ib-list"></div>` +
    '<div class="dlg-actions"><span class="spacer"></span><button type="button" class="btn" data-later>Später</button></div>';
  const list = inboxDlg.querySelector('.ib-list');
  for (const f of files) {
    const kind = inboxKind(f);
    const row = document.createElement('div');
    row.className = 'ib-row';
    row.innerHTML = `<span class="ib-ico">${INBOX_ICON[kind]}</span><span class="ib-t"><b></b><small></small></span><span class="ib-btns"></span>`;
    row.querySelector('b').textContent = f.name;
    row.querySelector('small').textContent = `${inboxSize(f.size)} · ${new Date(f.at).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    const btns = row.querySelector('.ib-btns');
    const btn = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small ' + cls;
      b.textContent = label;
      b.addEventListener('click', () => fn(row, b));
      btns.append(b);
    };
    if (kind === 'other') {
      row.querySelector('small').textContent += ' · dieses Format kann Orbit nicht öffnen';
    } else {
      btn('Neue Notiz', 'primary', (r, b) => inboxImport(f, 'new', r, b));
      if (target && kind !== 'goodnotes' && kind !== 'orbit') btn(kind === 'pdf' ? `Seiten in „${tname}“` : `Als Seite in „${tname}“`, '', (r, b) => inboxImport(f, 'into', r, b));
      if (target && kind === 'image') btn('Als Bild auf die Seite', '', (r, b) => inboxImport(f, 'element', r, b));
    }
    btn('Verwerfen', 'link danger-text', async (r) => { await inboxDelete(f); inboxDone(r); });
    list.append(row);
  }
  inboxDlg.querySelector('[data-later]').addEventListener('click', () => { files.forEach((f) => inboxSnoozed.add(f.id)); inboxSnooze = Date.now() + 10 * 60e3; inboxDlg.close(); });
  if (!inboxDlg.open) inboxDlg.showModal();
}
function inboxDone(row) {
  row.remove();
  if (inboxDlg && !inboxDlg.querySelector('.ib-row')) inboxDlg.close();
}
async function inboxDelete(f) {
  try { await inboxFetch(`/del?k=${encodeURIComponent(inboxKey)}&id=${encodeURIComponent(f.id)}`, { method: 'DELETE' }); } catch {}
}
async function inboxImport(f, mode, row, b) {
  const old = b.textContent;
  b.disabled = true;
  b.textContent = 'Lädt …';
  try {
    const blob = await (await inboxFetch(`/get?k=${encodeURIComponent(inboxKey)}&id=${encodeURIComponent(f.id)}`, {}, 15 * 60e3)).blob();
    const file = new File([blob], f.name, { type: f.type });
    const kind = inboxKind(f);
    inboxDlg.close();
    if (document.body.dataset.view !== 'notes') showView('notes');
    if ($('#notes-dialog') && $('#notes-dialog').open) $('#notes-dialog').close();
    if (kind === 'orbit') await pkImportFile(file);
    else if (kind === 'goodnotes') await importGoodnotes(file, true);
    else if (kind === 'pdf') await (mode === 'new' ? importPdf(file) : insertPdfPages(file));
    else if (kind === 'image') {
      if (mode === 'new') {
        await createNote(note && note.folder);
        await importImage(file);                 // erst das Bild (die leere Notiz wird ersetzt), dann der Titel
        note.title = f.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40);
        $('#note-title').value = note.title;
        saveNote();
      }
      else if (mode === 'element') await insertImageElement(file);
      else await importImage(file);
    }
    await inboxDelete(f);
    row.remove();
    // weitere Dateien? dann gleich wieder fragen
    setTimeout(() => inboxCheck(true), 600);
  } catch (err) {
    console.error(err);
    b.disabled = false;
    b.textContent = old;
    toast('Import hat nicht geklappt' + (err.message ? ` (${err.message})` : ''));
    if (inboxDlg && !inboxDlg.open) inboxDlg.showModal();
  }
}

// wann nachsehen: beim Start, wenn Orbit wieder in den Vordergrund kommt (mehrmals kurz hintereinander –
// der Kurzbefehl kann noch beim Hochladen sein), sobald ein Dialog zugeht, und alle 10 s solange offen
function inboxBurst(why) {
  inboxSeq++;                    // eine vor dem Wechsel angefangene, hängende Anfrage zählt nicht mehr
  inboxBusy = 0;
  for (const ms of [300, 2500, 6000, 12000]) setTimeout(() => inboxCheck(false, why), ms);
}
setTimeout(() => inboxCheck(false, 'Start'), 1500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) inboxBurst('zurück in Orbit'); });
window.addEventListener('pageshow', (e) => { if (e.persisted) inboxBurst('zurück in Orbit'); });
window.addEventListener('focus', () => inboxCheck(false, 'Fokus'));
document.addEventListener('close', (e) => {
  if (e.target.id === 'inbox-dialog' || !inboxWaiting) return;
  inboxWaiting = false;
  setTimeout(() => inboxCheck(false, 'Dialog zu'), 250);
}, true);
setInterval(() => inboxCheck(), 10e3);

// ---------- Einrichtung (Einstellungen → Dateien importieren) ----------
let inboxState = '';
function inboxStatus(s) {
  inboxState = s;
  const el = document.getElementById('ib-status');
  if (!el) return;
  el.className = 'ib-status ' + s;
  el.textContent = s === 'ok' ? (inboxLast ? `✓ Verbunden – zuletzt angekommen: ${new Date(inboxLast).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '✓ Server bereit – warte auf die erste Datei')
    : s === 'old' ? '⚠︎ Der Server kennt den Datei-Eingang noch nicht – er braucht das Update (inbox.py).'
      : s === 'off' ? '⚠︎ Server gerade nicht erreichbar' : 'Prüfe …';
}
function renderInboxSettings() {
  const box = document.getElementById('inbox-settings');
  if (!box) return;
  if (!orbitServer) { box.innerHTML = '<div class="card"><p>Dafür braucht Orbit einen Server (Einstellungen → Klasse → Server).</p></div>'; return; }
  const url = inboxPutUrl();
  let host = 'deinen Server';
  try { host = new URL(orbitServer).host; } catch {}
  const copyBtn = (id, text) => `<button type="button" class="btn small" data-copy="${id}">${text}</button>`;
  box.innerHTML = '<div class="card ib-intro"><p><b>So bekommst du im Teilen-Menü „In Orbit importieren“</b> – zum Beispiel in der Dateien-App, in Safari, Mail oder Fotos. Einmal einrichten (≈ 3 Minuten), danach: <b>Teilen → In Orbit importieren → Orbit öffnen</b>.</p>' +
    '<p id="ib-status" class="ib-status">Prüfe …</p></div>' +
    '<h3 class="set-title">Deine persönliche Adresse</h3>' +
    `<div class="card ib-url"><code id="ib-url"></code><div class="ib-url-btns">${copyBtn('url', '📋 Adresse kopieren')}<button type="button" class="btn small primary" id="ib-open">Kurzbefehle-App öffnen</button></div>` +
    '<p class="muted small-text">Geheim halten – wer diese Adresse hat, kann dir Dateien schicken.</p></div>' +
    '<h3 class="set-title">Kurzbefehl einrichten</h3><ol class="ib-steps">' +
    '<li><b>Kurzbefehle-App öffnen</b> (Knopf oben) → oben rechts auf <b>＋</b> tippen.</li>' +
    '<li>Oben auf den Namen tippen → <b>Umbenennen</b> → <b>In Orbit importieren</b>.</li>' +
    '<li>Rechts oben auf <b>ⓘ</b> → <b>Im Share-Sheet anzeigen</b> einschalten.<br><span class="muted">Oben steht jetzt „<b>Apps und 18 weitere</b> von Share-Sheet erhalten“. Auf das blaue „Apps und 18 weitere“ tippen → <b>Alle abwählen</b> → nur <b>Bilder</b>, <b>PDFs</b> und <b>Dateien</b> anhaken.</span></li>' +
    '<li>In der Suche <b>„Inhalte von URL“</b> eingeben → <b>Inhalte von URL abrufen</b> antippen <span class="muted">(grünes Symbol mit Pfeil nach unten – <b>nicht</b> „Inhalte der Webseite abrufen“ mit Safari-Symbol, die hat keine Einstellungen)</span>.</li>' +
    `<li>In der Aktion auf das blaue <b>URL</b> tippen und die Adresse einfügen ${copyBtn('url', '📋 kopieren')}</li>` +
    '<li>In der Aktion rechts auf den kleinen <b>Pfeil ›</b> bzw. <b>„Mehr anzeigen“</b> tippen:<ul><li><b>Methode</b> → <b>POST</b></li><li><b>Haupttext anfordern</b> (bzw. „Anfragetext“) → <b>Datei</b></li><li>bei <b>Datei</b> tippen → <b>Kurzbefehleingabe</b> wählen</li></ul></li>' +
    '<li><i>(Empfohlen)</i> Damit sich Orbit danach gleich öffnet: noch eine Aktion <b>URL öffnen</b> hinzufügen und als URL <code>webapp://knaxilp.github.io/Ipad-App/</code> eintragen. <span class="muted">Geht nur, wenn Orbit auf dem Home-Bildschirm ist. Alternativ: <b>Mitteilung anzeigen</b> mit „In Orbit bereit ✓“.</span></li>' +
    '<li><b>Fertig</b> tippen. Ausprobieren: in der Dateien-App eine PDF lange drücken → <b>Teilen</b> → <b>In Orbit importieren</b> – Orbit öffnet sich und fragt, was mit der Datei passieren soll.</li>' +
    `<li><b>Wichtig – „Immer erlauben“:</b> Beim ersten Ausprobieren fragt iPadOS, ob der Kurzbefehl auf <b>${host}</b> zugreifen darf. <span class="muted">Nimm <b>„Immer erlauben“</b>, nicht „Einmal erlauben“. Sonst kommt die Frage jedes Mal wieder, und aus dem Teilen-Menü sieht man sie oft nicht: Der Kurzbefehl wartet dann unsichtbar, und die Datei kommt erst an, wenn du die Kurzbefehle-App öffnest.</span></li></ol>` +
    `<details class="ib-more"><summary>Datei kommt nicht oder erst nach Minuten an?</summary><p>Fast immer wartet der Kurzbefehl auf die Erlaubnis für <b>${host}</b>. Öffne die <b>Kurzbefehle-App</b>: Steht dort eine Frage, wähle <b>„Immer erlauben“</b>. Falls schon einmal „Einmal erlauben“ gewählt wurde: Kurzbefehl lange drücken → <b>Details</b> (ⓘ) → <b>Datenschutz</b> → zurücksetzen, dann einmal aus der Kurzbefehle-App starten und <b>„Immer erlauben“</b> nehmen. Danach kommt die Datei sofort an.</p></details>` +
    '<details class="ib-more"><summary>Tipp: Dateinamen mitschicken</summary><p>Ohne Namen heißt die Datei „Geteilt 11.12. 09:41“. Wer den echten Namen will: in Schritt 5 hinter die Adresse noch <code>&amp;name=</code> schreiben, dann über der Tastatur <b>Kurzbefehleingabe</b> einfügen, sie antippen und <b>Name</b> wählen.</p></details>' +
    '<div class="ib-actions"><button type="button" class="btn small" id="ib-test">Verbindung testen</button><button type="button" class="btn small link danger-text" id="ib-newkey">Neue Adresse erstellen</button></div>' +
    '<p class="muted small-text set-note">Die Datei liegt nur kurz auf deinem Server: Orbit löscht sie nach dem Import, sonst verschwindet sie nach 48 Stunden. Bis 150 MB pro Datei. Auf dem Surface brauchst du das nicht – dort einfach „… → PDF oder Bild als Seiten“.</p>';
  box.querySelector('#ib-url').textContent = url;
  box.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); toast('Adresse kopiert – im Kurzbefehl bei „URL“ einfügen'); }
    catch { prompt('Adresse kopieren:', url); }
  }));
  box.querySelector('#ib-open').addEventListener('click', () => { location.href = 'shortcuts://create-shortcut'; });
  box.querySelector('#ib-test').addEventListener('click', inboxTest);
  box.querySelector('#ib-newkey').addEventListener('click', () => {
    if (!confirm('Neue Adresse erstellen? Die alte funktioniert dann nicht mehr – im Kurzbefehl musst du die neue einfügen.')) return;
    inboxKey = '';
    store.set('inboxKey', '');
    inboxEnsureKey();
    renderInboxSettings();
  });
  inboxStatus(inboxState || '');
  inboxCheck(true);
}
// Test: eine kleine PDF genau so hochladen, wie es der Kurzbefehl tut – dann erscheint der Import-Dialog
async function inboxTest() {
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 66>>stream\nBT /F1 36 Tf 120 700 Td (Orbit-Test: es klappt!) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
  try {
    await inboxFetch(`/put?k=${encodeURIComponent(inboxEnsureKey())}&name=${encodeURIComponent('Orbit-Test.pdf')}`, { method: 'POST', body: new Blob([pdf], { type: 'application/pdf' }) });
    toast('Test-Datei liegt auf dem Server – gleich erscheint der Import');
    inboxSnooze = 0;
    setTimeout(() => inboxCheck(true), 400);
  } catch (err) {
    inboxStatus(err.status === 501 || err.status === 404 ? 'old' : 'off');
    toast('Test fehlgeschlagen' + (err.message ? `: ${err.message}` : ''));
  }
}
// die Seite (und damit der Schlüssel) entsteht erst, wenn man sie öffnet – settings.js ruft das auf
