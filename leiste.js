// ---------- Werkzeugleiste in Notizen: Anordnung selbst festlegen ----------
// Einstellungen → Werkzeugleiste: Reihenfolge der Bereiche (Rückgängig, Werkzeuge, Favoriten, Farben,
// Größen, Zoom, Finger), Reihenfolge und Sichtbarkeit der Werkzeuge, Gruppen an/aus, Knopfgröße,
// Ausrichtung und Anzahl der Favoriten. Gespeichert in „tbLayout“.

const TB_SECTIONS = [['undo', 'Rückgängig / Wiederholen'], ['tools', 'Werkzeuge'], ['favs', 'Favoriten', 'favs'], ['colors', 'Farben'], ['sizes', 'Größen'], ['zoom', 'Zoom', 'zoom'], ['finger', 'Finger-Knopf', 'finger']];
const TB_TOOLS = [['ball', 'Kugelschreiber'], ['pen', 'Füller', 'pen'], ['brush', 'Pinsel', 'brush'], ['marker', 'Textmarker', 'marker'], ['eraser', 'Radierer'],
  ['text', 'Text', 'text'], ['shapes', 'Formen', 'shapes'], ['lasso', 'Lasso', 'lasso'], ['select', 'Auswahl-Pfeil', 'select'], ['laser', 'Laserpointer', 'laser'], ['image-insert', 'Bild einfügen', 'image'],
  ['snote', 'Side Notes', 'snote'], ['math', 'Formel', 'math'], ['graph', 'Kurven-Werkzeug', 'graph'], ['coord', 'Koordinatensystem', 'coord'],
  ['ruler-toggle', 'Lineal', 'ruler'], ['shape-toggle', 'Formerkennung-Knopf', 'shape']];
const TB_DEFAULT = { sections: TB_SECTIONS.map((x) => x[0]), tools: TB_TOOLS.map((x) => x[0]), groups: true, size: 'normal', align: 'center' };
let tbLayout = { ...TB_DEFAULT, ...(store.get('tbLayout', null) || {}) };
// neue Bereiche/Werkzeuge aus späteren Versionen hinten anhängen
for (const [id] of TB_SECTIONS) if (!tbLayout.sections.includes(id)) tbLayout.sections.push(id);
tbLayout.sections = tbLayout.sections.filter((id) => TB_SECTIONS.some((x) => x[0] === id));
// neue Werkzeuge an ihren Platz (hinter das Werkzeug davor), nicht ans Ende
TB_TOOLS.forEach(([id], k) => {
  if (tbLayout.tools.includes(id)) return;
  const prev = k > 0 ? tbLayout.tools.indexOf(TB_TOOLS[k - 1][0]) : -1;
  if (prev >= 0) tbLayout.tools.splice(prev + 1, 0, id); else tbLayout.tools.push(id);
});
tbLayout.tools = tbLayout.tools.filter((id) => TB_TOOLS.some((x) => x[0] === id));

const tbBtn = (k) => document.querySelector(`#toolbar [data-tool="${k}"]`) || document.getElementById(k);
const tbIcon = (k) => { const b = tbBtn(k), svg = b && b.querySelector('svg'); return svg ? svg.outerHTML : ''; };

function tbApply() {
  const bar = $('#toolbar');
  if (!bar) return;
  for (const id of tbLayout.sections) { const el = bar.querySelector(`[data-sec="${id}"]`); if (el) bar.append(el); }
  // Werkzeuge: Gruppen auflösen, sortieren, ggf. neu gruppieren
  tgTeardown();
  const main = $('.tools-main');
  for (const k of tbLayout.tools) { const b = tbBtn(k); if (b) main.append(b); }
  if (tbLayout.groups) tgSetup();
  bar.classList.toggle('tb-compact', tbLayout.size === 'compact');
  bar.classList.toggle('tb-large', tbLayout.size === 'large');
  bar.classList.toggle('tb-left', tbLayout.align === 'left');
  applyTools();          // ausgeblendete Werkzeuge (settings.js) und Gruppen-Köpfe aktualisieren
}
function tbSave() { store.set('tbLayout', tbLayout); tbApply(); renderSettings(); }

// ---- Einstellungen-Seite „Werkzeugleiste“ ----
function tbRow(box, { icon, name, sub, on, lock, onToggle, onMove, first, last }) {
  const row = document.createElement('div');
  row.className = 'w-row' + (on === false ? ' off' : '');
  row.innerHTML = (onToggle ? `<label class="switch"><input type="checkbox"${on ? ' checked' : ''}${lock ? ' disabled' : ''}><span></span></label>` : '<span class="w-sw-gap"></span>') +
    `<span class="w-row-ico nav-row-ico">${icon || ''}</span><span class="w-row-t"><b></b>${sub ? '<small></small>' : ''}</span>` +
    `<span class="w-move"><button type="button" class="gn-btn" data-mv="-1" aria-label="Nach oben"${first ? ' disabled' : ''}>↑</button><button type="button" class="gn-btn" data-mv="1" aria-label="Nach unten"${last ? ' disabled' : ''}>↓</button></span>`;
  row.querySelector('b').textContent = name;
  if (sub) row.querySelector('small').textContent = sub;
  if (onToggle) row.querySelector('input').addEventListener('change', (e) => onToggle(e.target.checked));
  row.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => onMove(Number(b.dataset.mv))));
  box.append(row);
}
const tbMove = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; tbSave(); };
const tbHidden = (hid) => hid && hiddenTools.has(hid);
function tbSetHidden(hid, show) { if (show) hiddenTools.delete(hid); else hiddenTools.add(hid); store.set('hiddenTools', [...hiddenTools]); applyTools(); renderSettings(); }

function renderToolbarSettings(box) {
  // Darstellung
  const h0 = document.createElement('h3');
  h0.className = 'set-title';
  h0.textContent = 'Darstellung';
  const g0 = document.createElement('div');
  g0.className = 'list-group';
  const seg = (label, hint, opts, cur, set) => {
    const row = document.createElement('div');
    row.className = 'row set-row';
    row.innerHTML = `<div class="set-label"><span>${label}</span>${hint ? `<span class="muted small-text">${hint}</span>` : ''}</div><div class="segmented small-seg"></div>`;
    for (const [v, t] of opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t;
      b.className = v === cur ? 'active' : '';
      b.addEventListener('click', () => set(v));
      row.querySelector('.segmented').append(b);
    }
    g0.append(row);
  };
  const sw = (label, hint, on, set) => {
    const row = document.createElement('div');
    row.className = 'row set-row';
    row.innerHTML = `<div class="set-label"><span>${label}</span>${hint ? `<span class="muted small-text">${hint}</span>` : ''}</div><label class="switch"><input type="checkbox"${on ? ' checked' : ''}><span></span></label>`;
    row.querySelector('input').addEventListener('change', (e) => set(e.target.checked));
    g0.append(row);
  };
  sw('Werkzeuge gruppieren', 'Schreiben, Auswählen und Mathe je als ein Knopf mit Menü – aus: alle einzeln', tbLayout.groups, (v) => { tbLayout.groups = v; tbSave(); });
  seg('Knopfgröße', '', [['compact', 'Kompakt'], ['normal', 'Normal'], ['large', 'Groß']], tbLayout.size, (v) => { tbLayout.size = v; tbSave(); });
  seg('Ausrichtung', '', [['center', 'Mitte'], ['left', 'Links']], tbLayout.align, (v) => { tbLayout.align = v; tbSave(); });
  seg('Farben & Stärke', 'Zusammen = ein Knopf, der Farben und Stärken zeigt (spart Platz). Automatisch: wenn die Leiste voll wird', [['auto', 'Automatisch'], ['split', 'Einzeln'], ['combo', 'Zusammen']], tbLayout.colors || 'auto', (v) => { tbLayout.colors = v; tbSave(); });
  seg('Anzahl Favoriten', 'Plätze für gespeicherte Werkzeuge (☆)', [[4, '4'], [6, '6'], [8, '8']], FAV_MAX, (v) => { setFavMax(v); renderSettings(); });
  box.append(h0, g0);

  // Bereiche der Leiste
  const h1 = document.createElement('h3');
  h1.className = 'set-title';
  h1.textContent = 'Aufbau der Leiste';
  const p1 = document.createElement('p');
  p1.className = 'muted small-text set-note';
  p1.textContent = 'Reihenfolge von links nach rechts. Favoriten, Zoom und Finger-Knopf lassen sich ausblenden.';
  const g1 = document.createElement('div');
  g1.className = 'list-group w-set';
  tbLayout.sections.forEach((id, i) => {
    const [, name, hid] = TB_SECTIONS.find((x) => x[0] === id);
    tbRow(g1, { name, on: hid ? !tbHidden(hid) : true, onToggle: hid ? (v) => tbSetHidden(hid, v) : null, onMove: (d) => tbMove(tbLayout.sections, i, d), first: i === 0, last: i === tbLayout.sections.length - 1 });
  });
  box.append(h1, p1, g1);

  // Werkzeuge
  const h2 = document.createElement('h3');
  h2.className = 'set-title';
  h2.textContent = 'Werkzeuge';
  const p2 = document.createElement('p');
  p2.className = 'muted small-text set-note';
  p2.textContent = 'Was du nicht brauchst, ausschalten – die Leiste wird kürzer. Kugelschreiber und Radierer bleiben immer.';
  const g2 = document.createElement('div');
  g2.className = 'list-group w-set';
  tbLayout.tools.forEach((k, i) => {
    const [, name, hid] = TB_TOOLS.find((x) => x[0] === k);
    tbRow(g2, { icon: tbIcon(k), name, on: hid ? !tbHidden(hid) : true, lock: !hid, sub: !hid ? 'bleibt immer' : '', onToggle: (v) => hid && tbSetHidden(hid, v), onMove: (d) => tbMove(tbLayout.tools, i, d), first: i === 0, last: i === tbLayout.tools.length - 1 });
  });
  box.append(h2, p2, g2);

  const foot = document.createElement('div');
  foot.className = 'w-set-foot';
  foot.innerHTML = '<button type="button" class="btn small">Standard wiederherstellen</button>';
  foot.querySelector('button').addEventListener('click', () => {
    if (!confirm('Werkzeugleiste auf den Standard zurücksetzen?')) return;
    tbLayout = { ...TB_DEFAULT, sections: TB_DEFAULT.sections.slice(), tools: TB_DEFAULT.tools.slice() };
    hiddenTools.clear();
    store.set('hiddenTools', []);
    setFavMax(4);
    tbSave();
  });
  box.append(foot);
}

tbApply();
renderSettings();

// ---------- Farbe & Stärke zusammenlegen ----------
// Bei voller Leiste (oder wenn gewählt) sind Farben und Stärken EIN Knopf: Farbpunkt mit Stärke darin.
// Antippen öffnet ein kleines Menü mit den Farbfeldern und Stärken; „Mehr …“ das große Farb-Panel.
// tbLayout.colors: 'auto' (Standard) | 'split' (einzeln) | 'combo' (zusammen)
var tbComboOn = false;
function csComboButton(key, list) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tool cs-combo';
  const c = list[colorSel[key]] || list[0], d = sizeDot(size);
  b.style.setProperty('--c', c);
  b.setAttribute('aria-label', 'Farbe und Stärke');
  b.title = 'Farbe und Stärke';
  b.innerHTML = `<span class="cs-ring"><i style="width:${d}px;height:${d}px"></i></span>`;
  b.addEventListener('click', () => csPopover(b));
  return b;
}
function csPopover(anchor) {
  const old = document.querySelector('.cs-pop');
  if (old) { old.remove(); return; }
  const pop = document.createElement('div');
  pop.className = 'cs-pop';
  const render = () => {
    const key = tool === 'marker' ? 'marker' : 'pen', list = key === 'marker' ? MARKER_COLORS : PEN_COLORS;
    pop.innerHTML = '<div class="cs-row cs-colors">' + list.map((c, i) => `<button type="button" class="tool swatch${i === colorSel[key] ? ' active' : ''}" style="--c:${c}" data-ci="${i}" aria-label="Farbe ${i + 1}"></button>`).join('') + '</div>' +
      '<div class="cs-row cs-sizes">' + sizeSlots.map((v, k) => { const d = sizeDot(v); return `<button type="button" class="tool size${k === sizeSel && v === size ? ' active' : ''}" data-sk="${k}" aria-label="Stärke ${String(v).replace('.', ',')}"><i style="width:${d}px;height:${d}px"></i></button>`; }).join('') + '</div>' +
      '<button type="button" class="cs-more" data-more>Mehr Farben &amp; Stärke …</button>';
  };
  render();
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
  pop.style.top = r.bottom + 8 + 'px';
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const key = tool === 'marker' ? 'marker' : 'pen';
    if (b.dataset.more !== undefined) { pop.remove(); if (typeof ppOpen === 'function') ppOpen(document.querySelector('#color-group .cs-combo') || anchor); return; }
    if (b.dataset.ci !== undefined) { colorSel[key] = Number(b.dataset.ci); store.set('noteColors', colorSel); }
    if (b.dataset.sk !== undefined) { const k = Number(b.dataset.sk); sizeSel = k; setSize(sizeSlots[k], true); }
    renderColors();
    render();
  });
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (pop.contains(e.target) || (e.target.closest && e.target.closest('.cs-combo'))) return;
    pop.remove();
    document.removeEventListener('pointerdown', off, true);
  }, true), 0);
}
// Passt die Leiste mit einzelnen Farben/Stärken noch gut in eine Zeile?
function tbCrowded() {
  const bar = $('#toolbar');
  if (!bar || !bar.offsetParent) return false;
  const kids = [...bar.children].filter((el) => el.offsetParent && el.getClientRects().length);
  if (!kids.length) return false;
  const tops = kids.map((el) => el.offsetTop);
  if (Math.max(...tops) - Math.min(...tops) > 8) return true;              // umgebrochen
  const cs = getComputedStyle(bar);
  const need = kids.reduce((s, el) => s + el.offsetWidth, 0) + (kids.length - 1) * 2 + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  return need > bar.clientWidth * 0.8;                                       // oder schon recht voll
}
function tbFit() {
  const mode = tbLayout.colors || 'auto';
  const want = mode === 'combo' ? true : mode === 'split' ? false : null;
  const before = tbComboOn;
  $('#toolbar') && $('#toolbar').classList.remove('tb-combo');
  if (want !== null) tbComboOn = want;
  else {
    tbComboOn = false;
    renderColors();
    tbComboOn = tbCrowded();
  }
  $('#toolbar') && $('#toolbar').classList.toggle('tb-combo', tbComboOn);
  if (tbComboOn !== before || want === null) renderColors();
}
// Bei „Automatisch“: wird die Leiste beim Werkzeugwechsel zu voll, zusammenlegen (bis zur nächsten Größenänderung)
{
  const orig = renderColors;
  renderColors = function () {
    orig();
    if ((tbLayout.colors || 'auto') === 'auto' && !tbComboOn && document.body.dataset.view === 'notes' && tbCrowded()) {
      tbComboOn = true;
      $('#toolbar').classList.add('tb-combo');
      orig();
    }
  };
}
let tbFitTimer = 0;
window.addEventListener('resize', () => { clearTimeout(tbFitTimer); tbFitTimer = setTimeout(tbFit, 150); });
window.addEventListener('viewchange', () => { if (document.body.dataset.view === 'notes') requestAnimationFrame(tbFit); });
window.addEventListener('noteopen', () => requestAnimationFrame(tbFit));
{
  const origApply = tbApply;
  tbApply = function () { origApply(); requestAnimationFrame(tbFit); };
}
requestAnimationFrame(tbFit);
