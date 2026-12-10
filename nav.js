// ---------- Navigation links bearbeiten ----------
// Reihenfolge und welche Einträge zu sehen sind – direkt in der Leiste („Bearbeiten“, dann am ≡
// ziehen und mit dem Auge aus-/einblenden) oder unter Einstellungen → Darstellung.
// Start und Einstellungen bleiben immer sichtbar, damit man nie festsitzt.

const NAV_FIXED = new Set(['home', 'settings']);
const navBox = document.querySelector('.sidebar');
const navItems = () => [...navBox.querySelectorAll('.nav-item')];
const NAV_DEFAULT = navItems().map((b) => b.dataset.view);
let navCfg = store.get('navCfg', null);   // [{ view, hidden }]

function navNormalize() {
  let list = Array.isArray(navCfg) ? navCfg.filter((x) => NAV_DEFAULT.includes(x.view)) : [];
  for (const v of NAV_DEFAULT) if (!list.some((x) => x.view === v)) list.push({ view: v, hidden: false });   // neue Einträge
  list.forEach((x) => { if (NAV_FIXED.has(x.view)) x.hidden = false; });
  navCfg = list;
}
const navName = (v) => (navBox.querySelector(`.nav-item[data-view="${v}"] span:last-child`) || {}).textContent || v;
function navApply() {
  navNormalize();
  const byView = new Map(navItems().map((b) => [b.dataset.view, b]));
  for (const x of navCfg) {
    const b = byView.get(x.view);
    if (!b) continue;
    navBox.insertBefore(b, navEditBtn);
    b.classList.toggle('nav-off', !!x.hidden);
  }
}
function navSave() { store.set('navCfg', navCfg); navApply(); renderNavSettings(); }

// ---- Bearbeiten direkt in der Leiste ----
const navEditBtn = document.createElement('button');
navEditBtn.type = 'button';
navEditBtn.className = 'nav-edit-btn';
navEditBtn.textContent = 'Bearbeiten';
navBox.append(navEditBtn);
let navEditing = false;
function navSetEdit(on) {
  navEditing = on;
  navBox.classList.toggle('nav-editing', on);
  navEditBtn.textContent = on ? 'Fertig' : 'Bearbeiten';
  navItems().forEach((b) => {
    let tools = b.querySelector('.nav-tools');
    if (on && !tools) {
      tools = document.createElement('span');
      tools.className = 'nav-tools';
      const fixed = NAV_FIXED.has(b.dataset.view);
      tools.innerHTML = (fixed ? '<i class="nav-eye fixed" title="Bleibt immer sichtbar"></i>' : '<i class="nav-eye" role="button" tabindex="0" aria-label="Ein- oder ausblenden"></i>') +
        '<i class="nav-grip" aria-label="Ziehen zum Verschieben"></i>';
      b.append(tools);
    }
    if (!on && tools) tools.remove();
  });
}
navEditBtn.addEventListener('click', () => navSetEdit(!navEditing));
// im Bearbeiten-Modus: Tippen auf das Auge blendet aus/ein, sonst kein Wechsel der Ansicht
navBox.addEventListener('click', (e) => {
  if (!navEditing) return;
  const b = e.target.closest('.nav-item');
  if (!b) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  if (e.target.closest('.nav-eye:not(.fixed)')) {
    const x = navCfg.find((y) => y.view === b.dataset.view);
    if (x) { x.hidden = !x.hidden; navSave(); }
  }
}, true);
// am Griff ziehen = Reihenfolge ändern (Finger, Stift, Maus)
navBox.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.nav-grip');
  if (!navEditing || !grip) return;
  e.preventDefault();
  const item = grip.closest('.nav-item');
  const horiz = getComputedStyle(navBox).flexDirection === 'row';   // schmal: Leiste unten, waagerecht
  item.classList.add('nav-dragging');
  // auf Fenster-Ebene: beim Umhängen im DOM ginge eine Zeiger-Bindung am Griff verloren
  const id = e.pointerId;
  const move = (ev) => {
    if (ev.pointerId !== id) return;
    ev.preventDefault();
    const pos = horiz ? ev.clientX : ev.clientY;
    for (const other of navItems()) {
      if (other === item) continue;
      const r = other.getBoundingClientRect(), mid = horiz ? r.left + r.width / 2 : r.top + r.height / 2;
      const ir = item.getBoundingClientRect(), imid = horiz ? ir.left + ir.width / 2 : ir.top + ir.height / 2;
      if (imid < mid && pos > mid) { navBox.insertBefore(item, other.nextSibling); break; }
      if (imid > mid && pos < mid) { navBox.insertBefore(item, other); break; }
    }
  };
  const up = (ev) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    item.classList.remove('nav-dragging');
    const order = navItems().map((b) => b.dataset.view);
    navCfg.sort((a, b) => order.indexOf(a.view) - order.indexOf(b.view));
    navSave();
  };
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
});
// beim Ziehen mit dem Finger darf die Leiste nicht scrollen
navBox.addEventListener('touchmove', (e) => { if (navBox.querySelector('.nav-dragging') && e.cancelable) e.preventDefault(); }, { passive: false });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && navEditing) navSetEdit(false); });
window.addEventListener('viewchange', () => { if (navEditing) navSetEdit(false); });

// ---- dieselben Optionen in Einstellungen → Darstellung ----
function renderNavSettings() {
  const box = document.getElementById('nav-settings');
  if (!box) return;
  box.innerHTML = '<h3 class="set-title">Navigation</h3><p class="muted small-text set-note">Welche Bereiche links (bzw. unten) erscheinen und in welcher Reihenfolge. Geht auch direkt in der Leiste über „Bearbeiten“.</p><div class="list-group w-set"></div>' +
    '<div class="w-set-foot"><button type="button" class="btn small" id="nav-reset">Standard wiederherstellen</button></div>';
  const list = box.querySelector('.w-set');
  navCfg.forEach((x, i) => {
    const fixed = NAV_FIXED.has(x.view);
    const row = document.createElement('div');
    row.className = 'w-row' + (x.hidden ? ' off' : '');
    const ico = navBox.querySelector(`.nav-item[data-view="${x.view}"] .nav-icon`);
    row.innerHTML = `<label class="switch"><input type="checkbox"${x.hidden ? '' : ' checked'}${fixed ? ' disabled' : ''} aria-label="${untisEsc(navName(x.view))} anzeigen"><span></span></label>` +
      `<span class="w-row-ico nav-row-ico">${ico ? ico.innerHTML : ''}</span><span class="w-row-t"><b>${untisEsc(navName(x.view))}</b>${fixed ? '<small>bleibt immer sichtbar</small>' : ''}</span>` +
      `<span class="w-move"><button type="button" class="gn-btn" data-mv="-1" aria-label="Nach oben"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" class="gn-btn" data-mv="1" aria-label="Nach unten"${i === navCfg.length - 1 ? ' disabled' : ''}>↓</button></span>`;
    row.querySelector('input').addEventListener('change', (e) => { x.hidden = !e.target.checked; navSave(); });
    row.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => {
      const j = i + Number(b.dataset.mv);
      if (j < 0 || j >= navCfg.length) return;
      [navCfg[i], navCfg[j]] = [navCfg[j], navCfg[i]];
      navSave();
    }));
    list.append(row);
  });
  box.querySelector('#nav-reset').addEventListener('click', () => {
    navCfg = NAV_DEFAULT.map((v) => ({ view: v, hidden: false }));
    navSave();
  });
}
window.addEventListener('viewchange', (e) => { if (e.detail === 'settings') renderNavSettings(); });

navApply();
renderNavSettings();
