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
  // Text in Textfeldern unverändert lassen: docSafe macht aus < > " ` Ersatzzeichen (aus „->“ würde
  // „-＞“). Textfelder werden überall nur als Text ausgegeben (escXml, Canvas, PDF) – nie als Code.
  if (s.tool === 'text') {
    if (typeof o.text === 'string') s.text = o.text;
    if (Array.isArray(o.paras) && Array.isArray(s.paras)) o.paras.forEach((p, i) => {
      const sp = s.paras[i] && s.paras[i].spans;
      if (p && Array.isArray(p.spans) && Array.isArray(sp)) p.spans.forEach((x, j) => { if (x && typeof x.t === 'string' && sp[j]) sp[j].t = x.t; });
    });
    if (Array.isArray(s.paras)) s.paras.forEach((p) => (p.spans || []).forEach((sp) => {
      if (sp.c != null && !/^#[0-9a-fA-F]{3,8}$/.test(sp.c)) delete sp.c;
      if (sp.s != null && !(typeof sp.s === 'number' && sp.s >= 1 && sp.s <= 200)) delete sp.s;    // eigene Größe eines Abschnitts
    }));
    if (s.color != null && !/^#[0-9a-fA-F]{3,8}$/.test(s.color)) s.color = '#1c1c1e';
    if (s.bg != null && !/^#[0-9a-fA-F]{3,8}$/.test(s.bg)) delete s.bg;
  }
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

// ---------- Textfeld gemeinsam bearbeiten ----------
// Während jemand tippt, geht der Text mit jedem Abgleich (~0,7 s) raus – die anderen sehen ihn
// wachsen. Tippen zwei im selben Feld, werden beide Änderungen zusammengeführt: 3-Wege-Abgleich
// auf Zeichen samt Format. Jede gesendete Fassung trägt lvv (Kennung = Prüfsumme des Inhalts) und
// lvb (die Fassung des anderen, auf der sie aufbaut) – so kennt der Empfänger den gemeinsamen Stand.
const lvEd = () => (typeof editor !== 'undefined' && editor && note && note.live ? editor : null);
const LV_ATTRS = ['x', 'y', 'w', 'size', 'color', 'bg', 'border', 'lh', 'ln'];
const lvAttrs = (t) => JSON.stringify(LV_ATTRS.map((a) => (t[a] === undefined ? null : t[a])));
// Absätze → Zeichen [{ ch, k }]; jeder Absatz beginnt mit einem Trenner, der sein Format trägt
function lvChars(paras) {
  const out = [];
  for (const p of paras || []) {
    out.push({ ch: '\n', k: 'P' + JSON.stringify([p.list || '', !!p.h, p.align || '']) });
    for (const sp of p.spans || []) {
      const k = JSON.stringify([!!sp.b, !!sp.i, !!sp.u, sp.c || '', sp.o || '']);
      for (const ch of Array.from(String(sp.t || ''))) out.push({ ch, k });
    }
  }
  return out;
}
function lvParas(chars) {
  const paras = [];
  let p = null;
  for (const c of chars) {
    if (c.k[0] === 'P') {
      const [list, h, align] = JSON.parse(c.k.slice(1));
      p = { spans: [] };
      if (list) p.list = list;
      if (h) p.h = true;
      if (align) p.align = align;
      paras.push(p);
      continue;
    }
    if (!p) { p = { spans: [] }; paras.push(p); }
    const last = p.spans[p.spans.length - 1];
    if (last && last._k === c.k) { last.t += c.ch; continue; }
    const [b, i, u, col, o] = JSON.parse(c.k), sp = { t: c.ch, _k: c.k };
    if (o) sp.o = o;
    if (b) sp.b = true;
    if (i) sp.i = true;
    if (u) sp.u = true;
    if (col) sp.c = col;
    p.spans.push(sp);
  }
  paras.forEach((q) => { q.spans.forEach((sp) => delete sp._k); if (!q.spans.length) q.spans.push({ t: '' }); });
  return paras;
}
const lvCh = (chars) => lvH(JSON.stringify(chars));
// geänderter Bereich: a[s..ae) wurde zu ins
function lvHunk(a, b) {
  const eq = (x, y) => x.ch === y.ch && x.k === y.k;
  let s = 0;
  while (s < a.length && s < b.length && eq(a[s], b[s])) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && eq(a[a.length - 1 - e], b[b.length - 1 - e])) e++;
  return { s, ae: a.length - e, ins: b.slice(s, b.length - e) };
}
// base = gemeinsamer Stand, mine = hier, theirs = vom anderen; caret = Schreibmarke in mine
function lvMerge3(base, mine, theirs, caret = -1) {
  const m = lvHunk(base, mine), t = lvHunk(base, theirs);
  const noop = (h) => h.s === h.ae && !h.ins.length;
  if (noop(t)) return { out: mine, caret };
  const mDelta = m.ins.length - (m.ae - m.s), tDelta = t.ins.length - (t.ae - t.s);
  // Schreibmarke im gemeinsamen Stand
  const baseAt = (p) => (p <= m.s ? p : p >= m.s + m.ins.length ? p - mDelta : m.s);
  if (noop(m)) return { out: theirs, caret: caret < 0 ? -1 : caret <= t.s ? caret : caret >= t.ae ? caret + tDelta : t.s + t.ins.length };
  let out, cOut = caret;
  if (m.ae <= t.s) {                       // erst meins, dann deins – getrennte Stellen
    out = base.slice(0, m.s).concat(m.ins, base.slice(m.ae, t.s), t.ins, base.slice(t.ae));
    if (caret >= 0 && baseAt(caret) >= t.ae && caret >= m.s + m.ins.length) cOut = caret + tDelta;
  } else if (t.ae <= m.s) {
    out = base.slice(0, t.s).concat(t.ins, base.slice(t.ae, m.s), m.ins, base.slice(m.ae));
    if (caret >= 0) cOut = caret + tDelta;
  } else {                                 // gleiche Stelle: beides behalten
    const s0 = Math.min(m.s, t.s), e0 = Math.max(m.ae, t.ae);
    const mr = mine.slice(s0, mine.length - (base.length - e0)), tr = theirs.slice(s0, theirs.length - (base.length - e0));
    const same = mr.length === tr.length && mr.every((c, i) => c.ch === tr[i].ch && c.k === tr[i].k);
    out = base.slice(0, s0).concat(mr, same ? [] : tr, base.slice(e0));
    if (caret >= 0 && caret >= s0 + mr.length && !same) cOut = caret + tr.length;
  }
  return { out, caret: cOut };
}
// Schreibmarke als Zeichen-Position (über ein kurz eingefügtes Merkzeichen)
function lvCaret(e) {
  const sel = getSelection();
  if (!sel.rangeCount || !e.ed.contains(sel.getRangeAt(0).startContainer)) return -1;
  const r = sel.getRangeAt(0).cloneRange();
  r.collapse(true);
  const mk = document.createTextNode('\uE000');
  r.insertNode(mk);
  const chars = lvChars(editorParas(e.ed, e.t));
  mk.remove();
  return chars.findIndex((c) => c.ch === '\uE000');
}
function lvSetCaret(ed, pos) {
  const sel = getSelection(), r = document.createRange();
  let n = 0, done = false;
  const place = (node, off) => { r.setStart(node, off); r.collapse(true); done = true; };
  for (const blk of ed.children) {
    n++;
    const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
    let tn;
    while (!done && (tn = w.nextNode())) {
      const arr = Array.from(tn.data);
      if (pos <= n + arr.length) place(tn, arr.slice(0, Math.max(0, pos - n)).join('').length);
      else n += arr.length;
    }
    if (done) break;
    if (pos <= n) { place(blk, blk.childNodes.length); break; }
  }
  if (!done) { r.selectNodeContents(ed); r.collapse(false); }
  sel.removeAllRanges();
  sel.addRange(r);
}
function lvEdInit(e) {
  const src = e.src || e.t, chars = e.existing ? lvChars(textParas(src)) : [];
  e.lvHist = new Map([[lvCh(chars), chars]]);
  e.lvLast = lvCh(chars);
  e.lvAttr = lvAttrs(src);
  e.lvAttrObj = JSON.parse(e.lvAttr);
}
// Papier samt eigenem Linienabstand als ein Wort („lines-462“ = 46,2 Einheiten)
function lvPaper(n) {
  const p = n.paper || '';
  const v = n.sp && n.sp[p === 'blank' ? 'lines' : p];
  return typeof v === 'number' && Number.isFinite(v) ? p + '-' + Math.round(v * 10) : p;
}
function lvPaperIn(n, str) {
  const m = /^([a-z]{1,12})(?:-(\d{2,4}))?$/.exec(String(str || ''));
  if (!m) return;
  n.paper = m[1];
  const k = m[1] === 'blank' ? 'lines' : m[1];
  if (!PAPER_SP[k]) return;
  if (m[2]) n.sp = { ...(n.sp || {}), [k]: paperSp(k, { sp: { [k]: m[2] / 10 } }) };
  else if (n.sp) delete n.sp[k];
}
const lvHistPut = (e, v, chars) => {
  e.lvHist.set(v, chars);
  if (e.lvHist.size > 300) e.lvHist.delete(e.lvHist.keys().next().value);
};
// das gerade bearbeitete Feld, wie es jetzt aussieht (null = noch leer und neu)
function lvEditItem(n) {
  const e = lvEd();
  if (!e || note !== n) return null;
  if (!e.t.id) e.t.id = lvRid('k');
  if (!e.lvHist) lvEdInit(e);
  const paras = editorParas(e.ed, e.t), text = parasText(paras);
  if (!e.existing && !text.trim() && !paras.some((p) => p.list)) return { e, item: null };
  if (e.existing && e.src && editorSig(paras, e.t) === e.orig && lvAttrs(e.t) === lvAttrs(e.src)) return { e, item: e.src };
  const chars = lvChars(paras), v = lvCh(chars), a = lvAttrs(e.t);
  if (e.lvItem && e.lvItem.lvv === v && e.lvItemA === a) return { e, item: e.lvItem };
  lvHistPut(e, v, chars);
  const { lvv: _v, lvb: _b, ...t } = e.t;
  e.lvItem = { ...t, paras, text, lvv: v, lvb: e.lvLast };
  e.lvItemA = a;
  return { e, item: e.lvItem };
}
// Fassung des anderen in das offene Feld einarbeiten
function lvMergeEditor() {
  const e = lvEd();
  if (!e || !e.lvRemote || lv.composing) return;
  const o = e.lvRemote;
  e.lvRemote = null;
  if (!e.lvHist) lvEdInit(e);
  const theirs = lvChars(textParas(o)), tv = lvCh(theirs);
  const base = e.lvHist.get(o.lvb) || e.lvHist.get(e.lvLast) || [];
  const mine = lvChars(editorParas(e.ed, e.t));
  let r = lvMerge3(base, mine, theirs);
  lvHistPut(e, tv, theirs);
  e.lvLast = tv;
  // Lage/Größe/Farbe: was hier nicht geändert wurde, kommt vom anderen
  const mineA = JSON.parse(lvAttrs(e.t)), theirA = JSON.parse(lvAttrs(o));
  let moved = false;
  LV_ATTRS.forEach((a, i) => {
    if (JSON.stringify(mineA[i]) === JSON.stringify(e.lvAttrObj[i]) && JSON.stringify(theirA[i]) !== JSON.stringify(mineA[i])) {
      if (theirA[i] === null) delete e.t[a]; else e.t[a] = theirA[i];
      moved = true;
    }
  });
  e.lvAttrObj = theirA;
  const changed = r.out.length !== mine.length || r.out.some((c, i) => c.ch !== mine[i].ch || c.k !== mine[i].k);
  if (changed) {
    const focused = document.activeElement === e.ed, caret = focused ? lvCaret(e) : -1;
    if (caret >= 0) r = lvMerge3(base, mine, theirs, caret);
    e.ed.innerHTML = parasToHtml({ ...e.t, paras: lvParas(r.out) });
    if (focused) lvSetCaret(e.ed, r.caret >= 0 ? r.caret : r.out.length);
  }
  if (changed || moved) styleEditor();
}
document.addEventListener('compositionstart', () => { lv.composing = true; }, true);
document.addEventListener('compositionend', () => { lv.composing = false; setTimeout(lvMergeEditor, 0); }, true);

// ---------- Eigene Änderungen finden und schicken ----------
function lvDiff(n) {
  const L = n.live;
  lvIds(n);
  const ops = [], seen = new Set(), pm = {};
  const ed = lvEditItem(n);
  for (const [i, p0] of n.pages.entries()) {
    // das offene Textfeld zählt mit seinem aktuellen Text (sonst sähe es aus wie gelöscht)
    let p = p0;
    if (ed && ed.e.page === i) {
      const strokes = p0.strokes.slice();
      if (ed.item) strokes.splice(ed.e.existing ? Math.min(Math.max(0, ed.e.k), strokes.length) : strokes.length, 0, ed.item);
      p = { ...p0, strokes };
    }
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
  const mh = lvH((n.title || '') + '\n' + lvPaper(n));
  if (mh !== L.km) ops.push({ o: 'meta', title: n.title || '', paper: lvPaper(n), _h: mh });
  return ops;
}
// gerade am Zeichnen: dann warten (ein offenes Textfeld hält den Abgleich NICHT mehr auf)
const lvBusyHere = () => !!((typeof active !== 'undefined' && active) ||
  (typeof selDrag !== 'undefined' && selDrag && selDrag.moved));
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
setInterval(() => { if (note && note.live && !document.hidden) { lvMergeEditor(); lvPush(note); } }, LV_TICK);
document.addEventListener('visibilitychange', () => { if (document.hidden && note && note.live) lvPush(note); });

// ---------- Fremde Änderungen übernehmen ----------
// gibt false zurück, wenn gerade nicht übernommen werden kann (man schreibt gerade) → später nochmal
function lvApply(n, r, t0) {
  const L = n.live, open = note === n;
  if (open && lvBusyHere()) return false;
  const ed = open ? lvEd() : null, edId = ed && ed.t.id;
  if (ed) {
    // Seiten kommen dazu/weg/ändern die Höhe → Seiten werden neu aufgebaut; das wartet, bis das Textfeld zu ist
    const ord = Array.isArray(r.order) && r.order.length && r.order.join() !== n.pages.map((p) => p.id).join();
    const hch = (r.pages || []).some((pr) => {
      if (pr.c === lv.cid) return false;
      if (pr.x) return true;
      try { const m = JSON.parse(pr.d), old = n.pages.find((p) => p.id === pr.id); return !old || (old.h || 0) !== (m.h || 0); } catch { return false; }
    });
    if (ord || hch) return false;
  }
  L.role = r.role;
  L.ownerName = r.ownerName;
  delete L.gone;
  const recent = (key) => t0 > 0 && (lv.pushedAt.get(key) || 0) > t0;
  const changed = new Set();
  let rebuild = false;
  // Titel / Papier
  if (r.meta && !recent('meta')) {
    const t = docSafe(String(r.meta.title || ''));
    if (n.title !== t) { n.title = t; if (open) $('#note-title').value = t; }
    const before = lvPaper(n);
    lvPaperIn(n, r.meta.paper);
    if (lvPaper(n) !== before) rebuild = true;
    L.km = lvH((n.title || '') + '\n' + lvPaper(n));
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
      if (sr.c === lv.cid) continue;
      if (edId && sr.id === edId) {
        // das Feld, in dem hier gerade getippt wird: zusammenführen statt ersetzen
        if (!sr.x) { try { const o = lvSafe(JSON.parse(sr.d, lvRev)); if (o && o.tool === 'text') ed.lvRemote = o; } catch {} }
        continue;
      }
      if (recent(sr.id)) continue;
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
  if (ed && ed.lvRemote) setTimeout(lvMergeEditor, 0);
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
    h += '<p class="muted small-text">Du bekommst zwei Links (oder Codes – einmal, mehrmals oder dauerhaft, auf Wunsch mit Bestätigung). Wer einen öffnet, sieht die Notiz sofort in Orbit – <b>auch ohne Konto</b>. Mit dem Bearbeiten-Link schreibt ihr <b>gleichzeitig</b>: Striche der anderen erscheinen nach einem Augenblick.</p>' +
      '<div class="sh-roles"><div><b>👁 Nur lesen</b><span class="muted small-text">sehen und durchblättern – nichts ändern</span></div><div><b>✏️ Mitbearbeiten</b><span class="muted small-text">gemeinsam schreiben, live</span></div></div>' +
      '<p class="lv-status muted small-text"></p><button type="button" class="btn primary" data-lv="create">Freigeben</button>';
  } else if (L.role === 'owner') {
    h += `<p class="lv-status muted small-text"></p>`;
    for (const [k, label, hint] of [['read', '👁 Nur lesen', 'Ansehen, nichts ändern'], ['edit', '✏️ Mitbearbeiten', 'gemeinsam schreiben']]) {
      h += `<div class="sh-link"><div><b>${label}</b><span class="muted small-text">${hint}</span></div>` +
        (L.links && L.links[k] ? `<button type="button" class="btn small" data-lv="send" data-k="${k}">Senden</button><button type="button" class="btn small" data-lv="copy" data-k="${k}">Kopieren</button>` : '<span class="muted small-text">Link nur auf dem Gerät, das freigegeben hat</span>') +
        (L.links && L.links[k] ? `<button type="button" class="btn small" data-pkf="${k}" title="Freigabe per Code – einmal, mehrmals oder dauerhaft">Code${typeof pkCodesFor === 'function' && pkCodesFor(n, k) ? ' (' + pkCodesFor(n, k) + ')' : ''}</button>` : '') +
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
        const r = await lvApi('POST', '', { member: { ...orbitMe }, title: n.title || '', paper: lvPaper(n) });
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
        if (typeof pkLinkRenewed === 'function') pkLinkRenewed(n, k);
        toast('Neuer Link – den alten kann niemand mehr benutzen');
        return lvRender();
      }
      case 'stop': {
        if (!confirm('Freigabe beenden? Alle Links funktionieren dann nicht mehr. Deine Notiz bleibt.')) return;
        await lvApi('DELETE', `/${L.id}`).catch((err) => { if (err.status !== 404) throw err; });
        if (typeof pkLinkStopped === 'function') pkLinkStopped(n);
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
