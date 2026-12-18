// ---------- Orbit-Pakete: .orbit-Dateien und Weitergeben per Code ----------
// .orbit = eine oder mehrere Notizen mit allem, was dazugehört (PDF-Seiten, Bilder, Ordnername) in einer Datei:
// gzip(JSON) mit { format: 'orbit', v: 1, notes, blobs, folder, from }. Lässt sich per AirDrop, Mail usw.
// verschicken und in Orbit wieder öffnen (Bibliothek → Neu → Orbit-Datei öffnen, oder Datei importieren).
//
// Per Code (über den Orbit-Server): einmal, mehrmals oder dauerhaft (Empfänger bekommen neue Versionen).
// Absicherung nach Wahl: keine, 2-stelliger Bestätigungscode oder „ich bestätige jede Anfrage“.
// Ende-zu-Ende: Der Code wird auf dem Gerät zu Kennung + Schlüssel (PBKDF2); der Server sieht nur die Kennung
// und verschlüsselte Bytes – keinen Titel, keinen Inhalt, keinen Namen.

const PK_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PK_ITER = 150000;
const PK_DAYS = [[1, '1 Tag'], [7, '7 Tage'], [30, '30 Tage']];
let pkOwn = store.get('pkOwn', []);                  // eigene Freigaben (mit Absender-Schlüssel – bleibt auf dem Gerät)
const pkSaveOwn = () => store.set('pkOwn', pkOwn);
const pkEsc = (s) => (typeof untisEsc === 'function' ? untisEsc(s) : String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));
const pkSize = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB');
const pkNorm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const pkFmt = (c) => c.slice(0, 4) + '-' + c.slice(4);
const pkLink = (c) => `${appBase()}?pkg=${pkFmt(c)}`;
const pkB64 = (u8) => bytesToB64(u8), pkUnB64 = (s) => b64ToBytes(s);
function pkNewCode() { return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => PK_ALPHA[b & 31]).join(''); }
function pkToken() { return [...crypto.getRandomValues(new Uint8Array(24))].map((b) => PK_ALPHA[b & 31]).join('').toLowerCase() + 'x'; }
// Code aus Text holen: „ABCD-EFGH“, ein Link mit ?pkg=…, oder genau 8 Zeichen
function pkCodeIn(t) {
  t = String(t || '').trim();
  try { const u = new URL(t.match(/https?:\/\/\S+/)?.[0] || t); if (u.searchParams.get('pkg')) return pkNorm(u.searchParams.get('pkg')).slice(0, 8) || null; } catch {}
  const m = t.toUpperCase().match(/\b([A-HJ-NP-Z2-9]{4})-([A-HJ-NP-Z2-9]{4})\b/);
  if (m) return m[1] + m[2];
  const n = pkNorm(t);
  return n.length === 8 && [...n].every((c) => PK_ALPHA.includes(c)) ? n : null;
}

// ---------- Schlüssel aus dem Code ----------
const pkKeys = new Map();
async function pkDerive(code) {
  if (pkKeys.has(code)) return pkKeys.get(code);
  const base = await crypto.subtle.importKey('raw', cTE.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: cTE.encode('orbit-paket-v1'), iterations: PK_ITER }, base, 384));
  const k = { id: cHex(bits.subarray(0, 16)), key: await crypto.subtle.importKey('raw', bits.subarray(16, 48), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  pkKeys.set(code, k);
  return k;
}
async function pkSealMeta(key, obj) { return pkB64(await cSeal(key, cTE.encode(JSON.stringify(obj)))); }
async function pkOpenMeta(key, b64) { try { return JSON.parse(cTD.decode(await cOpen(key, pkUnB64(b64)))); } catch { return null; } }

// ---------- Server ----------
async function pkApi(method, path, { json, raw, owner, bytes } = {}) {
  if (!orbitServer) throw new Error('Dafür braucht Orbit den Orbit-Server (Einstellungen)');
  let res;
  try {
    res = await fetch(orbitServer.replace(/\/+$/, '') + '/api/pkg' + path, {
      method, cache: 'no-store',
      headers: { ...(json ? { 'Content-Type': 'application/json' } : raw ? { 'Content-Type': 'application/octet-stream' } : {}), ...(owner ? { 'X-Orbit-Owner': owner } : {}) },
      body: json ? JSON.stringify(json) : raw || undefined
    });
  } catch { throw new Error(navigator.onLine === false ? 'Kein Internet' : 'Server nicht erreichbar'); }
  if (res.ok && bytes) return { data: new Uint8Array(await res.arrayBuffer()), ver: +res.headers.get('X-Orbit-Ver') || 0, member: res.headers.get('X-Orbit-Member') || '' };
  let d = {};
  try { d = await res.json(); } catch {}
  if (!res.ok) {
    const e = new Error(res.status === 501 || (res.status === 404 && !d.error) ? 'Der Server kann das noch nicht (Update nötig)' : d.error || 'Fehler ' + res.status);
    e.status = res.status;
    e.data = d;
    throw e;
  }
  return d;
}

// ---------- .orbit packen / auspacken ----------
const PK_STRIP = ['live', 'shared', 'pkg', 'folder'];
async function pkPack(list, folderName) {
  if (typeof flushNoteSave === 'function') { try { await flushNoteSave(); } catch {} }
  const all = await noteDb.all();
  const notes = [], blobs = {};
  for (const want of list) {
    const n = all.find((x) => x.id === want.id) || want;
    const c = JSON.parse(JSON.stringify(n, cRep), cRev);
    for (const k of PK_STRIP) delete c[k];
    for (const pg of c.pages || []) {
      if (!pg || !pg.bg) continue;
      if (pg.bg.data) { delete pg.bg.data; }
      if (pg.bg.ref && !blobs[pg.bg.ref]) { const d = await noteDb.blob(pg.bg.ref); if (d) blobs[pg.bg.ref] = d; }
    }
    notes.push(c);
  }
  const doc = { format: 'orbit', v: 1, app: 'Orbit', created: new Date().toISOString(), from: (typeof orbitMe !== 'undefined' && orbitMe.name) || '', folder: folderName || '', notes, blobs };
  return cGzip(cTE.encode(JSON.stringify(doc, cRep)), true);
}
// Freigabe-Paket? → { kind, id, t, role } (sonst null)
async function pkLinkUnpack(u8) {
  try {
    const d = JSON.parse(cTD.decode(u8[0] === 0x1f && u8[1] === 0x8b ? await cGzip(u8, false) : u8));
    if (d && d.format === 'orbit-link' && (d.kind === 'live' || d.kind === 'doc') && typeof d.id === 'string' && typeof d.t === 'string') return { kind: d.kind, id: d.id, t: d.t, role: d.role };
  } catch {}
  return null;
}
async function pkUnpack(u8) {
  let doc;
  try { doc = JSON.parse(cTD.decode(u8[0] === 0x1f && u8[1] === 0x8b ? await cGzip(u8, false) : u8), cRev); } catch { throw new Error('Das ist keine gültige Orbit-Datei'); }
  if (!doc || doc.format !== 'orbit' || !Array.isArray(doc.notes)) throw new Error('Das ist keine gültige Orbit-Datei');
  if (doc.v > 1) throw new Error('Diese Orbit-Datei ist neuer als deine App – bitte Orbit aktualisieren');
  return doc;
}
// in die Bibliothek übernehmen: neue IDs (nichts wird überschrieben), Bilder dazu, ggf. Ordner
async function pkImport(doc, extra) {
  const ids = [];
  let folderId = '';
  if (doc.folder && typeof folders !== 'undefined') {
    const name = String(doc.folder).slice(0, 40);
    let f = folders.find((x) => x.name === name);
    if (!f) { f = { id: 'f' + Date.now().toString(36), name }; folders.push(f); saveFolders(); }
    folderId = f.id;
  }
  for (const [ref, data] of Object.entries(doc.blobs || {})) {
    if (data instanceof Uint8Array && /^[\w-]{1,80}$/.test(ref)) await noteDb.tx('readwrite', (s) => s.put({ id: ref, data }), 'blobs');
  }
  let i = 0;
  for (const src of doc.notes) {
    if (!src || !Array.isArray(src.pages)) continue;
    const n = { ...src };
    for (const k of PK_STRIP) delete n[k];
    n.id = Date.now().toString(36) + (i++).toString(36) + Math.random().toString(36).slice(2, 5);
    if (typeof docSafe === 'function') {
      n.title = docSafe(String(n.title || '')).slice(0, 120);
      if ((n.kind === 'kmap' || n.kind === 'cmp') && n[n.kind]) n[n.kind] = docSafe(n[n.kind]);
    }
    if (folderId) n.folder = folderId;
    n.created = Date.now();
    n.updated = Date.now();
    if (extra) n.pkg = { ...extra, src: src.id, at: n.updated };
    await noteDb.put(n);
    ids.push(n.id);
  }
  return ids;
}
async function pkOpenImported(ids, msg) {
  if (!ids.length) return toast('In der Datei war keine Notiz');
  const all = await noteDb.all();
  const first = all.find((n) => n.id === ids[0]);
  if ($('#notes-dialog') && $('#notes-dialog').open) $('#notes-dialog').close();
  showView('notes');
  if (first) await openNote(first);
  toast(msg || (ids.length === 1 ? `„${noteName(first)}“ übernommen` : `${ids.length} Notizen übernommen`));
}
async function pkImportFile(file) {
  try {
    const doc = await pkUnpack(new Uint8Array(await file.arrayBuffer()));
    const ids = await pkImport(doc);
    await pkOpenImported(ids, ids.length > 1 ? `${ids.length} Notizen${doc.from ? ' von ' + doc.from : ''} übernommen` : null);
  } catch (err) { toast(err.message || 'Datei nicht lesbar'); }
}
const pkFileName = (title) => ((title || 'Notiz').replace(/[^\wäöüÄÖÜß -]/g, '').trim() || 'Notiz') + '.orbit';

// ---------- Teilen-Fenster ----------
let pkCtx = null;
function pkDialog(list, label, folderName) {
  list = (list || []).filter(Boolean);
  if (!list.length) return toast('Nichts zum Verschicken');
  pkCtx = { list, label, folderName: folderName || '', kind: 'once', uses: 3, mode: 'none', days: 7, auto: true, made: null };
  let dlg = $('#pk-dlg');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'pk-dlg';
    dlg.className = 'pk-dlg';
    document.body.append(dlg);
    dlg.addEventListener('click', pkClick);
    dlg.addEventListener('change', pkChange);
  }
  pkRender();
  if (!dlg.open) dlg.showModal();
}
// Freigabe per Code: statt einer Kopie steckt im Paket der Zugang (Ansehen/Mitschreiben) zur Live-Notiz bzw. zum Diagramm
function pkLinkOf(n, role) {
  if (n && n.live && n.live.role === 'owner' && n.live.links && n.live.links[role]) return { kind: 'live', id: n.live.id, t: n.live.links[role], role };
  if (n && n.shared && n.shared.role === 'owner' && n.shared.links && n.shared.links[role]) return { kind: 'doc', id: n.shared.id, t: n.shared.links[role], role };
  return null;
}
function pkFreigabe(n, role) {
  const link = pkLinkOf(n, role);
  if (!link) return toast('Den Link gibt es nur auf dem Gerät, das freigegeben hat');
  pkDialog([n], noteName(n));
  Object.assign(pkCtx, { link, noteId: n.id });
  pkRender();
}
const pkRoleTxt = (r) => (r === 'edit' ? '✏️ Mitschreiben' : '👁 Ansehen');
function pkRender() {
  const c = pkCtx, dlg = $('#pk-dlg');
  const seg = (name, opts, val) => `<div class="pk-seg" role="radiogroup">${opts.map(([v, t, s]) => `<label class="pk-opt${String(v) === String(val) ? ' on' : ''}"><input type="radio" name="${name}" value="${v}"${String(v) === String(val) ? ' checked' : ''}><b>${t}</b>${s ? `<small>${s}</small>` : ''}</label>`).join('')}</div>`;
  let h = c.link ? `<h3>„${pkEsc(c.label)}“ freigeben – per Code</h3><p class="muted small-text">Wer den Code eingibt, bekommt Zugang zum <b>${pkRoleTxt(c.link.role)}</b> – live, wie mit dem Link.</p>`
    : `<h3>„${pkEsc(c.label)}“ verschicken</h3>`;
  if (c.made) {
    const m = c.made;
    h += '<div class="pk-made"><span class="muted small-text">Code</span>' +
      `<div class="pk-code">${pkFmt(m.code)}</div>` +
      (m.mode === 'pin' ? `<div class="pk-pin"><span class="muted small-text">Bestätigungscode – nur der richtigen Person sagen</span><b>${m.pin}</b></div>` : '') +
      `<p class="muted small-text">${m.link ? pkRoleTxt(m.role) + ' · ' : ''}${m.kind === 'once' ? (m.link ? 'für eine Person' : 'Einmal abholbar') : m.kind === 'multi' ? `${m.uses}× ${m.link ? 'nutzbar' : 'abholbar'}` : m.link ? 'Dauerhaft – wie ein Klassen-Code' : 'Dauerhaft – Änderungen kommen bei allen an'}` +
      `${m.mode === 'ask' ? ' · du bestätigst jede Anfrage' : ''}${m.kind !== 'perm' ? ` · gültig ${m.days === 1 ? '1 Tag' : m.days + ' Tage'}` : ''}</p>` +
      '<div class="pk-actions"><button type="button" class="btn primary" data-pk="send">Senden</button><button type="button" class="btn" data-pk="copy">Code kopieren</button><button type="button" class="btn" data-pk="copylink">Link kopieren</button></div>' +
      '<p class="muted small-text">Empfangen: Notizen → <b>🔗 Link einfügen</b> bzw. <b>＋ Neu → Mit Code empfangen</b>, oder den Link öffnen.</p></div>';
  } else {
    if (!c.link) h += '<h4 class="pk-h">Als Datei</h4><div class="pk-file"><p class="muted small-text">Eine <b>.orbit</b>-Datei mit allen Seiten, PDFs und Bildern – per AirDrop, Mail, Nachrichten … Wer Orbit hat, öffnet sie mit „Datei importieren“.</p>' +
      '<button type="button" class="btn" data-pk="file">.orbit-Datei teilen</button></div>' +
      '<h4 class="pk-h">Per Code</h4>';
    h += '<span class="pk-l">Wie oft?</span>' + seg('kind', c.link
        ? [['once', 'Einmal', 'für genau eine Person'], ['multi', 'Mehrmals', 'z. B. für eine Gruppe'], ['perm', 'Dauerhaft', 'wie ein Klassen-Code']]
        : [['once', 'Einmal', 'danach ist der Code weg'], ['multi', 'Mehrmals', 'z. B. für eine Gruppe'], ['perm', 'Dauerhaft', 'wie ein Klassen-Code, mit Updates']], c.kind) +
      (c.kind === 'multi' ? `<label class="pk-row">Wie viele Personen? <input type="number" name="uses" min="2" max="100" value="${c.uses}"></label>` : '') +
      (c.kind === 'perm' && !c.link ? `<label class="pk-row snk-toggle"><input type="checkbox" name="auto"${c.auto ? ' checked' : ''}> Meine Änderungen automatisch nachliefern</label>` : '') +
      '<span class="pk-l">Absicherung</span>' + seg('mode', [['none', 'Keine', 'Code reicht'], ['pin', 'Bestätigungscode', '2 Ziffern, die du sagst'], ['ask', 'Ich bestätige', 'du erlaubst jede Anfrage']], c.mode) +
      (c.kind !== 'perm' ? '<span class="pk-l">Gültig</span>' + seg('days', PK_DAYS.map(([d, t]) => [d, t]), c.days) : '') +
      '<p class="pk-status muted small-text" hidden></p>' +
      `<button type="button" class="btn primary pk-go" data-pk="make"${orbitServer ? '' : ' disabled'}>Code erstellen</button>` +
      (orbitServer ? '' : '<p class="muted small-text">Für Codes braucht Orbit den Orbit-Server (Einstellungen → Klasse).</p>');
  }
  const mine = pkOwn.filter((o) => !o.gone);
  if (mine.length) h += `<button type="button" class="btn link pk-mine" data-pk="mine">Meine Freigaben (${mine.length}) ›</button>`;
  dlg.innerHTML = h + '<div class="dlg-actions"><span class="spacer"></span><button type="button" class="btn" data-pk="close">Fertig</button></div>';
}
function pkChange(e) {
  const t = e.target;
  if (!pkCtx || pkCtx.made) return;
  if (t.name === 'kind' || t.name === 'mode') { pkCtx[t.name] = t.value; pkRender(); }
  else if (t.name === 'days') { pkCtx.days = +t.value; pkRender(); }
  else if (t.name === 'uses') pkCtx.uses = Math.max(2, Math.min(100, +t.value || 2));
  else if (t.name === 'auto') pkCtx.auto = t.checked;
}
function pkStatus(t) { const p = $('#pk-dlg .pk-status'); if (p) { p.textContent = t; p.hidden = !t; } }
async function pkClick(e) {
  const b = e.target.closest('[data-pk]');
  if (!b) return;
  const c = pkCtx, dlg = $('#pk-dlg');
  try {
    switch (b.dataset.pk) {
      case 'close': return dlg.close();
      case 'mine': dlg.close(); return pkMine();
      case 'file': {
        b.disabled = true;
        const u8 = await pkPack(c.list, c.folderName);
        shareFiles([new File([u8], pkFileName(c.label), { type: 'application/x-orbit' })], c.label);
        b.disabled = false;
        return;
      }
      case 'make': {
        b.disabled = true;
        await pkMake(c);
        b.disabled = false;
        return;
      }
      case 'send': {
        const m = c.made, url = pkLink(m.code);
        const txt = `${m.link ? (m.role === 'edit' ? 'Zum Mitschreiben' : 'Zum Ansehen') + ': ' : ''}„${c.label}“ ${m.link ? 'in' : 'für dich in'} Orbit – Code ${pkFmt(m.code)}${m.mode === 'pin' ? ' (den Bestätigungscode sage ich dir)' : ''}:`;
        if (navigator.share) return navigator.share({ text: txt, url }).catch(() => {});
        await navigator.clipboard.writeText(`${txt} ${url}`).catch(() => prompt('Kopieren:', `${txt} ${url}`));
        return toast('Kopiert');
      }
      case 'copy': return navigator.clipboard.writeText(pkFmt(c.made.code)).then(() => toast('Code kopiert'), () => prompt('Code:', pkFmt(c.made.code)));
      case 'copylink': return navigator.clipboard.writeText(pkLink(c.made.code)).then(() => toast('Link kopiert'), () => prompt('Link:', pkLink(c.made.code)));
    }
  } catch (err) { b.disabled = false; pkStatus(err.message || 'Fehler'); }
}
const pkLinkPack = (link, title) => cGzip(cTE.encode(JSON.stringify({ format: 'orbit-link', v: 1, ...link, title })), true);
async function pkMake(c) {
  pkStatus('Packt …');
  const u8 = c.link ? await pkLinkPack(c.link, c.label) : await pkPack(c.list, c.folderName);
  if (u8.length > 150 * 1024 * 1024) throw new Error(`Zu groß (${pkSize(u8.length)}, höchstens 150 MB)`);
  pkStatus('Verschlüsselt …');
  let code, k;
  for (let i = 0; i < 3; i++) {
    code = pkNewCode();
    k = await pkDerive(code);
    const o = pkToken();
    const pin = c.mode === 'pin' ? String(10 + (crypto.getRandomValues(new Uint8Array(1))[0] % 90)) : '';
    const meta = await pkSealMeta(k.key, { title: c.label, count: c.list.length, from: (typeof orbitMe !== 'undefined' && orbitMe.name) || '', size: u8.length, folder: c.folderName || '', ...(c.link ? { link: c.link.role, lkind: c.link.kind } : {}) });
    try {
      await pkApi('POST', '/' + k.id, { owner: o, json: { kind: c.kind, uses: c.kind === 'multi' ? c.uses : undefined, mode: c.mode, pin, days: c.days, meta } });
    } catch (err) { if (err.status === 409) continue; throw err; }
    pkStatus(`Lädt hoch … ${pkSize(u8.length)}`);
    const r = await pkApi('PUT', `/${k.id}/data`, { owner: o, raw: await cSeal(k.key, u8) });
    const entry = { id: k.id, code, o, kind: c.kind, mode: c.mode, pin, uses: c.uses, days: c.days, title: c.label, noteIds: c.list.map((n) => n.id),
      folder: c.folderName || '', auto: c.kind === 'perm' && c.auto && !c.link, ver: r.ver, created: Date.now(), stats: null,
      ...(c.link ? { link: true, role: c.link.role, lkind: c.link.kind, noteId: c.noteId, t: c.link.t } : {}) };
    pkOwn.unshift(entry);
    pkSaveOwn();
    c.made = entry;
    pkStatus('');
    pkRender();
    pkPollSoon();
    return;
  }
  throw new Error('Kein freier Code gefunden – bitte nochmal');
}

// ---------- Meine Freigaben ----------
async function pkRefreshOwn() {
  const live = pkOwn.filter((o) => !o.gone);
  if (!live.length || !orbitServer) return null;
  const { items } = await pkApi('POST', '/owner', { json: { items: live.map((o) => ({ id: o.id, o: o.o })) } });
  for (const o of live) {
    const s = items[o.id];
    if (!s) continue;
    if (s.gone) { o.gone = s.gone; continue; }
    o.stats = s;
  }
  pkSaveOwn();
  return items;
}
async function pkMine() {
  let dlg = $('#pk-mine');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'pk-mine';
    dlg.className = 'pk-dlg';
    document.body.append(dlg);
    dlg.addEventListener('click', pkMineClick);
  }
  const draw = () => {
    const list = pkOwn.slice(0, 40);
    dlg.innerHTML = '<h3>Meine Freigaben</h3>' + (list.length ? '<ul class="pk-list">' + list.map((o) => {
      const s = o.stats || {};
      const state = o.gone ? `<span class="muted">${pkEsc(o.gone)}</span>`
        : o.link ? `${o.kind === 'perm' ? 'dauerhaft' : o.kind === 'once' ? 'für eine Person' : 'mehrmals'} · ${s.downloads || 0}× genutzt${s.left != null ? ` · noch ${s.left}` : ''}`
        : o.kind === 'perm' ? `dauerhaft · ${s.members || 0} Empfänger`
        : `${s.downloads || 0}× abgeholt${s.left != null ? ` · noch ${s.left}` : ''}${s.expires ? ` · bis ${new Date(s.expires).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}` : ''}`;
      return `<li data-id="${o.id}"><div><b>${pkEsc(o.title)}${o.link ? ` <span class="pk-tag">${pkRoleTxt(o.role)}</span>` : ''}</b><span class="muted small-text">${pkFmt(o.code)}${o.mode === 'pin' ? ` · Bestätigungscode ${o.pin}` : o.mode === 'ask' ? ' · du bestätigst' : ''}</span>` +
        `<span class="muted small-text">${state}${s.locked ? ' · ⚠️ gesperrt (falsche Codes)' : ''}${(s.requests || []).length ? ` · ${s.requests.length} Anfrage(n)` : ''}</span></div>` +
        '<span class="pk-li-btns">' + (o.gone ? '<button type="button" class="btn small link" data-pm="forget">Entfernen</button>'
          : (s.locked ? '<button type="button" class="btn small" data-pm="unlock">Freigeben</button>' : '') +
            ((s.requests || []).length ? '<button type="button" class="btn small primary" data-pm="reqs">Anfragen</button>' : '') +
            (o.kind === 'perm' && !o.link ? '<button type="button" class="btn small" data-pm="push">Neue Version</button>' : '') +
            '<button type="button" class="btn small" data-pm="copy">Code</button><button type="button" class="btn small link danger-text" data-pm="stop">Beenden</button>') +
        '</span></li>';
    }).join('') + '</ul>' : '<p class="muted">Noch nichts verschickt.</p>') +
      '<div class="dlg-actions"><span class="spacer"></span><button type="button" class="btn primary" data-pm="close">Fertig</button></div>';
  };
  draw();
  if (!dlg.open) dlg.showModal();
  try { await pkRefreshOwn(); draw(); } catch (err) { toast(err.message); }
  dlg._draw = draw;
}
async function pkMineClick(e) {
  const b = e.target.closest('[data-pm]');
  if (!b) return;
  const dlg = $('#pk-mine');
  if (b.dataset.pm === 'close') return dlg.close();
  const o = pkOwn.find((x) => x.id === b.closest('li').dataset.id);
  if (!o) return;
  try {
    switch (b.dataset.pm) {
      case 'copy': await navigator.clipboard.writeText(pkFmt(o.code)).then(() => toast('Code kopiert'), () => prompt('Code:', pkFmt(o.code))); break;
      case 'forget': pkOwn = pkOwn.filter((x) => x !== o); pkSaveOwn(); break;
      case 'stop':
        if (!confirm(`Freigabe „${o.title}“ beenden? Der Code funktioniert dann nicht mehr. Wer es schon hat, behält seine Kopie.`)) return;
        await pkApi('DELETE', '/' + o.id, { owner: o.o }).catch((err) => { if (err.status !== 404) throw err; });
        pkOwn = pkOwn.filter((x) => x !== o);
        pkSaveOwn();
        toast('Freigabe beendet');
        break;
      case 'unlock': await pkApi('POST', `/${o.id}/unlock`, { owner: o.o, json: {} }); toast('Wieder freigegeben'); await pkRefreshOwn(); break;
      case 'push': b.disabled = true; await pkPushVersion(o, true); break;
      case 'reqs': dlg.close(); pkAsk(o, o.stats.requests[0]); return;
    }
  } catch (err) { toast(err.message || 'Fehler'); }
  if (dlg._draw) dlg._draw();
}
async function pkPushVersion(o, manual) {
  const all = await noteDb.all();
  const list = o.noteIds.map((id) => all.find((n) => n.id === id)).filter(Boolean);
  if (!list.length) { if (manual) toast('Die Notiz gibt es hier nicht mehr'); return; }
  const k = await pkDerive(o.code);
  const r = await pkApi('PUT', `/${o.id}/data`, { owner: o.o, raw: await cSeal(k.key, await pkPack(list, o.folder)) });
  o.ver = r.ver;
  o.pushedAt = Date.now();
  pkSaveOwn();
  if (manual) toast(`Neue Version ${r.ver} ist da – Empfänger bekommen sie beim Öffnen`);
}
// dauerhafte Freigaben: Änderungen an den Notizen automatisch nachliefern (gebündelt)
const pkAutoT = new Map();
{
  const put = noteDb.put;
  noteDb.put = async function (n, ...a) {
    const r = await put.call(this, n, ...a);
    if (n && n.id) for (const o of pkOwn) {
      if (!o.auto || o.gone || o.kind !== 'perm' || !o.noteIds.includes(n.id)) continue;
      clearTimeout(pkAutoT.get(o.id));
      pkAutoT.set(o.id, setTimeout(() => pkPushVersion(o, false).catch(() => {}), 45000));
    }
    return r;
  };
}

// ---------- Anfragen bestätigen („Ich bestätige“) ----------
let pkPollT = 0, pkAsking = false;
const pkAskSeen = new Set();
function pkPollSoon() { clearTimeout(pkPollT); pkPollT = setTimeout(pkPoll, 4000); }
async function pkPoll() {
  clearTimeout(pkPollT);
  const asks = pkOwn.some((o) => !o.gone && o.mode === 'ask');
  if (!asks) return;
  if (!document.hidden && navigator.onLine !== false) {
    try {
      await pkRefreshOwn();
      if (!pkAsking) for (const o of pkOwn) {
        const r = o.stats && (o.stats.requests || []).find((x) => !pkAskSeen.has(x.rid));
        if (r && !o.gone) { pkAsk(o, r); break; }
      }
    } catch {}
  }
  pkPollT = setTimeout(pkPoll, 12000);
}
function pkAsk(o, r) {
  if (!r) return;
  pkAsking = true;
  pkAskSeen.add(r.rid);
  let dlg = $('#pk-ask');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'pk-ask'; dlg.className = 'pk-dlg'; document.body.append(dlg); }
  dlg.innerHTML = `<h3>📨 Anfrage für „${pkEsc(o.title)}“</h3><p><b>${pkEsc(r.name)}</b> möchte das bekommen.</p>` +
    `<div class="pk-pin"><span class="muted small-text">Auf dem Gerät von ${pkEsc(r.name)} steht diese Zahl – frag nach, ob sie stimmt:</span><b>${pkEsc(r.num)}</b></div>` +
    '<div class="dlg-actions"><button type="button" class="btn" data-pa="later">Später</button><span class="spacer"></span><button type="button" class="btn danger-text" data-pa="no">Ablehnen</button><button type="button" class="btn primary" data-pa="ok">Erlauben</button></div>';
  dlg.onclick = async (e) => {
    const b = e.target.closest('[data-pa]');
    if (!b) return;
    if (b.dataset.pa !== 'later') {
      try { await pkApi('POST', `/${o.id}/decide`, { owner: o.o, json: { rid: r.rid, ok: b.dataset.pa === 'ok' } }); toast(b.dataset.pa === 'ok' ? `${r.name} bekommt es jetzt` : 'Abgelehnt'); } catch (err) { toast(err.message); }
    } else pkAskSeen.delete(r.rid);
    dlg.close();
  };
  dlg.onclose = () => { pkAsking = false; pkPollSoon(); };
  if (!dlg.open) dlg.showModal();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pkPollSoon(); });
setTimeout(pkPoll, 5000);

// ---------- Empfangen ----------
async function pkReceive(code) {
  code = pkNorm(code);
  if (code.length !== 8) return toast('Der Code hat 8 Zeichen, z. B. ABCD-EFGH');
  let dlg = $('#pk-get');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'pk-get'; dlg.className = 'pk-dlg'; document.body.append(dlg); }
  const show = (html) => { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); };
  const fail = (m) => show(`<h3>Empfangen</h3><p class="danger-text">${pkEsc(m)}</p><div class="dlg-actions"><span class="spacer"></span><button type="button" class="btn primary" onclick="this.closest('dialog').close()">OK</button></div>`);
  show('<h3>Empfangen</h3><p class="muted">Sucht …</p>');
  let k, info, meta;
  try {
    k = await pkDerive(code);
    info = await pkApi('GET', '/' + k.id);
    meta = (await pkOpenMeta(k.key, info.meta)) || {};
  } catch (err) { return fail(err.message || 'Fehler'); }
  const what = meta.link
    ? `<p><b>„${pkEsc(meta.title || 'Notiz')}“</b>${meta.from ? ` · von ${pkEsc(meta.from)}` : ''}</p><p>Freigabe zum <b>${pkRoleTxt(meta.link)}</b>${meta.link === 'edit' ? ' – ihr schreibt live gemeinsam' : ' – du siehst Änderungen live'}.</p>` +
      `<p class="muted small-text">${info.kind === 'once' ? 'Der Code gilt für eine Person.' : info.kind === 'multi' ? `Noch ${info.left}× nutzbar.` : 'Dauerhafte Freigabe.'}</p>`
    : `<p><b>„${pkEsc(meta.title || 'Notiz')}“</b>${meta.count > 1 ? ` · ${meta.count} Notizen` : ''} · ${pkSize(info.size || meta.size || 0)}${meta.from ? ` · von ${pkEsc(meta.from)}` : ''}</p>` +
      `<p class="muted small-text">${info.kind === 'once' ? 'Einmal-Code: wenn du ihn holst, ist er danach weg.' : info.kind === 'multi' ? `Noch ${info.left}× abholbar.` : 'Dauerhaft: du bekommst später auch neue Versionen.'}</p>`;
  const go = (extra) => show(`<h3>${meta.link ? 'Freigabe' : 'Empfangen'}</h3>${what}${extra || ''}<p class="pk-status muted small-text" hidden></p>` +
    `<div class="dlg-actions"><button type="button" class="btn" data-pg="close">Abbrechen</button><span class="spacer"></span><button type="button" class="btn primary" data-pg="get">${meta.link ? 'Beitreten' : 'Holen'}</button></div>`);
  if (info.mode === 'pin') go(info.locked ? '<p class="danger-text">Gesperrt (zu viele falsche Bestätigungscodes) – der Absender muss es wieder freigeben.</p>'
    : '<label class="pk-row">Bestätigungscode (2 Ziffern, sagt dir der Absender) <input name="pin" inputmode="numeric" maxlength="2" autocomplete="off" class="pk-pin-in"></label>');
  else if (info.mode === 'ask') go('<p class="muted small-text">Der Absender muss erst zustimmen – nach dem Tippen auf „Holen“ bekommt er eine Anfrage.</p>');
  else go('');
  const st = (t) => { const p = dlg.querySelector('.pk-status'); if (p) { p.textContent = t; p.hidden = !t; } };
  dlg.onclick = async (e) => {
    const b = e.target.closest('[data-pg]');
    if (!b) return;
    if (b.dataset.pg === 'close') { dlg.close(); return; }
    b.disabled = true;
    try {
      const name = (typeof orbitMe !== 'undefined' && orbitMe.name) || (typeof account !== 'undefined' && account && account.name) || '';
      const pin = dlg.querySelector('[name=pin]');
      const r = await pkApi('POST', `/${k.id}/claim`, { json: { pin: pin ? pin.value.trim() : '', name } });
      let ticket = r.ticket;
      if (!ticket && r.rid) {
        dlg.querySelector('.dlg-actions [data-pg="get"]').hidden = true;
        dlg.querySelector('.pk-status').outerHTML = `<div class="pk-pin"><span class="muted small-text">Warte auf ${pkEsc(meta.from || 'den Absender')} … Dieselbe Zahl sieht der Absender:</span><b>${pkEsc(r.num)}</b></div><p class="pk-status muted small-text" hidden></p>`;
        for (let i = 0; i < 400 && dlg.open; i++) {        // bis ~20 Minuten
          await new Promise((res) => setTimeout(res, 3000));
          const s = await pkApi('GET', `/${k.id}/claim/${r.rid}`).catch(() => null);
          if (s && s.status === 'ok' && s.ticket) { ticket = s.ticket; break; }
          if (s && s.status === 'no') { st('Abgelehnt.'); return; }
        }
        if (!ticket) return;
      }
      st('Lädt …');
      const got = await pkApi('GET', `/${k.id}/data?ticket=${encodeURIComponent(ticket)}`, { bytes: true });
      const plain = await cOpen(k.key, got.data).catch(() => { throw new Error('Entschlüsseln fehlgeschlagen'); });
      const lk = await pkLinkUnpack(plain);
      if (lk) {
        dlg.close();
        if ($('#notes-dialog') && $('#notes-dialog').open) $('#notes-dialog').close();
        if (lk.kind === 'live') { store.set('lvPending', { id: lk.id, t: lk.t }); await lvOpenPending(); }
        else { store.set('shPending', { id: lk.id, t: lk.t }); await shOpenPending(); }
        return;
      }
      const doc = await pkUnpack(plain);
      const ids = await pkImport(doc, info.kind === 'perm' ? { id: k.id, code, ver: got.ver, member: got.member, title: meta.title || '', from: meta.from || '' } : null);
      dlg.close();
      await pkOpenImported(ids, info.kind === 'perm' && !got.member
        ? `„${meta.title || 'Notiz'}“ übernommen – neue Versionen gibt es für dich keine (zu viele Empfänger)`
        : `„${meta.title || 'Notiz'}“${meta.from ? ' von ' + meta.from : ''} übernommen`);
    } catch (err) {
      b.disabled = false;
      st(err.message || 'Fehler');
    }
  };
}
// dauerhafte Freigabe: neue Version da?
window.addEventListener('noteopen', async (e) => {
  const n = e.detail, p = n && n.pkg;
  if (!p || !p.member || !orbitServer || navigator.onLine === false || Date.now() - (p.checked || 0) < 60000) return;
  p.checked = Date.now();
  try {
    const k = await pkDerive(p.code);
    const info = await pkApi('GET', '/' + k.id);
    if (!(info.ver > p.ver) || note !== n) return;
    if (!confirm(`Von „${p.title || noteName(n)}“ gibt es eine neue Version${p.from ? ' von ' + p.from : ''}. Jetzt laden?`)) return;
    const got = await pkApi('GET', `/${k.id}/data?member=${encodeURIComponent(p.member)}`, { bytes: true });
    const doc = await pkUnpack(await cOpen(k.key, got.data));
    const all = await noteDb.all();
    let replaced = 0;
    for (const src of doc.notes) {
      const mine = all.find((x) => x.pkg && x.pkg.id === p.id && x.pkg.src === src.id);
      if (mine && (mine.updated || 0) <= (mine.pkg.at || 0) + 2000) {
        // unverändert → ersetzen (gleiche ID, gleicher Ordner)
        const upd = { ...src, id: mine.id, folder: mine.folder, created: mine.created, updated: Date.now() };
        for (const kk of ['live', 'shared']) delete upd[kk];
        upd.pkg = { ...mine.pkg, ver: got.ver, at: upd.updated };
        if (typeof docSafe === 'function') upd.title = docSafe(String(upd.title || ''));
        for (const [ref, data] of Object.entries(doc.blobs || {})) if (data instanceof Uint8Array) await noteDb.tx('readwrite', (s) => s.put({ id: ref, data }), 'blobs');
        await noteDb.put(upd);
        replaced++;
        if (note && note.id === upd.id) await openNote(upd);
      } else {
        // hier geändert → neue Version als eigene Notiz daneben
        const ids = await pkImport({ ...doc, notes: [src] }, { ...p, ver: got.ver });
        const c = (await noteDb.all()).find((x) => x.id === ids[0]);
        if (c) { c.title = (c.title || 'Notiz') + ' (neue Version)'; await noteDb.put(c); }
        if (mine) { mine.pkg = { ...mine.pkg, ver: got.ver }; await noteDb.put(mine); }
      }
    }
    toast(replaced ? 'Neue Version geladen' : 'Neue Version liegt daneben (deine Änderungen bleiben)');
  } catch {}
});

// Link …/?pkg=ABCD-EFGH (in der App direkt; im Browser fragt invite.js erst, wohin)
const PK_IN = (() => { const v = new URLSearchParams(location.search).get('pkg'); return v ? pkCodeIn(v) : null; })();
if (PK_IN) { store.set('pkPending', PK_IN); history.replaceState(null, '', location.pathname); }
function pkOpenPending() {
  const c = store.get('pkPending', null);
  if (!c) return;
  store.set('pkPending', null);
  pkReceive(c);
}
setTimeout(() => { if (!window.linkGate) pkOpenPending(); }, 700);
// „Link einfügen“ versteht auch Paket-Codes und -Links
if (typeof orbitLinkIn === 'function') {
  const prev = orbitLinkIn;
  orbitLinkIn = function (text) {
    const c = pkCodeIn(text), t = String(text || '');
    if (c && (/[?&]pkg=/.test(t) || /\b[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}\b/i.test(t))) { pkReceive(c); return true; }
    if (prev(text)) return true;
    if (c) { pkReceive(c); return true; }
    return false;
  };
}
function pkAskCode() {
  const t = prompt('Code eingeben (z. B. ABCD-EFGH) oder Link einfügen:');
  if (!t) return;
  const c = pkCodeIn(t);
  if (!c) return toast('Das ist kein gültiger Code');
  pkReceive(c);
}

// ---------- Einstiege ----------
document.addEventListener('DOMContentLoaded', () => {
  const more = $('#note-pk');
  if (more) more.addEventListener('click', () => { $('#more-dialog').close(); if (note) pkDialog([note], noteName(note)); });
  const recv = $('#lib-pk-get');
  if (recv) recv.addEventListener('click', () => { if (typeof libPopClose === 'function') libPopClose(); pkAskCode(); });
  const open = $('#lib-pk-open');
  if (open) open.addEventListener('click', () => { if (typeof libPopClose === 'function') libPopClose(); $('#pk-file').click(); });
  const fin = $('#pk-file');
  if (fin) fin.addEventListener('change', () => { const f = fin.files[0]; fin.value = ''; if (f) pkImportFile(f); });
  const fold = $('#folder-share');
  if (fold) fold.addEventListener('click', async () => {
    if (typeof libPopClose === 'function') libPopClose();
    const f = typeof folders !== 'undefined' && folders.find((x) => x.id === folderFilter);
    if (!f) return toast('Erst einen Ordner öffnen');
    const list = (await noteDb.all()).filter((n) => n.folder === f.id && !(typeof isEmpty === 'function' && isEmpty(n)));
    if (!list.length) return toast('Der Ordner ist leer');
    pkDialog(list, f.name, f.name);
  });
});
// Bibliothek: „Verschicken …“ im Notiz-Menü
if (typeof libNoteMenu === 'function') {
  const prev = libNoteMenu;
  libNoteMenu = function (n, anchor) {
    prev(n, anchor);
    const m = $('#lib-note-menu'), del = m.querySelector('.danger-text');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item';
    b.textContent = 'Verschicken (.orbit / Code) …';
    b.addEventListener('click', (e) => { e.stopPropagation(); libPopClose(); pkDialog([n], noteName(n)); });
    m.insertBefore(b, del);
  };
}

// „Neu“ (neuer Link) → Codes dieser Freigabe bekommen den neuen Zugang; „Freigabe beenden“ → Codes enden auch
async function pkLinkRenewed(n, role) {
  const link = pkLinkOf(n, role);
  if (!link) return;
  for (const o of pkOwn.filter((x) => x.link && x.noteId === n.id && x.role === role && !x.gone)) {
    try {
      const k = await pkDerive(o.code);
      await pkApi('PUT', `/${o.id}/data`, { owner: o.o, raw: await cSeal(k.key, await pkLinkPack(link, o.title)) });
      o.t = link.t;
    } catch (err) { if (err.status === 404) o.gone = err.message; }
  }
  pkSaveOwn();
}
async function pkLinkStopped(n) {
  const mine = pkOwn.filter((x) => x.link && x.noteId === n.id);
  for (const o of mine) await pkApi('DELETE', '/' + o.id, { owner: o.o }).catch(() => {});
  if (mine.length) { pkOwn = pkOwn.filter((x) => !mine.includes(x)); pkSaveOwn(); }
}
// „Code“-Knopf im Freigabe-Fenster (Live-Notizen und Diagramme)
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('#sh-dlg [data-pkf]');
  if (!b || !note) return;
  $('#sh-dlg').close();
  pkFreigabe(note, b.dataset.pkf);
});
const pkCodesFor = (n, role) => pkOwn.filter((o) => o.link && o.noteId === n.id && o.role === role && !o.gone).length;
