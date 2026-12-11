// ---------- Notizen live teilen (gemeinsam schreiben) ----------
// Über den Orbit-Server: Wer freigibt, bekommt zwei Links – „Nur lesen“ und „Mitbearbeiten“.
// Zum Öffnen braucht man KEIN Konto. Jeder Strich und jede Seite hat eine feste Kennung; die App
// vergleicht laufend, was sich geändert hat, und schickt nur das. Fremde Striche kommen über eine
// offen gehaltene Anfrage („long polling“) fast sofort an.
//
// note.live = { id, t, role, links, ownerName, seq, ks: {Strich: [Seite, Prüfsumme]},
//               kp: {Seite: Prüfsumme}, ko, km, blobs: [hochgeladene Seitenbilder], gone }

const LV_TICK = 700;
const lv = { cid: 'c' + orbitRand(14), ctrl: null, pushing: false, here: [], hashes: new WeakMap(), pushedAt: new Map(), blobsBusy: new Set(), progress: '' };
const lvRid = (p) => p + orbitRand(14);
const lvSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lvName = () => orbitMe.name || (typeof account !== 'undefined' && account && account.name) || 'Gast';
const lvLink = (id, t) => `${appBase()}?live=${encodeURIComponent(id)}&t=${encodeURIComponent(t)}`;
const lvQ = (L, extra = '') => { const q = (L.t ? `t=${encodeURIComponent(L.t)}` : '') + (extra ? (L.t ? '&' : '') + extra : ''); return q ? '?' + q : ''; };
const lvRO = () => !!(note && note.live && note.live.role === 'read');

// ---------- Prüfsummen ----------
function lvH(str) {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822507);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
const lvRep = (k, v) => (k === '_h' ? undefined : v instanceof Uint8Array ? { __u8: bytesToB64(v) } : v);
const lvRev = (k, v) => (v && typeof v === 'object' && typeof v.__u8 === 'string' ? b64ToBytes(v.__u8) : v);
// Striche werden in Orbit nie verändert, sondern ersetzt → Prüfsumme einmal je Objekt reicht
function lvStroke(s) {
  let c = lv.hashes.get(s);
  if (!c || c.id !== s.id) {
    const j = JSON.stringify(s, lvRep);
    c = { id: s.id, j, h: lvH(j) };
    lv.hashes.set(s, c);
  }
  return c;
}
// Seite ohne Striche/Bilddaten, dafür mit der Reihenfolge der Striche (was liegt über was)
function lvPageMeta(p) {
  const o = {};
  for (const [k, v] of Object.entries(p)) if (k !== 'strokes') o[k] = v;
  if (o.bg) { const { data: _d, ...b } = o.bg; o.bg = b; }
  o.so = p.strokes.map((s) => s.id);
  return JSON.stringify(o, lvRep);
}
// fremde Striche absichern (landen als SVG auf der Seite)
function lvSafe(o) {
  if (!o || typeof o !== 'object') return null;
  // Bilder: JPEG-Bytes unverändert durchreichen (werden nur als Bild angezeigt, nie als Code)
  const bin = {};
  for (const k of ['data', 'cdata', 'jpg']) if (o[k] instanceof Uint8Array) { bin[k] = o[k]; delete o[k]; }
  const s = docSafe(o);
  for (const k of ['data', 'cdata', 'jpg']) if (s[k] != null && !(typeof s[k] === 'string' && /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]*$/.test(s[k]))) delete s[k];
  Object.assign(s, bin);
  if (s.tool === 'image' && !s.data) return null;
  return s;
}
function lvIds(n) {
  const ps = new Set(), ss = new Set();
  for (const p of n.pages) {
    if (!p.id || ps.has(p.id)) p.id = lvRid('p');
    ps.add(p.id);
    if (p.bg && p.bg.data && !p.bg.ref) p.bg.ref = newBlobId();
    for (const s of p.strokes) {
      if (!s.id || ss.has(s.id)) s.id = lvRid('k');      // Kopien (Duplizieren, Teil-Radieren) bekommen eine eigene
      ss.add(s.id);
    }
  }
}

// ---------- Server ----------
async function lvApi(method, path, body, raw, signal) {
  let res;
  try {
    res = await fetch(orbitServer.replace(/\/+$/, '') + '/api/live' + path, {
      method, signal,
      headers: { 'X-Orbit-Member': orbitMe.id, 'X-Orbit-Token': orbitMe.token, ...(raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}) },
      body: raw || (body ? JSON.stringify(body, lvRep) : undefined)
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new OrbitError(navigator.onLine === false ? 'Kein Internet' : 'Server nicht erreichbar', 0);
  }
  if (res.ok && method === 'GET' && path.includes('/blob/')) return new Uint8Array(await res.arrayBuffer());
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new OrbitError(res.status === 501 || (res.status === 404 && !data.error) ? 'Der Server kennt Live-Notizen noch nicht (Update nötig)' : data.error || `Fehler ${res.status}`, res.status);
  return data;
}

// ---------- Eigene Änderungen finden und schicken ----------
function lvDiff(n) {
  const L = n.live;
  lvIds(n);
  const ops = [], seen = new Set(), pm = {};
  for (const p of n.pages) {
    const m = lvPageMeta(p), h = lvH(m);
    pm[p.id] = h;
    if (L.kp[p.id] !== h) ops.push({ o: 'p', id: p.id, d: m, _h: h });
    for (const s of p.strokes) {
      const c = lvStroke(s), k = L.ks[s.id];
      seen.add(s.id);
      if (!k || k[0] !== p.id || k[1] !== c.h) ops.push({ o: 's', id: s.id, p: p.id, d: c.j, _h: c.h });
    }
  }
  const order = n.pages.map((p) => p.id), oh = lvH(order.join(','));
  if (oh !== L.ko) ops.push({ o: 'order', ids: order, _h: oh });
  for (const id in L.ks) if (!seen.has(id)) ops.push({ o: 'sx', id });
  for (const id in L.kp) if (!(id in pm)) ops.push({ o: 'px', id });
  const mh = lvH((n.title || '') + '\n' + (n.paper || ''));
  if (mh !== L.km) ops.push({ o: 'meta', title: n.title || '', paper: n.paper || '', _h: mh });
  return ops;
}
const lvBusyHere = () => !!((typeof editor !== 'undefined' && editor) || (typeof active !== 'undefined' && active));
async function lvPush(n, all = false) {
  const L = n && n.live;
  if (!L || L.role === 'read' || L.gone || lv.pushing || !orbitReady()) return;
  lv.pushing = true;
  try {
    do {
      if (lvBusyHere() && !all) break;
      // Seitenbilder (PDF-Seiten) zuerst, damit die anderen sie gleich holen können
      for (const p of n.pages) {
        const b = p.bg;
        if (!b || !b.ref || !b.data || L.blobs.includes(b.ref)) continue;
        const bytes = b.data instanceof Uint8Array ? b.data : new Uint8Array(await (await fetch(b.data)).arrayBuffer());
        await lvApi('PUT', `/${L.id}/blob/${b.ref}${lvQ(L)}`, null, bytes);
        L.blobs.push(b.ref);
      }
      const ops = lvDiff(n);
      if (!ops.length) break;
      // in Paketen (große Notizen, Bilder)
      let batch = [], size = 0, done = 0;
      const send = async () => {
        if (!batch.length) return;
        await lvApi('POST', `/${L.id}/ops${lvQ(L)}`, { ops: batch, cid: lv.cid, name: lvName() });
        const t = performance.now();
        for (const op of batch) {
          if (op.o === 's') { L.ks[op.id] = [op.p, op._h]; lv.pushedAt.set(op.id, t); }
          else if (op.o === 'sx') { delete L.ks[op.id]; lv.pushedAt.set(op.id, t); }
          else if (op.o === 'p') { L.kp[op.id] = op._h; lv.pushedAt.set('p:' + op.id, t); }
          else if (op.o === 'px') { delete L.kp[op.id]; lv.pushedAt.set('p:' + op.id, t); }
          else if (op.o === 'order') { L.ko = op._h; lv.pushedAt.set('order', t); }
          else if (op.o === 'meta') { L.km = op._h; lv.pushedAt.set('meta', t); }
        }
        done += batch.length;
        if (ops.length > 200) { lv.progress = `Lädt hoch … ${Math.round((done / ops.length) * 100)} %`; lvDlgStatus(); }
        batch = [];
        size = 0;
      }
      for (const op of ops) {
        const sz = (op.d ? op.d.length : 0) + (op.ids ? op.ids.length * 20 : 0) + 60;
        if (batch.length && (size + sz > 3 * 1024 * 1024 || batch.length >= 2000)) await send();
        batch.push(op);
        size += sz;
      }
      await send();
    } while (all);
    delete L.err;
  } catch (err) {
    if (err.status === 403 || err.status === 404) L.gone = err.message;
    else L.err = err.message;
    lvBadge();
  } finally {
    lv.pushing = false;
    lv.progress = '';
    if (note === n) shSaveOrig();
  }
}
setInterval(() => { if (note && note.live && !document.hidden) lvPush(note); }, LV_TICK);
document.addEventListener('visibilitychange', () => { if (document.hidden && note && note.live) lvPush(note); });

// ---------- Fremde Änderungen übernehmen ----------
// gibt false zurück, wenn gerade nicht übernommen werden kann (man schreibt gerade) → später nochmal
function lvApply(n, r, t0) {
  const L = n.live, open = note === n;
  if (open && lvBusyHere()) return false;
  L.role = r.role;
  L.ownerName = r.ownerName;
  delete L.gone;
  const recent = (key) => t0 > 0 && (lv.pushedAt.get(key) || 0) > t0;
  const changed = new Set();
  let rebuild = false;
  // Titel / Papier
  if (r.meta && !recent('meta')) {
    const t = docSafe(String(r.meta.title || '')), pap = /^[a-z0-9-]{1,20}$/.test(r.meta.paper || '') ? r.meta.paper : n.paper;
    if (n.title !== t) { n.title = t; if (open) $('#note-title').value = t; }
    if (n.paper !== pap) { n.paper = pap; rebuild = true; }
    L.km = lvH((n.title || '') + '\n' + (n.paper || ''));
  }
  // Seiten
  const byId = new Map(n.pages.map((p) => [p.id, p])), sorts = new Map();
  for (const pr of r.pages || []) {
    if (pr.c === lv.cid || recent('p:' + pr.id)) continue;
    if (pr.x) { delete L.kp[pr.id]; continue; }
    let m;
    try { m = docSafe(JSON.parse(pr.d, lvRev)); } catch { continue; }
    if (!m || typeof m !== 'object') continue;
    const { so, id: _i, strokes: _s, ...meta } = m;
    const old = byId.get(pr.id);
    const p = { ...meta, id: pr.id, strokes: old ? old.strokes : [] };
    if (p.bg && typeof p.bg === 'object') {
      if (old && old.bg && old.bg.ref === p.bg.ref && old.bg.data) {
        const { data: _d, ...ob } = old.bg;
        p.bg = JSON.stringify(ob) === JSON.stringify(p.bg) ? old.bg : { ...p.bg, data: old.bg.data };
      }
    } else delete p.bg;
    if (old) {
      const i = n.pages.indexOf(old);
      if (i >= 0) { n.pages[i] = p; changed.add(i); }
      if ((old.h || 0) !== (p.h || 0)) rebuild = true;
    }
    byId.set(pr.id, p);
    if (Array.isArray(so)) sorts.set(pr.id, so);
  }
  // Reihenfolge der Seiten
  if (!recent('order') && Array.isArray(r.order) && r.order.length) {
    const inOrd = new Set(r.order);
    const pages = r.order.map((id) => byId.get(id) || { id, strokes: [] });
    for (const p of n.pages) if (!inOrd.has(p.id) && !(p.id in L.kp)) pages.push(p);   // eigene neue, noch nicht geschickt
    if (pages.map((p) => p.id).join() !== n.pages.map((p) => p.id).join()) rebuild = true;
    n.pages = pages;
    L.ko = lvH(r.order.join(','));
  }
  // Striche
  if ((r.strokes || []).length) {
    const where = new Map(), pidx = new Map(n.pages.map((p, i) => [p.id, i])), work = new Map();
    n.pages.forEach((p, i) => p.strokes.forEach((s) => where.set(s.id, i)));
    const arr = (i) => { if (!work.has(i)) work.set(i, n.pages[i].strokes.slice()); return work.get(i); };
    for (const sr of r.strokes) {
      if (sr.c === lv.cid || recent(sr.id)) continue;
      const cur = where.get(sr.id);
      if (sr.x) {
        if (cur !== undefined) { const a = arr(cur), k = a.findIndex((s) => s.id === sr.id); if (k >= 0) a.splice(k, 1); where.delete(sr.id); }
        delete L.ks[sr.id];
        continue;
      }
      let obj;
      try { obj = lvSafe(JSON.parse(sr.d, lvRev)); } catch { obj = null; }
      const to = pidx.get(sr.p);
      if (!obj || to === undefined) continue;
      obj.id = sr.id;
      if (cur !== undefined) {
        const a = arr(cur), k = a.findIndex((s) => s.id === sr.id);
        if (cur === to && k >= 0) a[k] = obj;
        else { if (k >= 0) a.splice(k, 1); arr(to).push(obj); }
      } else arr(to).push(obj);
      where.set(sr.id, to);
      L.ks[sr.id] = [sr.p, lvStroke(obj).h];
    }
    for (const [i, a] of work) { n.pages[i].strokes = a; changed.add(i); }
  }
  // Reihenfolge der Striche (was liegt oben) wie beim Absender
  for (const [pid, so] of sorts) {
    const i = n.pages.findIndex((p) => p.id === pid);
    if (i < 0) continue;
    const pos = new Map(so.map((id, k) => [id, k])), known = [], extra = [];
    for (const s of n.pages[i].strokes) (pos.has(s.id) ? known : extra).push(s);
    known.sort((a, b) => pos.get(a.id) - pos.get(b.id));
    n.pages[i].strokes = known.concat(extra);
    changed.add(i);
  }
  for (const pid of new Set([...sorts.keys()])) { const p = n.pages.find((x) => x.id === pid); if (p) L.kp[pid] = lvH(lvPageMeta(p)); }
  if (!n.pages.length) n.pages.push({ strokes: [] });
  L.seq = r.seq;
  lv.here = r.here || [];
  if (open && (rebuild || changed.size)) {
    // Rückgängig darf keine fremden Striche wegnehmen: Schritte auf geänderten Seiten verwerfen
    const hit = (ch) => rebuild || ch.some((c) => c.pages || changed.has(c.page));
    undoStack = undoStack.filter((ch) => !hit(ch));
    redoStack = redoStack.filter((ch) => !hit(ch));
    updateUndoButtons();
    if (rebuild) { const box = $('#pages'), st = box.scrollTop; buildPages(); box.scrollTop = st; } else changed.forEach((i) => drawPage(i));
  }
  if (rebuild || changed.size || r.meta) {
    if (open) shSaveOrig();
    if (r.by && r.by !== lvName() && open && L.loaded && (r.strokes || []).some((s) => s.c !== lv.cid)) lvToastOnce(r.by);
  }
  lvFetchBlobs(n);
  return true;
}
let lvToastAt = 0;
function lvToastOnce(by) { if (Date.now() - lvToastAt > 60000) { lvToastAt = Date.now(); toast(`✏️ ${by} schreibt mit`); } }

// Seitenbilder der anderen holen
function lvFetchBlobs(n) {
  const L = n.live;
  for (const p of n.pages) {
    const ref = p.bg && p.bg.ref;
    if (!ref || p.bg.data || lv.blobsBusy.has(ref)) continue;
    lv.blobsBusy.add(ref);
    lvApi('GET', `/${L.id}/blob/${ref}${lvQ(L)}`).then((data) => {
      const i = n.pages.findIndex((x) => x.bg && x.bg.ref === ref);
      if (i < 0) return;
      n.pages[i].bg = { ...n.pages[i].bg, data };
      if (!L.blobs.includes(ref)) L.blobs.push(ref);
      if (note === n) { drawPage(i); shSaveOrig(); } else noteDb.put(n).catch(() => {});
      lv.blobsBusy.delete(ref);
    }, () => setTimeout(() => lv.blobsBusy.delete(ref), 5000));
  }
}

// ---------- Dauerschleife: auf fremde Änderungen warten ----------
async function lvLoop() {
  for (;;) {
    const n = note;
    if (!n || !n.live || n.live.gone || !orbitReady() || document.hidden) { await lvSleep(1000); continue; }
    const L = n.live, t0 = performance.now();
    lv.ctrl = new AbortController();
    let r;
    try {
      r = await lvApi('GET', `/${L.id}${lvQ(L, `since=${L.seq || 0}&wait=${L.loaded ? 25 : 0}&cid=${lv.cid}&name=${encodeURIComponent(lvName())}`)}`, null, null, lv.ctrl.signal);
    } catch (err) {
      if (err && err.name === 'AbortError') continue;
      if (err.status === 403 || err.status === 404) { L.gone = err.message; lvBadge(); if (note === n) shSaveOrig(); continue; }
      L.err = err.message;
      lvBadge();
      await lvSleep(3000);
      continue;
    }
    if (note !== n) continue;
    delete L.err;
    if (!lvApply(n, r, t0)) { await lvSleep(400); continue; }     // gerade am Schreiben → gleich nochmal
    L.loaded = true;
    lvBadge();
  }
}
lvLoop();
window.addEventListener('noteopen', () => { if (lv.ctrl) lv.ctrl.abort(); lv.here = []; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && lv.ctrl) lv.ctrl.abort(); });

// ---------- Nur lesen: nichts zeichnen ----------
// Stift/Maus tun nichts; der Finger scrollt und zoomt (Finger-Zeichnen ist hier vorübergehend aus)
document.getElementById('pages').addEventListener('pointerdown', (e) => {
  if (!lvRO()) return;
  if (e.pointerType === 'touch' && !(e.isPrimary && ['text', 'math', 'graph', 'snote'].includes(window.noteTool))) return;
  e.stopPropagation();
  e.preventDefault();
}, true);
let lvFingerWas = null;
function lvFinger() {
  const ro = lvRO() && document.body.dataset.view === 'notes';
  if (ro && lvFingerWas === null) { lvFingerWas = fingerDraw; fingerDraw = false; document.body.classList.remove('finger-draw'); }
  else if (!ro && lvFingerWas !== null) { fingerDraw = lvFingerWas; lvFingerWas = null; document.body.classList.toggle('finger-draw', fingerDraw); }
}
window.addEventListener('noteopen', () => setTimeout(lvFinger, 0));
window.addEventListener('viewchange', () => setTimeout(lvFinger, 0));

// ---------- Anzeige ----------
function lvBadge() {
  if (typeof shBadge === 'function') shBadge();
  lvFinger();
  lvDlgStatus();
}
function lvHereText() {
  const cnt = new Map();
  lv.here.forEach((h) => cnt.set(h.name, (cnt.get(h.name) || 0) + 1));
  const names = [...cnt].map(([x, k]) => untisEsc(x) + (k > 1 ? ` (${k}×)` : '') + (lv.here.find((h) => h.name === x).role === 'read' ? ' 👁' : ''));
  return names.length ? `Gerade dabei: ${names.join(', ')}` : 'Gerade ist niemand anderes da';
}
function lvDlgStatus() {
  const el = document.querySelector('#sh-dlg .lv-status');
  if (!el || !note || !note.live) return;
  const L = note.live;
  el.innerHTML = lv.progress ? untisEsc(lv.progress) : L.gone ? `⚠︎ ${untisEsc(L.gone)}` : L.err ? `⚠︎ ${untisEsc(L.err)} – versucht es weiter` : `👥 ${lvHereText()}`;
}

// ---------- Teilen-Fenster (für normale Notizen) ----------
function lvDialog() {
  let dlg = $('#sh-dlg');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'sh-dlg'; document.body.append(dlg); dlg.addEventListener('click', shClick); }
  lvRender();
  if (!dlg.open) dlg.showModal();
}
function lvRender() {
  const n = note, L = n.live, dlg = $('#sh-dlg');
  let h = `<h3>„${untisEsc(noteName(n))}“ teilen</h3>`;
  if (!orbitReady()) h += '<p class="muted">Zum Teilen braucht Orbit den Orbit-Server. Trag ihn in den Einstellungen ein.</p>';
  else if (!L) {
    h += '<p class="muted small-text">Du bekommst zwei Links. Wer einen öffnet, sieht die Notiz sofort in Orbit – <b>auch ohne Konto</b>. Mit dem Bearbeiten-Link schreibt ihr <b>gleichzeitig</b>: Striche der anderen erscheinen nach einem Augenblick.</p>' +
      '<div class="sh-roles"><div><b>👁 Nur lesen</b><span class="muted small-text">sehen und durchblättern – nichts ändern</span></div><div><b>✏️ Mitbearbeiten</b><span class="muted small-text">gemeinsam schreiben, live</span></div></div>' +
      '<p class="lv-status muted small-text"></p><button type="button" class="btn primary" data-lv="create">Freigeben</button>';
  } else if (L.role === 'owner') {
    h += `<p class="lv-status muted small-text"></p>`;
    for (const [k, label, hint] of [['read', '👁 Nur lesen', 'Ansehen, nichts ändern'], ['edit', '✏️ Mitbearbeiten', 'gemeinsam schreiben']]) {
      h += `<div class="sh-link"><div><b>${label}</b><span class="muted small-text">${hint}</span></div>` +
        (L.links && L.links[k] ? `<button type="button" class="btn small" data-lv="send" data-k="${k}">Senden</button><button type="button" class="btn small" data-lv="copy" data-k="${k}">Kopieren</button>` : '<span class="muted small-text">Link nur auf dem Gerät, das freigegeben hat</span>') +
        `<button type="button" class="btn small link" data-lv="renew" data-k="${k}" title="Neuer Link – der alte funktioniert dann nicht mehr">Neu</button></div>`;
    }
    h += '<p class="muted small-text">„Neu“ macht den alten Link ungültig – so nimmst du jemandem die Berechtigung wieder weg.</p>' +
      '<button type="button" class="btn danger-text" data-lv="stop">Freigabe beenden</button>';
  } else {
    h += `<p>${L.role === 'read' ? '👁 Du kannst das <b>nur lesen</b>.' : '✏️ Du kannst <b>mitschreiben</b> – live mit den anderen.'} Freigegeben von ${untisEsc(L.ownerName || '?')}.</p>` +
      '<p class="lv-status muted small-text"></p>' +
      '<button type="button" class="btn" data-lv="copyown">Eigene Kopie anlegen (nicht mehr verbunden)</button>' +
      '<button type="button" class="btn link danger-text" data-lv="leave">Verbindung trennen</button>';
  }
  dlg.innerHTML = h + '<div class="dlg-actions"><span class="spacer"></span><button type="button" class="btn primary" data-lv="close">Fertig</button></div>';
  lvDlgStatus();
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest && e.target.closest('#sh-dlg [data-lv]');
  if (!b) return;
  const n = note, L = n && n.live, k = b.dataset.k, dlg = $('#sh-dlg');
  try {
    switch (b.dataset.lv) {
      case 'close': return dlg.close();
      case 'create': {
        if (!orbitAskName()) return;
        b.disabled = true;
        await flushNoteSave();
        const r = await lvApi('POST', '', { member: { ...orbitMe }, title: n.title || '', paper: n.paper || '' });
        n.live = { id: r.id, role: 'owner', links: { read: r.read, edit: r.edit }, ownerName: orbitMe.name, seq: 0, ks: {}, kp: {}, ko: '', km: '', blobs: [], loaded: false };
        shSaveOrig();
        lvRender();
        lv.progress = 'Lädt hoch …';
        lvDlgStatus();
        await lvPush(n, true);
        if (lv.ctrl) lv.ctrl.abort();
        lvBadge();
        toast(n.live.err ? 'Freigegeben – Hochladen läuft weiter, sobald der Server erreichbar ist' : 'Freigegeben – jetzt einen Link senden');
        return lvRender();
      }
      case 'send': {
        const url = lvLink(L.id, L.links[k]), txt = `${k === 'read' ? 'Zum Ansehen' : 'Zum Mitschreiben'}: „${noteName(n)}“ in Orbit`;
        if (navigator.share) return navigator.share({ title: noteName(n), text: txt, url }).catch(() => {});
        await navigator.clipboard.writeText(`${txt} ${url}`).catch(() => prompt('Link:', url));
        return toast('Link kopiert');
      }
      case 'copy': return navigator.clipboard.writeText(lvLink(L.id, L.links[k])).then(() => toast('Link kopiert'), () => prompt('Link:', lvLink(L.id, L.links[k])));
      case 'renew': {
        if (!confirm(`Neuen ${k === 'read' ? 'Lese' : 'Bearbeiten'}-Link erzeugen? Der alte funktioniert dann nicht mehr.`)) return;
        L.links = { ...(L.links || {}), ...(await lvApi('POST', `/${L.id}/links`, { which: k })) };
        shSaveOrig();
        toast('Neuer Link – den alten kann niemand mehr benutzen');
        return lvRender();
      }
      case 'stop': {
        if (!confirm('Freigabe beenden? Alle Links funktionieren dann nicht mehr. Deine Notiz bleibt.')) return;
        await lvApi('DELETE', `/${L.id}`).catch((err) => { if (err.status !== 404) throw err; });
        delete n.live;
        shSaveOrig();
        lvBadge();
        return lvRender();
      }
      case 'copyown': {
        const c = { ...JSON.parse(JSON.stringify(n, lvRep), lvRev), id: Date.now().toString(36), title: (n.title || noteName(n)) + ' (Kopie)', created: Date.now(), updated: Date.now() };
        delete c.live;
        await noteDb.put(c).catch(() => {});
        dlg.close();
        await openNote(c);
        return toast('Eigene Kopie angelegt');
      }
      case 'leave': {
        if (!confirm('Verbindung trennen? Die Notiz bleibt bei dir, bekommt aber keine Änderungen mehr.')) return;
        delete n.live;
        shSaveOrig();
        lvBadge();
        return dlg.close();
      }
    }
  } catch (err) { b.disabled = false; toast(err.message || 'Fehler'); }
});

// ---------- Link öffnen: …/?live=ID&t=SCHLÜSSEL ----------
const LV_INVITE = (() => { const q = new URLSearchParams(location.search); return q.get('live') && q.get('t') ? { id: q.get('live'), t: q.get('t') } : null; })();
if (LV_INVITE) { store.set('lvPending', LV_INVITE); history.replaceState(null, '', location.pathname); }
async function lvOpenPending() {
  const P = store.get('lvPending', null);
  if (!P || !orbitReady()) return;
  let r;
  try { r = await lvApi('GET', `/${encodeURIComponent(P.id)}?t=${encodeURIComponent(P.t)}&since=0&cid=${lv.cid}&name=${encodeURIComponent(lvName())}`); } catch (err) {
    if (err.status) store.set('lvPending', null);
    return toast(err.status ? err.message : 'Server nicht erreichbar – Link später nochmal öffnen');
  }
  store.set('lvPending', null);
  if (r.role === 'edit') orbitAskName();      // damit die anderen sehen, wer mitschreibt (sonst „Gast“)
  await flushNoteSave();
  const all = await noteDb.all().catch(() => []);
  let n = all.find((x) => x.live && x.live.id === r.id);
  if (n) {
    if (n.live.role !== 'owner') Object.assign(n.live, { t: P.t, role: r.role });
    await noteDb.hydrate(n).catch(() => {});
  } else {
    n = newNote();
    n.pages = [];
    n.live = { id: r.id, t: P.t, role: r.role, ownerName: r.ownerName, seq: 0, ks: {}, kp: {}, ko: '', km: '', blobs: [] };
    lvApply(n, r, 0);
    n.live.loaded = true;
  }
  await noteDb.put(n).catch(() => {});
  showView('notes');
  await openNote(n);
  toast(r.role === 'read' ? `„${noteName(n)}“ von ${r.ownerName} – nur zum Lesen` : `„${noteName(n)}“ von ${r.ownerName} – ihr schreibt jetzt gemeinsam`);
}
setTimeout(() => { if (!window.linkGate) lvOpenPending(); }, 700);   // im Browser fragt invite.js zuerst
