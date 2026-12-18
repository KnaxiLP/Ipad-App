// ---------- Chemie-Modus für Textfelder ----------
// In einem Textfeld mit Chemie-Modus (t.chem) werden Formeln beim Tippen umgewandelt, sobald das
// Wort fertig ist (Leerzeichen, Satzzeichen, Enter, Schließen):
//   Fe2O3 → Fe₂O₃   H3O+ → H₃O⁺   SO4^2- → SO₄²⁻   Mg2+ → Mg²⁺   Ca(OH)2 → Ca(OH)₂   2e- → 2e⁻
// Ladung ohne ^: ein einzelnes Element nimmt die Zahl als Ladung (Fe3+ → Fe³⁺); bei mehreren
// Elementen ist eine einzelne Zahl Index (NH4+ → NH₄⁺), bei zwei Ziffern die letzte Ladung
// (SO42- → SO₄²⁻). Wörter, die keine Formel sind, bleiben unverändert.
// Dazu der Knopf „OZ“: Oxidationszahl klein über ein Atom setzen (span.o, siehe notes.js).

const CHEM_EL = new Set(('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr ' +
  'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt ' +
  'Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' '));
const CHEM_SUB = '₀₁₂₃₄₅₆₇₈₉', CHEM_SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const chemDigit = (ch) => { let i = CHEM_SUB.indexOf(ch); if (i >= 0) return String(i); i = CHEM_SUP.indexOf(ch); return i >= 0 ? String(i) : /\d/.test(ch) ? ch : ''; };
const chemSub = (d) => d.replace(/\d/g, (x) => CHEM_SUB[x]);
const chemSup = (d) => d.replace(/\d/g, (x) => CHEM_SUP[x]).replace(/[+]/g, '⁺').replace(/[-−]/g, '⁻');
const CHEM_TOKEN = /[A-Za-z0-9()[\]^+\-−⁰-⁹₀-₉⁺⁻¹²³]+/g;

// Ein Wort → Formel mit tief-/hochgestellten Zeichen, oder null (keine Formel)
function chemFormat(tok) {
  if (!tok) return null;
  // Wort mit Bindestrich („CO2-Ausstoß“): nur den Teil davor
  const dash = tok.match(/^(.+?)-(?=[A-Za-zÄÖÜäöü]{2})/);
  if (dash && !/[+\-−]$/.test(tok)) { const f = chemFormat(dash[1]); return f ? f + tok.slice(dash[1].length) : null; }
  let i = 0, out = '';
  // Koeffizient vorne bleibt normal
  while (i < tok.length && /\d/.test(tok[i])) out += tok[i++];
  // Elektron: e- / 2e-
  const rest = tok.slice(i);
  if (/^e(\^)?[-−⁻]$/.test(rest)) return out + 'e⁻';
  const units = [];          // { sym, digits } – digits: Index-Ziffern (normal geschrieben)
  let elements = 0, paren = false;
  while (i < tok.length) {
    const ch = tok[i];
    if (/[A-Z]/.test(ch)) {
      const two = tok.slice(i, i + 2);
      let sym = '';
      if (/^[A-Z][a-z]$/.test(two) && CHEM_EL.has(two)) sym = two;
      else if (CHEM_EL.has(ch)) sym = ch;
      else return null;
      i += sym.length;
      elements++;
      units.push({ sym, digits: '' });
    } else if ('()[]'.includes(ch)) {
      paren = true;
      i++;
      units.push({ sym: ch, digits: '' });
    } else break;
    while (i < tok.length && chemDigit(tok[i]) && CHEM_SUP.indexOf(tok[i]) < 0) units[units.length - 1].digits += chemDigit(tok[i++]);
  }
  if (!elements) return null;
  // Rest: Ladung – ^…, hochgestellte Ziffern und/oder ein Vorzeichen; sonst keine Formel
  let tail = tok.slice(i), charge = '';
  if (tail) {
    const m = tail.match(/^\^?([0-9⁰-⁹¹²³]*)([+\-−⁺⁻]?)$/);
    if (!m || (!m[1] && !m[2]) || (m[1] && !m[2] && tail[0] !== '^' && !/[⁰-⁹¹²³]/.test(m[1]))) return null;
    charge = [...m[1]].map(chemDigit).join('') + (m[2] ? (/[+⁺]/.test(m[2]) ? '+' : '-') : '');
    if (tail[0] !== '^' && !/[⁰-⁹¹²³]/.test(m[1]) && !m[1]) {
      // nur Vorzeichen: Ziffern direkt davor aufteilen (Fe3+ / NH4+ / SO42-)
      const last = units[units.length - 1];
      if (last.digits && /[+-]$/.test(charge)) {
        const single = (elements === 1 && !paren) || last.sym === ']';   // Fe3+, [Fe(CN)6]3-
        if (single) { charge = last.digits + charge; last.digits = ''; }
        else if (last.digits.length >= 2) { charge = last.digits.slice(-1) + charge; last.digits = last.digits.slice(0, -1); }
      }
    }
  }
  const body = units.map((u) => u.sym + chemSub(u.digits)).join('');
  const res = out + body + chemSup(charge);
  return res === tok ? null : res;
}
function chemFormatText(s) {
  return String(s).replace(CHEM_TOKEN, (tok) => chemFormat(tok) || tok);
}

// Beim Tippen: das gerade beendete Wort umwandeln (Schreibmarke bleibt dahinter)
const CHEM_END = /[\s,;:.!?)\]→←⇌]/;
function chemInput(ev) {
  if (!editor || !editor.t.chem || ev.isComposing) return;
  const s = getSelection();
  if (ev.inputType === 'insertParagraph') {
    // Enter: Absatz davor komplett
    const [b] = selectedBlocks();
    const prev = b && b.previousElementSibling;
    if (prev) chemFixNodes(prev);
    return;
  }
  if (ev.inputType !== 'insertText' || !s.isCollapsed || !ev.data) return;
  const node = s.anchorNode, off = s.anchorOffset;
  // Ziffer direkt hinter einem Atom mit Oxidationszahl (Fe⁺³|2) → gleich tiefgestellt
  if (/^\d$/.test(ev.data) && node && node.nodeType === 3 && node.previousSibling && node.previousSibling.classList && node.previousSibling.classList.contains('oz') &&
      /^\u200b?[₀-₉]*\d$/.test(node.data.slice(0, off))) {
    node.data = node.data.slice(0, off - 1) + CHEM_SUB[ev.data] + node.data.slice(off);
    s.collapse(node, off);
    return;
  }
  if (!CHEM_END.test(ev.data.slice(-1))) return;
  if (!node || node.nodeType !== 3 || node.parentElement.closest('.oz')) return;
  const before = node.data.slice(0, off - ev.data.length);
  const m = before.match(/[A-Za-z0-9()[\]^+\-−⁰-⁹₀-₉⁺⁻¹²³]+$/);
  if (!m) return;
  const f = chemFormat(m[0]);
  if (!f) return;
  const start = before.length - m[0].length;
  node.data = node.data.slice(0, start) + f + node.data.slice(before.length);
  s.collapse(node, off - m[0].length + f.length);
}
function chemFixNodes(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) if (!n.parentElement.closest('.oz')) { const f = chemFormatText(n.data); if (f !== n.data) n.data = f; }
}
// beim Schließen: alles umwandeln (auch das letzte Wort ohne Leerzeichen dahinter)
function chemCommit(paras) {
  for (const p of paras) p.spans.forEach((sp, i) => {
    if (sp.o) return;
    // Index direkt hinter einem Atom mit Oxidationszahl
    if (i > 0 && p.spans[i - 1].o) sp.t = sp.t.replace(/^\d+/, (d) => chemSub(d));
    sp.t = chemFormatText(sp.t);
  });
}

// ---------- Oxidationszahl über ein Atom ----------
const OZ_VALUES = ['−4', '−3', '−2', '−1', '0', '+1', '+2', '+3', '+4', '+5', '+6', '+7'];
function ozPopover(btn) {
  document.querySelectorAll('.oz-pop').forEach((x) => x.remove());
  if (!editor) return;
  const target = ozTarget();
  if (!target) return toast('Schreibmarke hinter ein Atom setzen (z. B. „Fe|“) oder ein Atom markieren');
  const pop = document.createElement('div');
  pop.className = 'oz-pop';
  pop.innerHTML = `<div class="oz-pop-h">Oxidationszahl für <b>${escXml(target.text)}</b></div><div class="oz-grid">` +
    OZ_VALUES.map((v) => `<button type="button" data-oz="${v}"${target.cur === v ? ' class="on"' : ''}>${v}</button>`).join('') + '</div>' +
    (target.cur ? '<button type="button" class="oz-del" data-oz="">Entfernen</button>' : '');
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
  pop.style.top = (r.bottom + 6) + 'px';
  pop.addEventListener('pointerdown', (e) => { barTouch = performance.now(); e.preventDefault(); });
  pop.addEventListener('mousedown', (e) => e.preventDefault());
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    ozApply(ozTarget(), b.dataset.oz);
    pop.remove();
  });
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
}
// Worauf die Oxidationszahl kommt: bestehende OZ, Markierung oder das Atom vor der Schreibmarke
function ozTarget() {
  const s = getSelection();
  if (!editor || !s.rangeCount || !editor.ed.contains(s.anchorNode)) return null;
  const el = s.anchorNode.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode;
  const oz = el && el.closest('.oz');
  if (oz && editor.ed.contains(oz)) return { el: oz, text: oz.textContent, cur: oz.dataset.oz };
  if (!s.isCollapsed) {
    const text = s.toString();
    if (!text.trim() || text.length > 12 || /\n/.test(text)) return null;
    return { range: s.getRangeAt(0).cloneRange(), text };
  }
  const node = s.anchorNode, off = s.anchorOffset;
  if (node.nodeType !== 3) return null;
  const before = node.data.slice(0, off);
  // Atom-Symbol vor der Schreibmarke, gern mit Index (Fe₂ → OZ über „Fe“)
  const m = before.match(/([A-Z][a-z]?)([₀-₉]*)$/);
  if (!m || !CHEM_EL.has(m[1])) return null;
  const r = document.createRange();
  r.setStart(node, off - m[0].length);
  r.setEnd(node, off - m[2].length);
  return { range: r, text: m[1] };
}
function ozApply(target, v) {
  if (!target || !editor) return;
  const s = getSelection();
  if (target.el) {
    if (!v) {                                   // entfernen: Inhalt bleibt
      const p = target.el.parentNode, last = target.el.lastChild;
      while (target.el.firstChild) p.insertBefore(target.el.firstChild, target.el);
      target.el.remove();
      if (last) { s.removeAllRanges(); const r = document.createRange(); r.setStartAfter(last); r.collapse(true); s.addRange(r); }
    } else target.el.dataset.oz = v;
  } else if (v) {
    const span = document.createElement('span');
    span.className = 'oz';
    span.dataset.oz = v;
    try { target.range.surroundContents(span); } catch { span.append(target.range.extractContents()); target.range.insertNode(span); }
    // Schreibmarke hinter das Atom, außerhalb der OZ (sonst bekäme Weitergetipptes die Zahl auch)
    let after = span.nextSibling;
    if (!after || after.nodeType !== 3) { after = document.createTextNode('​'); span.after(after); }
    else if (!after.data.startsWith('​')) after.data = '​' + after.data;
    const r = document.createRange();
    const n = span.nextSibling;
    let off = 1;
    // hinter Index-Ziffern (Fe₂) weiterschreiben
    while (off < n.data.length && CHEM_SUB.includes(n.data[off])) off++;
    r.setStart(n, off);
    r.collapse(true);
    s.removeAllRanges();
    s.addRange(r);
  }
  if (typeof edFocus === "function") edFocus(); else editor.ed.focus();
  editor.ed.dispatchEvent(new Event('input'));
}
