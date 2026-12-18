// ---------- Wiederherstellen mit Vorschau ----------
// Aus einer Cloud-Version oder einer Sicherungsdatei einzelne Notizen (samt Seiten) und einzelne
// Bereiche (Aufgaben, Noten, Schulaufgaben …) ansehen und nur diese zurückholen. Vorhandene Notizen
// werden als Kopie daneben gelegt (Standard) oder ersetzt. „Alles laden“ macht es wie bisher.
//
// Quelle: { title, sub, entries: [{ id, title, kind, updated }], local: () => Promise<Objekt>,
//           note: (id) => Promise<Notiz mit Seitenbildern>, all: () => Promise (alles wie bisher) }

// Bereiche außer den Notizen (Schlüssel im Gerätespeicher)
const RP_CATS = [
  { id: 'todos', name: 'Aufgaben & Hausaufgaben', keys: ['todos', 'todoLists', 'todoList'] },
  { id: 'exams', name: 'Schulaufgaben', keys: ['exams', 'examView'] },
  { id: 'grades', name: 'Noten', keys: ['subjects', 'gradeRemind', 'gradeRemindDay'] },
  { id: 'folders', name: 'Notiz-Ordner', keys: ['noteFolders'] },
  { id: 'py', name: 'Python-Programme', keys: ['pyPrograms', 'pyCurrent'] },
  { id: 'home', name: 'Startseite & Widgets', keys: ['widgets', 'widgetsV2', 'wMemo', 'wTimer', 'wHoliday'] }
];
// gehören zum Gerät bzw. zur Anmeldung – nie aus einer Sicherung übernehmen
const RP_NEVER = new Set(['pkOwn', 'pkPending', 'untisPass', 'accountToken', 'account', 'cloudKey', 'cloudState', 'cloudCache', 'orbitMe', 'orbitLinked',
  'view', 'currentNote', 'untisCache', 'bannerClosed', 'orbitOutbox', 'orbitPendingCode', 'clSeen']);
const RP_CAT_KEYS = new Set(RP_CATS.flatMap((c) => c.keys));
const rpIsSetting = (k) => !RP_CAT_KEYS.has(k) && !RP_NEVER.has(k) && !k.startsWith('orbitShareLast_');

let rp = null;   // { src, local, here: Map id→Notiz, sel: Set, cats: Set, cur, cache: Map, mode }
const rpEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rpJson = (v, d) => { try { const x = JSON.parse(v); return x == null ? d : x; } catch { return d; } };
const rpDate = (t) => (t ? new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
const rpShort = (t) => new Date(t || Date.now()).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });

async function rpOpen(src) {
  let here = [];
  try { await flushAll(); here = await noteDb.all(); } catch {}
  rp = { src, local: null, here: new Map(here.map((n) => [n.id, n])), sel: new Set(), cats: new Set(), cur: null, cache: new Map(), mode: 'copy', q: '' };
  const dlg = rpDialog();
  dlg.querySelector('.rp-sub').textContent = src.sub || '';
  dlg.querySelector('.rp-title').textContent = src.title || 'Wiederherstellen';
  rpRenderList();
  rpShowEmpty();
  if (!dlg.open) dlg.showModal();
  dlg.classList.remove('rp-detail');
  try { rp.local = (await src.local()) || {}; } catch (err) { rp.local = {}; toast('Einstellungen der Sicherung nicht lesbar: ' + err.message); }
  if (rp && rp.src === src) rpRenderList();
}

function rpDialog() {
  let dlg = document.getElementById('rp-dlg');
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.id = 'rp-dlg';
  dlg.className = 'rp-dlg';
  dlg.innerHTML =
    '<header class="rp-head"><button type="button" class="btn link rp-back" data-rp="back">‹ Liste</button><div class="rp-h"><h3 class="rp-title"></h3><span class="muted small-text rp-sub"></span></div>' +
    '<button type="button" class="btn link" data-rp="close">Schließen</button></header>' +
    '<div class="rp-body"><aside class="rp-side"><input type="search" class="rp-q" placeholder="Notizen durchsuchen" aria-label="Notizen durchsuchen"><div class="rp-lists"></div></aside>' +
    '<section class="rp-prev" aria-live="polite"></section></div>' +
    '<footer class="rp-foot"><label class="rp-mode">Schon auf dem Gerät: <select class="rp-mode-sel"><option value="copy">als Kopie daneben</option><option value="replace">ersetzen</option></select></label>' +
    '<span class="spacer"></span><button type="button" class="btn" data-rp="all">Alles laden …</button><button type="button" class="btn primary" data-rp="go" disabled>Auswählen</button></footer>';
  document.body.append(dlg);
  dlg.addEventListener('click', rpClick);
  dlg.addEventListener('change', (e) => {
    if (e.target.matches('.rp-mode-sel')) { rp.mode = e.target.value; rpFoot(); return; }
    const cb = e.target.closest('input[type=checkbox]');
    if (!cb) return;
    const set = cb.dataset.cat ? rp.cats : rp.sel, id = cb.dataset.cat || cb.dataset.id;
    if (cb.checked) set.add(id); else set.delete(id);
    rpFoot();
  });
  dlg.querySelector('.rp-q').addEventListener('input', (e) => { rp.q = e.target.value.trim().toLowerCase(); rpRenderList(); });
  dlg.addEventListener('close', () => { rpFreeUrls(); rp = null; });
  return dlg;
}

// Wie steht die Notiz aus der Sicherung zu der auf dem Gerät?
function rpStatus(e) {
  const h = rp.here.get(e.id);
  if (!h) return ['neu', 'Nicht mehr auf dem Gerät'];
  const a = e.updated || 0, b = h.updated || 0;
  if (Math.abs(a - b) < 1000) return ['same', 'Gleich wie auf dem Gerät'];
  return a > b ? ['newer', 'Neuer als auf dem Gerät'] : ['older', 'Älter als auf dem Gerät'];
}
const RP_BADGE = { neu: 'fehlt', same: 'gleich', newer: 'neuer', older: 'älter' };

function rpCatInfo(c) {
  const L = rp.local || {};
  const val = (k) => rpJson(L[k], null);
  if (c.id === 'todos') { const v = val('todos') || []; return [v.length, v.length === 1 ? '1 Aufgabe' : `${v.length} Aufgaben`]; }
  if (c.id === 'exams') { const v = val('exams') || []; return [v.length, v.length === 1 ? '1 Schulaufgabe' : `${v.length} Schulaufgaben`]; }
  if (c.id === 'grades') { const v = val('subjects') || []; const g = v.reduce((s, x) => s + ((x && x.grades) || []).length, 0); return [v.length, `${v.length === 1 ? '1 Fach' : v.length + ' Fächer'} · ${g === 1 ? '1 Note' : g + ' Noten'}`]; }
  if (c.id === 'folders') { const v = val('noteFolders') || []; return [v.length, `${v.length} Ordner`]; }
  if (c.id === 'py') { const v = val('pyPrograms') || []; return [v.length, v.length === 1 ? '1 Programm' : `${v.length} Programme`]; }
  const n = c.keys.filter((k) => k in L).length;
  return [n, n ? 'gespeichert' : 'nichts gespeichert'];
}
const rpSettingKeys = () => Object.keys(rp.local || {}).filter(rpIsSetting);

function rpRenderList() {
  const box = document.querySelector('#rp-dlg .rp-lists');
  if (!box || !rp) return;
  const all = rp.src.entries.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const list = rp.q ? all.filter((e) => String(e.title || '').toLowerCase().includes(rp.q)) : all;
  const allOn = list.length && list.every((e) => rp.sel.has(e.id));
  let h = `<div class="rp-sec"><b>Notizen</b><span class="muted">${all.length}</span><button type="button" class="btn link" data-rp="allnotes">${allOn ? 'Keine' : 'Alle'}</button></div><ul class="rp-list">`;
  h += list.map((e) => {
    const [st, tip] = rpStatus(e), kind = e.kind === 'kmap' ? '🧩 ' : e.kind === 'cmp' ? '⚖️ ' : '';
    return `<li class="rp-item${rp.cur === 'n:' + e.id ? ' on' : ''}" data-open="n:${rpEsc(e.id)}"><input type="checkbox" data-id="${rpEsc(e.id)}"${rp.sel.has(e.id) ? ' checked' : ''} aria-label="Auswählen">` +
      `<span class="rp-t"><b>${kind}${rpEsc(e.title || 'Ohne Titel')}</b><small>${rpDate(e.updated)}</small></span><span class="rp-badge ${st}" title="${tip}">${RP_BADGE[st]}</span></li>`;
  }).join('') || '<li class="muted rp-none">Keine Notiz gefunden</li>';
  h += '</ul>';
  if (rp.local) {
    h += '<div class="rp-sec"><b>Weitere Daten</b></div><ul class="rp-list">';
    for (const c of RP_CATS) {
      const [n, txt] = rpCatInfo(c);
      if (!n && !c.keys.some((k) => k in rp.local)) continue;
      h += `<li class="rp-item${rp.cur === 'c:' + c.id ? ' on' : ''}" data-open="c:${c.id}"><input type="checkbox" data-cat="${c.id}"${rp.cats.has(c.id) ? ' checked' : ''} aria-label="Auswählen"><span class="rp-t"><b>${c.name}</b><small>${txt}</small></span></li>`;
    }
    const sk = rpSettingKeys().length;
    if (sk) h += `<li class="rp-item${rp.cur === 'c:settings' ? ' on' : ''}" data-open="c:settings"><input type="checkbox" data-cat="settings"${rp.cats.has('settings') ? ' checked' : ''} aria-label="Auswählen"><span class="rp-t"><b>Einstellungen</b><small>Aussehen, Stifte, Werkzeugleiste, Untis …</small></span></li>`;
    h += '</ul>';
  } else h += '<p class="muted small-text rp-none">Weitere Daten werden geladen …</p>';
  box.innerHTML = h;
  rpFoot();
}

function rpFoot() {
  const dlg = document.getElementById('rp-dlg');
  if (!dlg || !rp) return;
  const n = rp.sel.size, c = rp.cats.size, go = dlg.querySelector('[data-rp="go"]');
  const parts = [];
  if (n) parts.push(n === 1 ? '1 Notiz' : `${n} Notizen`);
  if (c) parts.push(c === 1 ? '1 Bereich' : `${c} Bereiche`);
  go.disabled = !n && !c;
  go.textContent = parts.length ? parts.join(' + ') + ' wiederherstellen' : 'Nichts ausgewählt';
  const clash = [...rp.sel].some((id) => rp.here.has(id));
  dlg.querySelector('.rp-mode').hidden = !clash;
}

function rpShowEmpty() {
  const p = document.querySelector('#rp-dlg .rp-prev');
  p.innerHTML = '<div class="rp-empty"><b>Notiz oder Bereich antippen</b><span class="muted">Dann siehst du hier den Inhalt aus der Sicherung. Mit dem Häkchen wählst du aus, was zurückkommt – alles andere auf dem Gerät bleibt, wie es ist.</span></div>';
}

async function rpClick(e) {
  const b = e.target.closest('[data-rp]');
  if (b) {
    const a = b.dataset.rp;
    if (a === 'close') return document.getElementById('rp-dlg').close();
    if (a === 'back') return document.getElementById('rp-dlg').classList.remove('rp-detail');
    if (a === 'allnotes') {
      const list = rp.src.entries.filter((x) => !rp.q || String(x.title || '').toLowerCase().includes(rp.q));
      const on = !list.every((x) => rp.sel.has(x.id));
      list.forEach((x) => (on ? rp.sel.add(x.id) : rp.sel.delete(x.id)));
      return rpRenderList();
    }
    if (a === 'pick') {
      const id = b.dataset.id, set = id.startsWith('c:') ? rp.cats : rp.sel, k = id.slice(2);
      if (set.has(k)) set.delete(k); else set.add(k);
      rpRenderList();
      return rpPickBtn();
    }
    if (a === 'go') return rpRestore();
    if (a === 'all') {
      if (!confirm('Alles aus dieser Sicherung laden?\n\nNotizen werden hinzugefügt bzw. ersetzt – deine anderen Notizen bleiben erhalten.\nEinstellungen, Noten, Aufgaben usw. werden durch die aus der Sicherung ersetzt.')) return;
      const src = rp.src;
      document.getElementById('rp-dlg').close();
      return src.all();
    }
    return;
  }
  if (e.target.closest('input[type=checkbox]')) return;
  const it = e.target.closest('[data-open]');
  if (it) rpPreview(it.dataset.open);
}

// ---------- Vorschau ----------
async function rpPreview(key) {
  rp.cur = key;
  document.querySelectorAll('#rp-dlg .rp-item').forEach((x) => x.classList.toggle('on', x.dataset.open === key));
  document.getElementById('rp-dlg').classList.add('rp-detail');
  const box = document.querySelector('#rp-dlg .rp-prev');
  box.scrollTop = 0;
  if (key.startsWith('c:')) return rpPreviewCat(key.slice(2), box);
  const id = key.slice(2), e = rp.src.entries.find((x) => x.id === id);
  if (!e) return;
  const [st, tip] = rpStatus(e), h = rp.here.get(id);
  box.innerHTML = `<div class="rp-ph"><div><h3>${rpEsc(e.title || 'Ohne Titel')}</h3><span class="muted small-text">Stand ${rpDate(e.updated)} · <span class="rp-badge ${st}">${tip}</span>${h ? ` · auf dem Gerät: ${rpDate(h.updated)}` : ''}</span></div>${rpPickHtml(key)}</div><div class="rp-pages"><p class="muted">Lädt …</p></div>`;
  let n;
  try { n = await rpNote(id); } catch (err) { if (rp && rp.cur === key) box.querySelector('.rp-pages').innerHTML = `<p class="danger-text">Nicht lesbar: ${rpEsc(err.message)}</p>`; return; }
  if (!rp || rp.cur !== key) return;
  const pages = box.querySelector('.rp-pages');
  pages.innerHTML = '';
  if (n.kind) {
    const cv = document.createElement('canvas');
    cv.className = 'rp-page';
    cv.width = 1200; cv.height = 800;
    pages.append(cv);
    try { libDrawThumb(n, cv); } catch {}
    pages.insertAdjacentHTML('beforeend', `<p class="muted small-text">${rpEsc(libMeta(n))} – vollständig zu sehen, nachdem du die Notiz wiederhergestellt hast.</p>`);
    return;
  }
  const info = document.createElement('p');
  info.className = 'muted small-text';
  info.textContent = `${n.pages.length === 1 ? '1 Seite' : n.pages.length + ' Seiten'} · ${({ lines: 'liniert', grid: 'kariert', dots: 'Punkte', blank: 'blanko' })[n.paper] || ''}`;
  pages.append(info);
  const W = Math.min(1100, Math.max(300, box.clientWidth - 32));
  for (const [i, page] of n.pages.entries()) {
    if (!rp || rp.cur !== key) return;
    const PW = pgW(page), PH = pgH(page), k = (W / PW) * Math.min(2, devicePixelRatio || 1);
    const cv = document.createElement('canvas');
    cv.className = 'rp-page';
    cv.width = Math.round(PW * k); cv.height = Math.round(PH * k);
    cv.style.aspectRatio = `${PW} / ${PH}`;
    const lab = document.createElement('div');
    lab.className = 'rp-pno muted small-text';
    lab.textContent = `Seite ${i + 1}`;
    pages.append(cv, lab);
    await rpDrawPage(cv, n, page, k);
  }
}
function rpPickHtml(key) {
  const k = key.slice(2), on = key.startsWith('c:') ? rp.cats.has(k) : rp.sel.has(k);
  return `<button type="button" class="btn ${on ? '' : 'primary'} rp-pick" data-rp="pick" data-id="${rpEsc(key)}">${on ? '✓ Ausgewählt' : 'Auswählen'}</button>`;
}
function rpPickBtn() {
  const b = document.querySelector('#rp-dlg .rp-pick');
  if (b && rp.cur) b.outerHTML = rpPickHtml(rp.cur);
}

const rpUrls = [];
function rpFreeUrls() { rpUrls.splice(0).forEach((u) => URL.revokeObjectURL(u)); }
function rpDrawPage(cv, n, page, k) {
  const ctx = cv.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  drawPaper(ctx, n.paper, pgH(page), page.tpl, pgW(page), paperSp(n.paper, n));
  const ink = () => {
    ctx.setTransform(k, 0, 0, k, 0, 0);
    page.strokes.forEach((s) => { try { drawStroke(ctx, s); } catch {} });
  };
  const imgs = page.strokes.filter((s) => s.tool === 'image');
  const bg = page.bg && page.bg.data ? page.bg : null;
  const done = new Promise((res) => {
    if (!bg) { ink(); return res(); }
    const u = URL.createObjectURL(new Blob([bg.data], { type: 'image/jpeg' }));
    rpUrls.push(u);
    const img = new Image();
    img.onload = img.onerror = () => {
      ctx.setTransform(k, 0, 0, k, 0, 0);
      if (img.naturalWidth) ctx.drawImage(img, bg.x, bg.y, bg.width, bg.height);
      ink();
      res();
    };
    img.src = u;
  });
  // eingefügte Bilder laden erst beim ersten Zeichnen – dann die Seite einmal neu zeichnen
  if (imgs.length) setTimeout(() => {
    if (!cv.isConnected) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    rpDrawPage(cv, n, { ...page, strokes: page.strokes }, k);
  }, 700 + imgs.length * 50);
  return done;
}

// Notiz aus der Sicherung (einmal holen, dann aus dem Zwischenspeicher)
async function rpNote(id) {
  if (rp.cache.has(id)) return rp.cache.get(id);
  const n = await rp.src.note(id);
  if (!n || !Array.isArray(n.pages) && !n.kind) throw new Error('kaputt');
  if (!n.pages) n.pages = [{ strokes: [] }];
  n.pages.forEach((p) => { if (!Array.isArray(p.strokes)) p.strokes = []; });
  rp.cache.set(id, n);
  return n;
}

function rpPreviewCat(id, box) {
  const L = rp.local || {}, val = (k) => rpJson(L[k], null);
  const cur = (k) => rpJson(localStorage.getItem(k), null);
  const c = RP_CATS.find((x) => x.id === id);
  const name = c ? c.name : 'Einstellungen';
  let body = '', here = '';
  const ul = (arr, fn) => '<ul class="rp-items">' + (arr.length ? arr.slice(0, 400).map((x) => `<li>${fn(x)}</li>`).join('') : '<li class="muted">leer</li>') + '</ul>' + (arr.length > 400 ? `<p class="muted small-text">… und ${arr.length - 400} weitere</p>` : '');
  if (id === 'todos') {
    const lists = new Map((val('todoLists') || []).map((l) => [l.id, l.name]));
    const t = val('todos') || [];
    body = ul(t, (x) => `<span>${x.done ? '<span class="rp-done">✓</span> ' : ''}${rpEsc(x.text || '')}</span><small>${x.hw ? `Hausaufgabe ${rpEsc(x.hw.suLong || x.hw.su || '')} · fällig ${rpEsc(x.hw.due || '')}` : rpEsc(lists.get(x.list) || '')}</small>`);
    here = `${(cur('todos') || []).length} Aufgaben`;
  } else if (id === 'exams') {
    const t = (val('exams') || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    body = ul(t, (x) => `${rpEsc(x.suLong || x.su || '')} – ${rpEsc(x.title || x.kind || 'Schulaufgabe')}<small>${x.date ? new Date(x.date + 'T00:00').toLocaleDateString('de-DE') : ''}${x.topics ? ' · ' + rpEsc(String(x.topics).slice(0, 120)) : ''}</small>`);
    here = `${(cur('exams') || []).length} Schulaufgaben`;
  } else if (id === 'grades') {
    const t = val('subjects') || [];
    body = ul(t, (x) => `${rpEsc(x.name || '')}<small>${((x.grades || []).map((g) => g && (g.value != null ? g.value : g.v != null ? g.v : g.grade)).filter((v) => v != null).join(' · ')) || 'keine Noten'}</small>`);
    here = `${(cur('subjects') || []).length} Fächer`;
  } else if (id === 'folders') {
    body = ul(val('noteFolders') || [], (x) => rpEsc(x.name || ''));
    here = `${(cur('noteFolders') || []).length} Ordner`;
  } else if (id === 'py') {
    body = ul(val('pyPrograms') || [], (x) => `${rpEsc(x.name || '')}<small>${String(x.code || '').split('\n').length} Zeilen</small>`);
    here = `${(cur('pyPrograms') || []).length} Programme`;
  } else if (id === 'home') {
    body = '<p class="muted">Welche Widgets auf der Startseite stehen, Notizzettel, Timer und Ferien-Anzeige.</p>';
  } else {
    const keys = rpSettingKeys();
    body = `<p class="muted">${keys.length} gespeicherte Einstellungen: Aussehen, Stifte und Farben, Werkzeugleiste, Papier, Untis (ohne Passwort) und mehr. Anmeldung, Cloud und das Untis-Passwort bleiben immer die dieses Geräts.</p>`;
  }
  box.innerHTML = `<div class="rp-ph"><div><h3>${name}</h3><span class="muted small-text">Aus der Sicherung${here ? ` · jetzt auf dem Gerät: ${here}` : ''}</span></div>${rpPickHtml('c:' + id)}</div>` +
    `<p class="rp-warn small-text">Wiederherstellen <b>ersetzt</b> „${name}“ auf diesem Gerät durch diesen Stand.</p>` + body;
}

// ---------- Zurückholen ----------
async function rpRestore() {
  if (!rp) return;
  const ids = [...rp.sel], cats = [...rp.cats], mode = rp.mode;
  const clash = ids.filter((id) => rp.here.has(id)).length;
  const lines = [];
  if (ids.length) lines.push(`${ids.length === 1 ? '1 Notiz' : ids.length + ' Notizen'}${clash ? ` (${clash} schon auf dem Gerät → ${mode === 'copy' ? 'als Kopie daneben' : 'werden ersetzt'})` : ''}`);
  for (const id of cats) lines.push(`${id === 'settings' ? 'Einstellungen' : RP_CATS.find((c) => c.id === id).name} (ersetzt den jetzigen Stand)`);
  if (!confirm(`Wiederherstellen?\n\n– ${lines.join('\n– ')}\n\nAlles andere auf dem Gerät bleibt, wie es ist.`)) return;
  const go = document.querySelector('#rp-dlg [data-rp="go"]');
  go.disabled = true;
  try {
    const notes = [];
    let k = 0;
    for (const id of ids) {
      go.textContent = `Lädt … ${++k}/${ids.length}`;
      notes.push(JSON.parse(JSON.stringify(await rpNote(id), (kk, v) => (v instanceof Uint8Array ? { __u8: bytesToB64(v) } : v)), (kk, v) => (v && typeof v === 'object' && typeof v.__u8 === 'string' ? b64ToBytes(v.__u8) : v)));
    }
    await flushAll();
    window.appRestoring = true;
    // Ordner der Notizen: fehlt einer auf dem Gerät, kommt er aus der Sicherung dazu
    const L = rp.local || {};
    const folders = cats.includes('folders') ? rpJson(L.noteFolders, []) : rpJson(localStorage.getItem('noteFolders'), []);
    const bkFolders = rpJson(L.noteFolders, []);
    let fAdded = false;
    const when = rpShort(rp.src.date);
    for (const n of notes) {
      if (n.folder && !folders.some((f) => f.id === n.folder)) {
        const f = bkFolders.find((x) => x.id === n.folder);
        if (f) { folders.push({ ...f }); fAdded = true; } else delete n.folder;
      }
      if (rp.here.has(n.id) && mode === 'copy') {
        n.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        n.title = `${n.title || 'Ohne Titel'} (Stand ${when})`;
        delete n.live;
        delete n.shared;
        n.updated = Date.now();
      }
      await noteDb.put(n);
    }
    // Bereiche: Schlüssel aus der Sicherung übernehmen (was dort fehlt, wird hier gelöscht)
    for (const id of cats) {
      const keys = id === 'settings'
        ? [...new Set([...rpSettingKeys(), ...Object.keys(localStorage).filter(rpIsSetting)])]
        : RP_CATS.find((c) => c.id === id).keys;
      for (const key of keys) {
        if (RP_NEVER.has(key)) continue;
        if (typeof L[key] === 'string') localStorage.setItem(key, L[key]);
        else localStorage.removeItem(key);
      }
    }
    if (fAdded) localStorage.setItem('noteFolders', JSON.stringify(folders));
  } catch (err) {
    window.appRestoring = false;
    go.disabled = false;
    rpFoot();
    return toast('Wiederherstellen fehlgeschlagen: ' + (err && err.message ? err.message : 'Fehler'));
  }
  toast(`${lines.length === 1 ? lines[0].replace(/ \(.*$/, '') : 'Auswahl'} wiederhergestellt`);
  setTimeout(() => location.reload(), 700);
}

// ---------- Quellen ----------
// Sicherungsdatei (alles steckt schon in der Datei)
function rpFromBackup(data, restoreAll) {
  const empty = (n) => { try { return typeof isEmpty === 'function' && isEmpty(n); } catch { return false; } };
  const byId = new Map(data.notes.filter((n) => n && n.id && !empty(n)).map((n) => [n.id, n]));
  return {
    title: 'Sicherung ansehen',
    sub: `Sicherungsdatei vom ${rpDate(data.date)}`,
    date: data.date,
    entries: [...byId.values()].map((n) => ({ id: n.id, title: n.title || '', kind: n.kind || '', updated: n.updated || 0 })),
    local: async () => (data.notesOnly ? {} : data.local || {}),
    note: async (id) => byId.get(id),
    all: restoreAll
  };
}
// Cloud-Version: Liste aus dem Inhaltsverzeichnis, Notizen und Seitenbilder erst bei Bedarf
function rpFromCloud(snap, man) {
  const blobs = new Map((man.blobs || []).map((b) => [b.id, b.o]));
  let local = null;
  return {
    title: 'Version ansehen',
    sub: `Cloud-Version vom ${rpDate(snap.created)} · ${snap.device || 'Gerät'}`,
    date: snap.created,
    entries: man.notes.map((m) => ({ id: m.id, title: m.title || '', kind: m.kind || '', updated: m.updated || 0, o: m.o })),
    local: async () => (local || (local = await cGet(man.local))),
    note: async (id) => {
      const m = man.notes.find((x) => x.id === id);
      const n = await cGet(m.o);
      if (n && typeof docSafe === 'function') {
        if ((n.kind === 'kmap' || n.kind === 'cmp') && n[n.kind]) n[n.kind] = docSafe(n[n.kind]);
        if (typeof n.title === 'string') n.title = docSafe(n.title);
      }
      // Seitenbilder (PDF-Seiten) dazuholen
      for (const p of (n && n.pages) || []) {
        if (p && p.bg && p.bg.ref && !p.bg.data && blobs.has(p.bg.ref)) {
          try { p.bg = { ...p.bg, data: (await cGet(blobs.get(p.bg.ref))).data }; } catch {}
        }
      }
      return n;
    },
    all: () => cloudRestore(snap, true)
  };
}
