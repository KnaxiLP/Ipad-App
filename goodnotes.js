// ---------- Goodnotes-Import (.goodnotes) ----------
// Eine .goodnotes-Datei ist ein ZIP-Archiv:
//   index.events.pb   Dokument, Seiten (Größe, PDF-Hintergrund) und Ebenen
//   notes/<id>        Striche und Formen einer Ebene (Protobuf, Punktdaten LZ4-gepackt)
//   attachments/<id>  Vorlagen/PDFs als Seitenhintergrund und eingefügte Bilder
// Das Format ist nicht offen dokumentiert. Übernommen wird ohne Umweg über PDF und möglichst
// verlustfrei: Seitenformat, Vorlage als Vektor, Striche als exakte Kurven (Farbe, Dicke),
// Textmarker, Linien/Pfeile, Textfelder und Bilder als Original (JPEG/PNG) in der richtigen
// Reihenfolge. Gelöschte Elemente werden übersprungen, Unbekanntes gezählt.

// ZIP lesen (zentrales Verzeichnis, „deflate“ über DecompressionStream)
async function gnUnzip(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf);
  let e = b.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Kein ZIP-Archiv');
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const files = {}, dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true), name = dec.decode(b.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    files[name] = { method, data: b.subarray(start, start + csize) };
  }
  return async (name) => {
    const f = files[name];
    if (!f) return null;
    if (f.method === 0) return f.data;
    const s = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  };
}

// Protobuf: Nachricht → { feld: [werte] } (Zahlen, Bytes; float/double als DataView-Lesen bei Bedarf)
function gnVarint(b, s) {
  let r = 0, m = 1, c;
  do { c = b[s.i++]; r += (c & 0x7f) * m; m *= 128; } while (c >= 0x80);
  return r;
}
function gnMsg(b) {
  const out = {}, s = { i: 0 };
  while (s.i < b.length) {
    const k = gnVarint(b, s), f = Math.floor(k / 8), w = k & 7;
    let v;
    if (w === 0) v = gnVarint(b, s);
    else if (w === 1) { v = b.subarray(s.i, s.i + 8); s.i += 8; }
    else if (w === 2) { const n = gnVarint(b, s); v = b.subarray(s.i, s.i + n); s.i += n; }
    else if (w === 5) { v = b.subarray(s.i, s.i + 4); s.i += 4; }
    else break;
    (out[f] || (out[f] = [])).push(v);
  }
  return out;
}
// Datei aus Nachrichten mit vorangestellter Länge
function gnRecords(b) {
  const out = [], s = { i: 0 };
  while (s.i < b.length) { const n = gnVarint(b, s); out.push(b.subarray(s.i, s.i + n)); s.i += n; }
  return out;
}
const gnStr = (v) => (v ? new TextDecoder().decode(v) : '');
const gnF32 = (v) => (v ? new DataView(v.buffer, v.byteOffset, 4).getFloat32(0, true) : 0);
const gnSub = (m, f) => (m[f] ? gnMsg(m[f][0]) : {});

// Apples LZ4-Container: Blöcke „bv41“ (gepackt), „bv4-“ (roh), Ende „bv4$“
function gnLz4(src, size) {
  const dst = new Uint8Array(size);
  let i = 0, o = 0;
  while (i < src.length && o < size) {
    const t = src[i++];
    let l = t >> 4;
    if (l === 15) { let c; do { c = src[i++]; l += c; } while (c === 255); }
    dst.set(src.subarray(i, i + l), o); i += l; o += l;
    if (i >= src.length || o >= size) break;
    const off = src[i] | (src[i + 1] << 8); i += 2;
    let m = t & 15;
    if (m === 15) { let c; do { c = src[i++]; m += c; } while (c === 255); }
    m += 4;
    for (let k = 0; k < m; k++, o++) dst[o] = dst[o - off];
  }
  return dst;
}
function gnBv4(b) {
  const parts = [], dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 0;
  while (i + 4 <= b.length) {
    const tag = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
    if (tag === 'bv41') {
      const raw = dv.getUint32(i + 4, true), comp = dv.getUint32(i + 8, true);
      parts.push(gnLz4(b.subarray(i + 12, i + 12 + comp), raw)); i += 12 + comp;
    } else if (tag === 'bv4-') {
      const raw = dv.getUint32(i + 4, true);
      parts.push(b.subarray(i + 8, i + 8 + raw)); i += 8 + raw;
    } else break;
  }
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Typisierte Punktdaten „tpl“: Signatur wie „vA(v)A(u)…“, v = uint16, u = float32, A(x) = Anzahl + Werte
function gnTpl(b) {
  if (b.length < 9 || b[0] !== 0x74 || b[1] !== 0x70 || b[2] !== 0x6c) return null;
  let j = 8;
  while (j < b.length && b[j]) j++;
  const sig = String.fromCharCode(...b.subarray(8, j));
  if (sig.startsWith('vuA(v)A(S(uu))A(S(uuuu))')) return { sig, curves: gnCurves(b.subarray(j + 1)) };
  if (!/^[vuA()]*$/.test(sig)) return { sig, out: null };      // unbekannt
  const dv = new DataView(b.buffer, b.byteOffset + j + 1, b.length - j - 1), out = [];
  let i = 0;
  for (const t of sig.match(/A\(.\)|./g)) {
    if (t === 'v') { out.push(dv.getUint16(i, true)); i += 2; }
    else if (t === 'u') { out.push(dv.getFloat32(i, true)); i += 4; }
    else {
      const n = dv.getUint32(i, true), a = [], sz = t[2] === 'v' ? 2 : 4;
      i += 4;
      for (let k = 0; k < n; k++, i += sz) a.push(sz === 2 ? dv.getUint16(i, true) : dv.getFloat32(i, true));
      out.push(a);
    }
  }
  return { sig, out };
}

// Quadratische Kurve fein abtasten (Abstand ≤ 1 Goodnotes-Einheit) – so bleibt die Form exakt
function gnQuadTo(part, cx, cy, x1, y1, p = 0.5) {
  const [x0, y0] = part[part.length - 1];
  const n = Math.max(1, Math.min(64, Math.ceil(Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy))));
  for (let k = 1; k <= n; k++) {
    const t = k / n, u = 1 - t;
    part.push([u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1, p]);
  }
}

// Neueres Format: Dicke + Pfad aus Befehlen (0 = Start, 1 = quadratische Kurve)
// Startpunkte als (x, y), Kurven als (Kontrollpunkt x, y, Endpunkt x, y). Die Dicke ist fest
// (Goodnotes zeichnet diese Stifte ohne Druck), also geht hier nichts verloren.
function gnCurves(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 2;
  const width = dv.getFloat32(i, true); i += 4;
  const nc = dv.getUint32(i, true); i += 4;
  const cmds = [];
  for (let k = 0; k < nc; k++, i += 2) cmds.push(dv.getUint16(i, true));
  const nm = dv.getUint32(i, true); i += 4;
  const moves = [];
  for (let k = 0; k < nm; k++, i += 8) moves.push([dv.getFloat32(i, true), dv.getFloat32(i + 4, true)]);
  const nq = dv.getUint32(i, true); i += 4;
  const quads = [];
  for (let k = 0; k < nq; k++, i += 16) quads.push([0, 4, 8, 12].map((o) => dv.getFloat32(i + o, true)));
  const parts = [];
  let cur = null, mi = 0, qi = 0;
  for (const c of cmds) {
    if (c === 0) {
      const m = moves[mi++];
      if (!m) break;
      cur = [[m[0], m[1], 0.5]];
      parts.push(cur);
    } else {
      const q = quads[qi++];
      if (!q || !cur) break;
      gnQuadTo(cur, q[0], q[1], q[2], q[3]);
    }
  }
  return { width, parts: parts.filter((p) => p.length > 1 || nq === 0) };
}

function gnColor(m) {
  // Felder 1–4 = Rot, Grün, Blau, Deckkraft (0 fehlt im Protobuf → Standard 0)
  const c = [1, 2, 3, 4].map((f) => gnF32(m[f] && m[f][0]));
  const hexOf = (rgb) => '#' + rgb.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('');
  const alpha = c[3] > 0 ? Math.min(1, c[3]) : 1;
  // halb durchsichtig (Textmarker): so, wie es auf weißem Papier aussieht
  return { hex: hexOf(c.slice(0, 3)), alpha, onWhite: hexOf(c.slice(0, 3).map((x) => 1 - alpha * (1 - x))) };
}

// Abstand Punkt → Strecke
function gnSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const gnMedian = (a) => { const s = a.filter((v) => Number.isFinite(v)).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

// Ein Strich-Element (Strich oder Form) in Goodnotes-Koordinaten
function gnElement(q) {
  if (q[14] && q[14][0] === 1) return null;            // gelöscht / wegradiert
  const col = gnColor(gnSub(q, 4));
  const raw = q[2] ? gnBv4(q[2][0]) : null, t = raw && gnTpl(raw);
  const sh = gnSub(q, 9), list = gnSub(sh, 1)[1] || [];
  const base = { color: col.hex, alpha: col.alpha, onWhite: col.onWhite, flag5: !!(q[5] && q[5][0] === 1) };
  if (t && t.curves && t.curves.parts.some((p) => p.length > 1)) {
    return { ...base, kind: 'stroke', parts: t.curves.parts.filter((p) => p.length > 1), width: t.curves.width || 1.6 };
  }
  if (t && t.out && t.out.length >= 9) {
    const types = t.out[1], first = t.out[2], segs = t.out[3];
    // Klassisch mit Kurven: Start (x, y, halbe Dicke, Druck), je Abschnitt 9 Werte:
    // Kontrollpunkt (x, y, halbe Dicke), Endpunkt (x, y, halbe Dicke), 3 weitere
    if (Array.isArray(types) && types[0] === 4 && types.length > 1 && types.slice(1).every((x) => x === 5) &&
        Array.isArray(first) && first.length >= 3 && Array.isArray(segs) && segs.length === 9 * (types.length - 1)) {
      const part = [[first[0], first[1], 0.5]], rs = [first[2]];
      for (let k = 0; k < segs.length; k += 9) {
        gnQuadTo(part, segs[k], segs[k + 1], segs[k + 3], segs[k + 4]);
        rs.push(segs[k + 2], segs[k + 5]);
      }
      return { ...base, kind: 'stroke', parts: [part], width: Math.max(0.3, 2 * gnMedian(rs)) };
    }
    // Ältere Fassung: Mittellinie aus Punkten (x, y, Druck); Umriss als Punktpaare
    const pts = [];
    const rest = t.out[3], ol = t.out[8];
    if (Array.isArray(first) && first.length >= 3) pts.push([first[0], first[1], first[2]]);
    if (Array.isArray(rest)) for (let k = 0; k + 2 < rest.length; k += 3) pts.push([rest[k], rest[k + 1], rest[k + 2]]);
    if (!pts.length) return null;            // gelöscht
    let width = 1.6;
    if (Array.isArray(ol) && ol.length >= 4) {
      const ds = [];
      for (let k = 0; k + 1 < ol.length; k += 2) {
        let d = Infinity;
        if (pts.length === 1) d = Math.hypot(ol[k] - pts[0][0], ol[k + 1] - pts[0][1]);
        for (let s = 0; s + 1 < pts.length; s++) d = Math.min(d, gnSegDist(ol[k], ol[k + 1], pts[s][0], pts[s][1], pts[s + 1][0], pts[s + 1][1]));
        ds.push(d);
      }
      width = Math.max(0.3, 2 * gnMedian(ds));
    }
    return { ...base, kind: 'stroke', parts: [pts], width, pressure: true };
  }
  // Form (Linie, Pfeil, Vieleck): Punkte in Feld 9, Dicke in 9.15
  if (list.length >= 2) {
    const pts = list.map((v) => { const p = gnMsg(v); return [gnF32(p[1] && p[1][0]), gnF32(p[2] && p[2][0]), 0.5]; });
    const width = (t && t.curves && t.curves.width) || (sh[15] && gnF32(sh[15][0])) || 1.6;
    return { ...base, kind: 'shape', parts: [pts], width };
  }
  if (t && (t.curves || t.out)) return null;     // gelöscht (keine Punkte mehr)
  return { kind: 'unknown' };
}

// Textfeld (Feld 21): Position (20.1, Maßstab 20.3), Größe (32.2) und Text als Abschnitte (32.1.2,
// LZ4-gepackt): je Abschnitt Text + Stil (fett = 2, Farbe = 3, Schriftgröße = 40; -404 = Standard 24)
const GN_TEXT_SIZE = 24, GN_TEXT_LH = 1.2;
function gnTextEl(q) {
  const p20 = gnSub(q, 20), o = gnSub(p20, 1);
  const sc = (p20[3] && gnF32(p20[3][0])) || 1;
  const body = gnSub(q, 32), size = gnSub(body, 2), content = gnSub(body, 1);
  const raw = content[2] ? gnBv4(content[2][0]) : null;
  if (!raw || !raw.length) return { kind: 'unknown' };
  const runs = [];
  for (const rb of gnMsg(raw)[1] || []) {
    const r = gnMsg(rb), a = gnSub(r, 2);
    const fs = a[40] ? gnF32(a[40][0]) : 0;
    runs.push({ t: gnStr(r[1] && r[1][0]), b: !!(a[2] && a[2][0] === 1), c: a[3] ? gnColor(gnMsg(a[3][0])).hex : '#000000', fs: fs > 0 && fs < 1000 ? fs : GN_TEXT_SIZE });
  }
  if (!runs.some((r) => r.t.trim())) return null;
  return { kind: 'text', x: gnF32(o[1] && o[1][0]), y: gnF32(o[2] && o[2][0]), w: gnF32(size[1] && size[1][0]) * sc, sc, runs };
}

// Linie/Pfeil (Feld 22): 20 = Linienzug, 21 = Linie/Kurve (2 = Kontrollpunkte), je 1 = Start,
// 3 = Ende; 31 = Pfeilspitze am Ende, 30 = am Anfang; 32 = Dicke + Farbe; 4 = gelöscht
function gnLineEl(q) {
  if (q[4] && q[4][0] === 1) return null;
  const st = gnSub(q, 32), width = (st[1] && gnF32(st[1][0])) || 2, col = gnColor(gnSub(gnSub(st, 3), 1));
  const P = (m) => [gnF32(m[1] && m[1][0]), gnF32(m[2] && m[2][0])];
  const curve = !!q[21], L = gnSub(q, curve ? 21 : 20);
  const a = P(gnSub(gnSub(L, 1), 1)), b = P(gnSub(gnSub(L, 3), 1)), mids = (L[2] || []).map((v) => P(gnMsg(v)));
  let part = [[a[0], a[1], 0.5]];
  if (curve && mids.length === 1) gnQuadTo(part, mids[0][0], mids[0][1], b[0], b[1]);
  else if (curve && mids.length === 2) {
    const [c1, c2] = mids, n = Math.max(2, Math.min(96, Math.ceil(Math.hypot(c1[0] - a[0], c1[1] - a[1]) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(b[0] - c2[0], b[1] - c2[1]))));
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      part.push([u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0], u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1], 0.5]);
    }
  } else part = [a, ...mids, b].map((p) => [p[0], p[1], 0.5]);
  const parts = [part];
  // Pfeilspitze: zwei kurze Striche zurück, Richtung aus dem letzten Stück der Linie
  const head = (pts, atEnd) => {
    const tip = atEnd ? pts[pts.length - 1] : pts[0], L = Math.max(9, 4.5 * width);
    let ref = null;
    for (let i = atEnd ? pts.length - 2 : 1; atEnd ? i >= 0 : i < pts.length; i += atEnd ? -1 : 1) {
      if (Math.hypot(pts[i][0] - tip[0], pts[i][1] - tip[1]) >= L * 0.8) { ref = pts[i]; break; }
      ref = pts[i];
    }
    if (!ref) return;
    const ang = Math.atan2(tip[1] - ref[1], tip[0] - ref[0]), w = 0.5;
    parts.push([[tip[0] - L * Math.cos(ang - w), tip[1] - L * Math.sin(ang - w), 0.5], [tip[0], tip[1], 0.5], [tip[0] - L * Math.cos(ang + w), tip[1] - L * Math.sin(ang + w), 0.5]]);
  };
  if (q[31] && q[31][0] === 1) head(part, true);
  if (q[30] && q[30][0] === 1) head(part, false);
  return { kind: 'shape', parts, width, color: col.hex, alpha: col.alpha, onWhite: col.onWhite };
}

// Ebene einlesen. Neuere Dateien haben je Element einen Kopf (ID, Reihenfolge, gelöscht?,
// Anhang bei Bildern) und einen Datensatz: Strich in Feld 7, Bild als verschachtelte Nachricht
// in Feld 1, Textfeld in 21, Linie/Pfeil in 22. Die letzte Fassung zählt; die Reihenfolge
// (was liegt oben) steht im Kopf, Feld 9.
const GN_UUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
function gnLayer(b) {
  const els = new Map(), head = new Map();
  let seq = 0;
  const put = (id, el) => els.set(id, { el, seq: els.has(id) ? els.get(id).seq : seq++ });
  const uid = (v) => { const x = v ? gnStr(v) : ''; return GN_UUID.test(x) ? x : ''; };
  for (const r of gnRecords(b)) {
    const m = gnMsg(r), keys = Object.keys(m);
    const hid = m[1] && m[1][0] && m[1][0].length === 36 ? gnStr(m[1][0]) : '';
    if (hid && GN_UUID.test(hid) && (m[8] || m[9] || m[2]) && !(m[7] && m[7][0].length !== 36)) {
      head.set(hid, { del: !!(m[3] && m[3][0] === 1), z: m[9] ? m[9][0] : 0, dev: m[8] ? m[8][0] : 0, atts: [uid(m[7] && m[7][0]), uid(m[4] && m[4][0])] });
      continue;
    }
    if (m[7]) {
      const q = gnMsg(m[7][0]), id = gnStr(q[1] && q[1][0]);
      let el;
      try { el = gnElement(q); } catch { el = { kind: 'unknown' }; }
      put(id, el);
    } else if (keys.length === 1 && (m[21] || m[22] || m[9])) {
      const q = gnMsg((m[21] || m[22] || m[9])[0]), id = gnStr(q[1] && q[1][0]);
      let el;
      try { el = m[21] ? gnTextEl(q) : m[22] ? gnLineEl(q) : { kind: 'unknown' }; } catch { el = { kind: 'unknown' }; }
      put(id, el);
    } else if (keys.length === 1 && m[1]) {
      const q = gnMsg(m[1][0]), id = gnStr(q[1] && q[1][0]), fr = gnSub(q, 2);
      if (!GN_UUID.test(id) || !fr[1] || !fr[2]) continue;
      const o = gnMsg(fr[1][0]), s = gnMsg(fr[2][0]);
      put(id, q[14] && q[14][0] === 1 ? null : {
        kind: 'image', x: gnF32(o[1] && o[1][0]), y: gnF32(o[2] && o[2][0]), w: gnF32(s[1] && s[1][0]), h: gnF32(s[2] && s[2][0]), atts: [uid(q[4] && q[4][0])]
      });
    }
  }
  const out = [];
  for (const [id, { el, seq: sq }] of els) {
    const h = head.get(id);
    if (!el || (h && h.del)) continue;
    if (el.kind === 'image') el.atts = [...(h ? h.atts : []), ...el.atts].filter(Boolean);
    out.push({ el, z: h ? h.z : 0, dev: h ? h.dev : 0, sq });
  }
  out.sort((a, b) => a.z - b.z || a.dev - b.dev || a.sq - b.sq);
  return out.map((o) => o.el);
}

// ---------- Bilder: Original-JPEG übernehmen ----------
// JPEG-Kopf lesen: Größe, Farbkanäle, EXIF-Drehung
function gnJpegInfo(b) {
  if (!b || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2, orient = 1;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const mk = b[i + 1];
    if (mk === 0xff) { i++; continue; }
    if (mk === 0x01 || (mk >= 0xd0 && mk <= 0xd8)) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (mk === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216 : b[o] * 16777216 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
      const ifd = t + u32(t + 4), n = ifd + 2 < b.length ? u16(ifd) : 0;
      for (let k = 0; k < n && ifd + 14 + k * 12 < b.length; k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) orient = u16(e + 8);
      }
    }
    if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9], orient };
    }
    i += 2 + len;
  }
  return null;
}
// PNG-Kopf: Größe
function gnPngInfo(b) {
  if (!b || b.length < 33 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}
// Bild auf weißem Grund als JPEG (für Formate, die Orbit nicht direkt speichert, und als
// Ersatz im PDF-Export für PNGs)
async function gnToJpeg(bytes, max = 4096, q = 0.95) {
  const bmp = await createImageBitmap(new Blob([bytes]));
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
  return { data: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
}
// Bild-Anhang → { data, w, h, jpg? }. JPEGs und PNGs bleiben Byte für Byte erhalten (PNG mit
// Durchsichtigkeit); PNGs bekommen für den PDF-Export eine JPEG-Fassung dazu. Andere Formate
// (HEIC …) werden in voller Größe (bis 4096 px) als JPEG gespeichert.
async function gnImage(bytes, asBg) {
  const info = gnJpegInfo(bytes);
  if (info && info.comps === 3 && info.orient === 1 && info.w <= 8192 && info.h <= 8192 && bytes.length <= 12e6) {
    return { data: bytes.slice(), w: info.w, h: info.h };
  }
  const png = !asBg && gnPngInfo(bytes);
  if (png && png.w <= 8192 && png.h <= 8192 && bytes.length <= 12e6) {
    const j = await gnToJpeg(bytes, 8192, 0.92);
    return { data: bytes.slice(), w: png.w, h: png.h, jpg: j.data };
  }
  return gnToJpeg(bytes);
}

// ---------- Vorlage (PDF) als Vektor ----------
// Goodnotes-Vorlagen (kariert, liniert, gepunktet …) sind kleine PDFs aus Linien und Flächen.
// Die werden hier direkt gelesen und als Vektor übernommen: gestochen scharf in jeder Zoomstufe
// und ohne Internet. Enthält die Seite mehr (Text, Bilder, Muster), kommt null zurück und
// sie wird wie bisher als Bild übernommen.
async function gnInflate(b) {
  const s = new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function gnPdfVector(data, pageNo, W) {
  if (data.length > 4e6) return null;
  const src = new TextDecoder('latin1').decode(data);
  const objs = new Map();
  for (const m of src.matchAll(/(\d+)\s+\d+\s+obj\b/g)) {
    const s = m.index + m[0].length, e = src.indexOf('endobj', s);
    if (e > 0) objs.set(+m[1], { s, e });
  }
  const body = (n) => { const o = objs.get(n); return o ? src.slice(o.s, Math.min(o.e, o.s + 4000)) : ''; };
  const dictPart = (n) => { const b = body(n), k = b.indexOf('stream'); return k >= 0 ? b.slice(0, k) : b; };
  // Seiten in Reihenfolge (Seitenbaum ab dem Katalog)
  let root = 0;
  for (const n of objs.keys()) if (/\/Type\s*\/Catalog\b/.test(dictPart(n))) root = n;
  const pr = /\/Pages\s+(\d+)\s+\d+\s+R/.exec(dictPart(root));
  if (!pr) return null;
  const pages = [];
  const walk = (n, box, depth) => {
    if (depth > 30 || pages.length > 5000) return;
    const d = dictPart(n), mb = /\/MediaBox\s*\[([^\]]*)\]/.exec(d);
    const bx = mb ? mb[1].trim().split(/\s+/).map(Number) : box;
    if (/\/Type\s*\/Pages\b/.test(d)) {
      const k = /\/Kids\s*\[([^\]]*)\]/.exec(d);
      if (k) for (const r of k[1].matchAll(/(\d+)\s+\d+\s+R/g)) walk(+r[1], bx, depth + 1);
    } else if (/\/Type\s*\/Page\b/.test(d)) pages.push({ d, box: bx });
  };
  walk(+pr[1], null, 0);
  const pg = pages[Math.max(0, Math.min(pages.length - 1, (pageNo || 1) - 1))];
  if (!pg) return null;
  // leere Seite ohne Größe (MediaBox 0 0 0 0): geht, solange nichts darauf gezeichnet ist
  const okBox = pg.box && pg.box.length === 4 && pg.box.every((v) => Number.isFinite(v)) && pg.box[2] !== pg.box[0] && pg.box[3] !== pg.box[1];
  if (/\/Rotate\s+[1-9]/.test(pg.d)) return null;
  const cm = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(pg.d);
  if (!cm) return null;
  let content = '';
  for (const r of cm[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
    const o = objs.get(+r[1]);
    if (!o) return null;
    const head = src.slice(o.s, o.e), sm = /stream\r?\n/.exec(head);
    if (!sm) return null;
    const dict = head.slice(0, sm.index);
    const lm = /\/Length\s+(\d+)(\s+\d+\s+R)?/.exec(dict);
    let len = lm ? +lm[1] : -1;
    if (lm && lm[2]) { const v = /^\s*(\d+)/.exec(body(+lm[1])); len = v ? +v[1] : -1; }
    const start = o.s + sm.index + sm[0].length;
    if (len < 0) len = src.indexOf('endstream', start) - start;
    if (len < 0) return null;
    let bytes = data.subarray(start, start + len);
    const f = /\/Filter\s*(\/\w+|\[[^\]]*\])/.exec(dict);
    if (f) {
      if (!/^\[?\s*\/FlateDecode\s*\]?$/.test(f[1]) || /\/DecodeParms/.test(dict)) return null;
      bytes = await gnInflate(bytes);
    }
    content += new TextDecoder('latin1').decode(bytes) + '\n';
    if (content.length > 2e6) return null;
  }
  const tpl = gnPdfPaths(content, okBox ? pg.box : [0, 0, 612, 792], W);
  return tpl && (okBox || !tpl.length) ? tpl : null;
}

// Inhalts-Strom einer PDF-Seite → Vorlage (siehe tplList in notes.js)
function gnPdfPaths(content, box, W) {
  const [x0, y0, x1, y1] = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])];
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  const S = W / (x1 - x0);
  const r2 = (v) => Math.round(v * 100) / 100;
  const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
  const toRgb = (a) => (a.length === 1 ? [a[0], a[0], a[0]] : a.length === 3 ? a : a.length === 4 ? [0, 1, 2].map((i) => (1 - a[i]) * (1 - a[3])) : null);
  let gs = { m: [1, 0, 0, 1, 0, 0], fill: '#000000', stroke: '#000000', w: 1, cap: 0, join: 0, dash: [] };
  const stack = [], out = [];
  let path = [], ops = [], total = 0, cur = null, start = null;
  const pt = (x, y) => {
    const m = gs.m;
    return [r2((m[0] * x + m[2] * y + m[4] - x0) * S), r2((y1 - (m[1] * x + m[3] * y + m[5])) * S)];
  };
  const scale = () => Math.sqrt(Math.abs(gs.m[0] * gs.m[3] - gs.m[1] * gs.m[2])) * S;
  const paint = (fill, stroke, eo) => {
    if (path.length) {
      const it = {};
      if (fill) { it.fill = gs.fill; if (eo) it.eo = 1; }
      if (stroke) {
        it.stroke = gs.stroke; it.w = r2(Math.max(0.2, gs.w * scale()));
        if (gs.cap) it.cap = gs.cap;
        if (gs.join) it.join = gs.join;
        if (gs.dash.some((v) => v > 0)) it.dash = gs.dash.map((v) => r2(v * scale()));
      }
      const key = JSON.stringify({ ...it, d: 0 }), last = out[out.length - 1];
      if (last && last.key === key) last.it.d.push(...path);
      else out.push({ key, it: { ...it, d: path } });
      total += path.length;
    }
    path = [];
  };
  const tok = /\s*(?:%[^\r\n]*|(\[)|(\])|(<<)|(>>)|(\/[^\s/[\]()<>{}%]*)|([+-]?(?:\d+\.?\d*|\.\d+))|(\(|<[0-9A-Fa-f\s]*>)|([A-Za-z'"*][A-Za-z0-9'"*]*)|(\S))/y;
  let arr = null, dictDepth = 0, m;
  while (tok.lastIndex < content.length && (m = tok.exec(content))) {
    if (m[0].trim() === '' ) { if (tok.lastIndex >= content.length) break; continue; }
    if (m[3]) { dictDepth++; continue; }
    if (m[4]) { dictDepth = Math.max(0, dictDepth - 1); if (!dictDepth) ops.push({ dict: 1 }); continue; }
    if (dictDepth) { if (m[7] && m[7] === '(') return null; continue; }
    if (m[1]) { arr = []; continue; }
    if (m[2]) { ops.push(arr || []); arr = null; continue; }
    if (m[6] !== undefined) { (arr || ops).push(+m[6]); continue; }
    if (m[5] !== undefined) { (arr || ops).push({ name: m[5] }); continue; }
    if (m[7] || m[9]) return null;                  // Text-Strings, Unbekanntes
    const op = m[8], n = ops.filter((v) => typeof v === 'number');
    const a = ops;
    ops = [];
    switch (op) {
      case 'q': stack.push(JSON.stringify(gs)); if (stack.length > 64) return null; break;
      case 'Q': if (stack.length) gs = JSON.parse(stack.pop()); break;
      case 'cm': {
        if (n.length !== 6) return null;
        const [a1, b1, c1, d1, e1, f1] = n, [A, B, C, D, E, F] = gs.m;
        gs.m = [a1 * A + b1 * C, a1 * B + b1 * D, c1 * A + d1 * C, c1 * B + d1 * D, e1 * A + f1 * C + E, e1 * B + f1 * D + F];
        break;
      }
      case 'm': cur = start = pt(n[0], n[1]); path.push(['M', ...cur]); break;
      case 'l': cur = pt(n[0], n[1]); path.push(['L', ...cur]); break;
      case 'c': { const p1 = pt(n[0], n[1]), p2 = pt(n[2], n[3]); cur = pt(n[4], n[5]); path.push(['C', ...p1, ...p2, ...cur]); break; }
      case 'v': { const p2 = pt(n[0], n[1]), p1 = cur || p2; cur = pt(n[2], n[3]); path.push(['C', ...p1, ...p2, ...cur]); break; }
      case 'y': { const p1 = pt(n[0], n[1]); cur = pt(n[2], n[3]); path.push(['C', ...p1, ...cur, ...cur]); break; }
      case 'h': path.push(['Z']); cur = start; break;
      case 're': {
        const [x, y, w, h] = n;
        path.push(['M', ...pt(x, y)], ['L', ...pt(x + w, y)], ['L', ...pt(x + w, y + h)], ['L', ...pt(x, y + h)], ['Z']);
        cur = start = pt(x, y);
        break;
      }
      case 'f': case 'F': paint(true, false, false); break;
      case 'f*': paint(true, false, true); break;
      case 'S': paint(false, true); break;
      case 's': path.push(['Z']); paint(false, true); break;
      case 'B': paint(true, true, false); break;
      case 'B*': paint(true, true, true); break;
      case 'b': path.push(['Z']); paint(true, true, false); break;
      case 'b*': path.push(['Z']); paint(true, true, true); break;
      case 'n': path = []; break;
      case 'W': case 'W*': break;                 // Zuschnitt (bei Vorlagen die Seite selbst)
      case 'w': gs.w = n[0] || 0; break;
      case 'J': gs.cap = [0, 1, 2].includes(n[0]) ? n[0] : 0; break;
      case 'j': gs.join = [0, 1, 2].includes(n[0]) ? n[0] : 0; break;
      case 'd': gs.dash = Array.isArray(a[0]) ? a[0].filter((v) => typeof v === 'number') : []; break;
      case 'g': case 'rg': case 'k': case 'G': case 'RG': case 'K':
      case 'sc': case 'scn': case 'SC': case 'SCN': {
        if (a.some((v) => v && v.name)) return null;     // Muster, Verläufe
        const rgb = toRgb(n);
        if (!rgb) return null;
        if (op === op.toLowerCase()) gs.fill = hex(rgb); else gs.stroke = hex(rgb);
        break;
      }
      case 'cs': case 'CS': {
        const nm = a[0] && a[0].name;
        if (nm === '/Pattern') return null;
        if (nm === '/DeviceGray' || nm === '/DeviceRGB' || nm === '/DeviceCMYK' || nm === '/G' || nm === '/RGB' || nm === '/CMYK') {
          if (op === 'cs') gs.fill = '#000000'; else gs.stroke = '#000000';
        }
        break;
      }
      case 'M': case 'ri': case 'i': case 'gs': case 'BMC': case 'BDC': case 'EMC': case 'MP': case 'DP': case 'BX': case 'EX': break;
      default: return null;                         // Text, Bilder, Formulare … → als Bild übernehmen
    }
    if (total > 80000) return null;
  }
  return out.map((o) => o.it);      // leer = weiße Seite
}

// PDF-Seite als Bild (Seite `n`, ab 1) – nur noch für Seiten mit Text/Bildern im Hintergrund
async function gnPdfBg(lib, cache, data, n) {
  let pdf = cache.get(data);
  if (!pdf) { pdf = await lib.getDocument({ data: data.slice() }).promise; cache.set(data, pdf); }
  const page = await pdf.getPage(Math.max(1, Math.min(pdf.numPages, n || 1)));
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: (IMPORT_WIDTH * 1.5) / base.width });
  const c = document.createElement('canvas');
  c.width = Math.round(viewport.width);
  c.height = Math.round(viewport.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvasToBg(c, 0.92);
}

// letzte Hex-Stelle der ID als Zahl: die Strich-Datei einer Ebene hat meist die Ebenen-ID + 1
const gnIdNum = (id) => parseInt(id.replace(/-/g, '').slice(-12), 16);

async function readGoodnotes(file, maxPages) {
  if (typeof DecompressionStream === 'undefined') throw new Error('Dieser Browser kann keine ZIP-Dateien entpacken (iPadOS 16.4 oder neuer nötig)');
  toast('Goodnotes-Datei wird gelesen …');
  const get = await gnUnzip(await file.arrayBuffer());
  const ev = await get('index.events.pb');
  if (!ev) throw new Error('Keine Goodnotes-Datei');
  let title = '';
  const pages = new Map(), layers = new Map(), order = [];
  for (const r of gnRecords(ev)) {
    const m = gnMsg(r);
    if (m[30]) { const d = gnMsg(m[30][0]); title = gnStr(gnSub(d, 2)[1] && gnSub(d, 2)[1][0]) || title; }
    if (m[31]) { const d = gnMsg(m[31][0]); title = gnStr(gnSub(d, 2)[1] && gnSub(d, 2)[1][0]) || title; }
    if (m[2]) {
      const p = gnMsg(m[2][0]), id = gnStr(p[2] && p[2][0]), sz = gnSub(p, 8);
      if (!pages.has(id)) order.push(id);
      pages.set(id, { id, att: gnStr(p[4] && p[4][0]), attPage: p[5] ? p[5][0] : 1, w: gnF32(sz[1] && sz[1][0]) || 595, h: gnF32(sz[2] && sz[2][0]) || 842 });
    }
    // Blatt angelegt (54) oder geändert (3): 3 = Papier (Seiten-Eintrag), 4 = Sortierschlüssel
    for (const f of [54, 3]) if (m[f]) {
      const l = gnMsg(m[f][0]), lid = gnStr(l[2] && l[2][0]);
      if (!lid) continue;
      const pg = gnStr(gnSub(l, 3)[1] && gnSub(l, 3)[1][0]), key = gnStr(gnSub(l, 4)[1] && gnSub(l, 4)[1][0]);
      const o = layers.get(lid) || { lid, pg: '', key: '', seq: layers.size };
      if (pg) o.pg = pg;
      if (key) o.key = key;
      layers.set(lid, o);
    }
  }
  // Aufbau: Ein „Blatt“ (Ebene, 54) ist eine Seite im Heft, mit Sortierschlüssel; der
  // Seiten-Eintrag (2) ist nur das Papier (Größe, Vorlage) – mehrere Blätter können sich eins
  // teilen. Die Striche eines Blatts liegen in notes/<Blatt-ID + 1>.
  const noteFiles = gnRecords((await get('index.notes.pb')) || new Uint8Array()).map((r) => { const m = gnMsg(r); return { id: gnStr(m[1] && m[1][0]), path: gnStr(m[2] && m[2][0]) }; });
  const sheets = [...layers.values()].filter((l) => pages.has(l.pg))
    .sort((a, b) => (a.key && b.key && a.key !== b.key ? (a.key < b.key ? -1 : 1) : a.seq - b.seq));
  const bySheet = new Map();
  let list;
  if (sheets.length) {
    noteFiles.forEach((nf) => {
      let sh = layers.has(nf.id) ? nf.id : '';
      if (!sh) for (const lid of layers.keys()) if (lid.slice(0, 24) === nf.id.slice(0, 24) && gnIdNum(nf.id) - gnIdNum(lid) === 1) sh = lid;
      if (sh) (bySheet.get(sh) || bySheet.set(sh, []).get(sh)).push(nf.path);
    });
    list = sheets.map((l) => ({ pg: l.pg, paths: bySheet.get(l.lid) || [] }));
  } else {
    // ältere Dateien ohne Blatt-Einträge: Strich-Datei k gehört zu Seite k
    list = order.map((id, k) => ({ pg: id, paths: [] }));
    noteFiles.forEach((nf, k) => { const e = list.length === 1 ? list[0] : list[k]; if (e) e.paths.push(nf.path); });
  }
  const ids = list.slice(0, maxPages);
  const out = [];
  let skipped = 0, lib = null, rastered = 0;
  const pdfCache = new Map(), attData = new Map(), tplCache = new Map(), imgCache = new Map();
  const att = async (id) => {
    if (!attData.has(id)) attData.set(id, await get('attachments/' + id));
    return attData.get(id);
  };
  for (let n = 0; n < ids.length; n++) {
    const pg = pages.get(ids[n].pg);
    toast(`Seite ${n + 1} von ${ids.length} …`);
    // Seitenformat übernehmen: Breite = Orbit-Seite, Höhe im selben Verhältnis
    const k = PAGE_W / pg.w, H = Math.round(pg.h * k * 10) / 10;
    const page = { strokes: [] };
    if (Math.abs(H - PAGE_H) > 0.5) page.h = H;
    const full = { x: 0, y: 0, width: PAGE_W, height: H };
    if (pg.att) {
      const data = await att(pg.att);
      if (data && String.fromCharCode(...data.subarray(0, 4)) === '%PDF') {
        const key = pg.att + '#' + pg.attPage;
        if (!tplCache.has(key)) {
          let tpl = null;
          try { tpl = await gnPdfVector(data, pg.attPage, PAGE_W); } catch { tpl = null; }
          tplCache.set(key, tpl);
        }
        const tpl = tplCache.get(key);
        if (tpl) { if (tpl.length) page.tpl = tpl; }
        else {
          if (!lib) {
            try { lib = await pdfLib(); } catch { throw new Error('Für den PDF-Hintergrund braucht der Import beim ersten Mal Internet'); }
          }
          page.bg = Object.assign(await gnPdfBg(lib, pdfCache, data, pg.attPage), full);
          rastered++;
        }
      } else if (data && gnJpegInfo(data)) {
        const im = await gnImage(data, true);
        page.bg = { data: im.data, w: im.w, h: im.h, ...full };
      }
    }
    for (const path of ids[n].paths) {
      const b = await get(path);
      if (!b) continue;
      for (const el of gnLayer(b)) {
        if (el.kind === 'unknown') { skipped++; continue; }
        if (el.kind === 'image') {
          let im = null;
          for (const id of el.atts) {
            if (!imgCache.has(id)) {
              const bytes = await att(id);
              let r = null;
              try { r = bytes ? await gnImage(bytes) : null; } catch { r = null; }
              imgCache.set(id, r);
            }
            if ((im = imgCache.get(id))) break;
          }
          if (!im) { skipped++; continue; }
          page.strokes.push({ tool: 'image', x: el.x * k, y: el.y * k, w: el.w * k, h: el.h * k, data: im.data, pw: im.w, ph: im.h, ...(im.jpg ? { jpg: im.jpg } : {}) });
          continue;
        }
        if (el.kind === 'text') { page.strokes.push(gnTextToOrbit(el, k)); continue; }
        const w = el.width * k;
        const marker = el.alpha < 0.95 || (el.flag5 && el.width >= 6);
        for (const part of el.parts) {
          const pts = [];
          for (const [x, y, p] of part) pts.push(Math.round(x * k * 100) / 100, Math.round(y * k * 100) / 100, Math.round(Math.max(0, Math.min(1, p)) * 100) / 100);
          page.strokes.push(marker
            ? { tool: 'marker', color: el.onWhite, size: Math.max(0.2, w / BASE_WIDTH.marker), pts, shape: true }
            : el.pressure
              ? { tool: 'pen', color: el.color, size: Math.max(0.3, w / BASE_WIDTH.pen), pts }
              // feste Dicke, Form schon fertig geglättet → exakt so übernehmen
              : { tool: 'pen', style: 'ball', color: el.color, size: Math.max(0.3, w / BASE_WIDTH.pen), pts, shape: true });
        }
      }
    }
    out.push(page);
  }
  return { pages: out, total: list.length, title, skipped, rastered };
}

// Goodnotes-Textfeld → Orbit-Textfeld (Absätze mit fett/Farbe; Tabs → Leerzeichen bis zum
// nächsten Tabstopp alle 28 pt wie auf dem iPad; Zeilenabstand wie in Goodnotes)
function gnTextToOrbit(el, k) {
  const sizes = new Map(), colors = new Map();
  for (const r of el.runs) {
    const n = r.t.replace(/\s/g, '').length;
    sizes.set(r.fs, (sizes.get(r.fs) || 0) + n);
    colors.set(r.c, (colors.get(r.c) || 0) + n);
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const fs = Math.round(top(sizes) * el.sc * k * 100) / 100, color = top(colors);
  const tabW = 28 * el.sc * k, spaceW = (st) => measure(' ', fontOf(st, fs)) || fs * 0.28;
  const paras = [{ spans: [] }];
  let cw = 0;
  for (const r of el.runs) {
    const st = { b: r.b || undefined };
    const pieces = r.t.split('\n');
    pieces.forEach((piece, i) => {
      if (i > 0) { paras.push({ spans: [] }); cw = 0; }
      let out = '';
      for (const seg of piece.split(/(\t)/)) {
        if (seg === '\t') {
          const stop = (Math.floor(cw / tabW + 1e-6) + 1) * tabW;
          const n = Math.max(1, Math.round((stop - cw) / spaceW(st)));
          out += ' '.repeat(n);
          cw += n * spaceW(st);
        } else if (seg) { out += seg; cw += measure(seg, fontOf(st, fs)); }
      }
      if (out) {
        const sp = { t: out };
        if (r.b) sp.b = true;
        if (r.c !== color) sp.c = r.c;
        paras[paras.length - 1].spans.push(sp);
      }
    });
  }
  while (paras.length > 1 && !paras[paras.length - 1].spans.length) paras.pop();
  paras.forEach((p) => { if (!p.spans.length) p.spans.push({ t: '' }); });
  return {
    tool: 'text', x: Math.round(el.x * k * 100) / 100, y: Math.round(el.y * k * 100) / 100,
    w: Math.max(fs, Math.round((el.w * k * 1.04 + 2) * 100) / 100), size: fs, color, lh: GN_TEXT_LH,
    text: paras.map((p) => p.spans.map((x) => x.t).join('')).join('\n'), paras
  };
}

async function importGoodnotes(file, asNote) {
  const room = asNote || isEmpty(note) ? MAX_PAGES : MAX_PAGES - note.pages.length;
  if (room <= 0) return toast('Diese Notiz hat schon die maximale Seitenzahl');
  const r = await readGoodnotes(file, room);
  if (!r.pages.length) return toast('Keine Seiten gefunden');
  const title = r.title || file.name.replace(/\.goodnotes$/i, '');
  if (asNote) {
    const n = newNote();
    n.title = title.slice(0, 40);
    n.paper = 'blank';
    n.folder = note && note.folder;
    n.pages = r.pages;
    await noteDb.put(n);
    await openNote(n);
  } else {
    if (isEmpty(note)) { note.paper = 'blank'; }
    insertPages(r.pages, title);
  }
  toast(pagesMsg(r.pages.length, r.total) + (r.skipped ? ` · ${r.skipped} unbekannte${r.skipped === 1 ? 's Element' : ' Elemente'} nicht übernommen` : ''));
}
