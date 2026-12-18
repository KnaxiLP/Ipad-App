// ---------- Einladung & Installation ----------
// Einladungslink: …/?install&klasse=K7XM2Q
//  - im Browser: Anleitung bzw. „Installieren“-Knopf, danach tritt Orbit der Klasse bei
//  - in der installierten App: sofort beitreten
// Weg des Codes in die installierte App: Start-Adresse (iPad), gemeinsamer Speicher
// (Edge/Chrome) und als Rückfall die Zwischenablage (📋 unter „Klasse“).

const INVITE = (() => {
  const q = new URLSearchParams(location.search);
  return { install: q.has('install'), code: orbitCodeIn(q.get('klasse') || '') };
})();
const APPLE_TOUCH = /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const appBase = () => location.origin + location.pathname.replace(/index\.html$/, '');
let installEvent = null;

if (INVITE.code) store.set('orbitPendingCode', INVITE.code);
if (INVITE.install || INVITE.code) history.replaceState(null, '', location.pathname);   // Adresse wieder sauber

// iPad/iPhone: die Home-Bildschirm-App startet mit dem Code in der Adresse
if (INVITE.code && APPLE_TOUCH && !isStandalone) {
  const base = appBase();
  const man = {
    name: 'Orbit', short_name: 'Orbit', start_url: `${base}?klasse=${INVITE.code}`, scope: base,
    display: 'standalone', background_color: '#f2f2f7', theme_color: '#1f3b6e',
    icons: [192, 512].map((s) => ({ src: `${base}icons/icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png' }))
  };
  const link = document.querySelector('link[rel="manifest"]');
  if (link) link.href = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify(man));
}

// Edge/Chrome: eigener Installieren-Knopf statt Browser-Menü
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; if (document.querySelector('#install-guide[open]')) renderInstallGuide(); });
window.addEventListener('appinstalled', () => {
  installEvent = null;
  const box = $('#ig-actions');
  if (box) box.innerHTML = '<p class="ig-done">✓ Orbit ist installiert. Es öffnet sich in einem eigenen Fenster – sonst im Startmenü bzw. auf dem Home-Bildschirm „Orbit“ öffnen.</p>';
});

// gemerkten Code einlösen
async function inviteJoin() {
  const code = store.get('orbitPendingCode', '');
  if (!code || !orbitReady()) return;
  if (orbitClasses.some((c) => c.code === code)) { store.set('orbitPendingCode', ''); return; }
  orbitEnter.lastError = null;
  const c = await orbitEnter('/join', { code });
  const err = orbitEnter.lastError;
  // geschafft, oder den Code gibt es nicht (mehr) → vergessen; nur bei Netzproblemen später nochmal
  if (c || (err && err.status >= 400 && err.status < 500)) store.set('orbitPendingCode', '');
  if (c) showView('orbit');
}

const SHARE_ICON = '<svg viewBox="0 0 24 24" class="ig-share" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg>';

function renderInstallGuide() {
  let dlg = $('#install-guide');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'install-guide';
    document.body.append(dlg);
  }
  const code = store.get('orbitPendingCode', '');
  let steps;
  if (APPLE_TOUCH) {
    steps = '<ol class="ig-steps">' +
      `<li>Oben rechts auf ${SHARE_ICON} <b>Teilen</b> tippen <span class="muted">(iPhone: unten)</span></li>` +
      '<li><b>„Zum Home-Bildschirm“</b> wählen <span class="muted">(evtl. etwas nach unten wischen)</span></li>' +
      '<li>Oben rechts auf <b>„Hinzufügen“</b> tippen</li>' +
      `<li><b>Orbit</b> auf dem Home-Bildschirm öffnen${code ? ' – du kommst automatisch in die Klasse' : ''}</li></ol>` +
      (code ? '<p class="muted small-text">Falls die Klasse danach fehlt: in Orbit unter <b>Klasse</b> auf 📋 tippen – der Code ist schon kopiert.</p>' : '');
  } else if (installEvent) {
    steps = '<p>Orbit läuft dann wie eine richtige App in einem eigenen Fenster und ist im Startmenü zu finden.</p>';
  } else {
    steps = '<p>Im Browser-Menü <b>⋯</b> → <b>„Apps“ → „Orbit installieren“</b> (Edge) bzw. <b>„Orbit installieren“</b> (Chrome) wählen.</p>' +
      '<p class="muted small-text">Oder einfach hier im Browser weiterbenutzen.</p>';
  }
  dlg.innerHTML = '<div class="ig-head"><img src="icons/icon-192.png" alt="" class="ig-icon"><div><h2>Orbit installieren</h2><p class="muted">Die Schul-App fürs AKG</p></div></div>' +
    (code ? `<div class="ig-class">👥 Du bist in eine Klasse eingeladen · Code <b>${untisEsc(code)}</b></div>` : '') +
    steps +
    '<div class="ig-actions" id="ig-actions">' +
    (installEvent && !APPLE_TOUCH ? '<button type="button" class="btn primary" id="ig-install">Orbit installieren</button>' : '') +
    (code && APPLE_TOUCH ? '<button type="button" class="btn" id="ig-copy">Code kopieren</button>' : '') +
    `<button type="button" class="btn link" id="ig-browser">${code ? 'Ohne Installieren beitreten' : 'Im Browser weiter'}</button></div>`;
  const inst = $('#ig-install');
  if (inst) inst.addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    const r = await installEvent.userChoice.catch(() => null);
    if (r && r.outcome === 'accepted') toast('Orbit wird installiert …');
  });
  const copy = $('#ig-copy');
  if (copy) copy.addEventListener('click', () => navigator.clipboard.writeText(`Orbit-Klasse: Code ${code}`).then(() => toast('Code kopiert'), () => {}));
  $('#ig-browser').addEventListener('click', () => { dlg.close(); inviteJoin(); });
  // am iPad den Code gleich mitkopieren (falls die Home-Bildschirm-App ihn nicht mitbekommt)
  if (code && APPLE_TOUCH) navigator.clipboard.writeText(`Orbit-Klasse: Code ${code}`).catch(() => {});
  $('#install-banner').hidden = true;
  if (!dlg.open) dlg.showModal();
}

setTimeout(() => {
  if (isStandalone) inviteJoin();                                   // installierte App: Klasse beitreten
  else if (INVITE.install || INVITE.code) renderInstallGuide();     // Einladung im Browser
}, 300);

// ---------- Geteilte Links: Browser oder App? ----------
// iPadOS öffnet Links (aus Nachrichten, Mail …) immer in Safari, nie in der Home-Bildschirm-App – und
// Safari hat einen eigenen Speicher. Darum fragt Orbit im Browser, wohin der Link soll: In der App wird
// er über die Zwischenablage eingefügt (Notizen → „Link einfügen“), im Browser geht es direkt weiter.
const LINK_IN = (() => {
  const q = new URLSearchParams(location.search);
  if (q.get('live') && q.get('t')) return { kind: 'live', url: `${appBase()}?live=${encodeURIComponent(q.get('live'))}&t=${encodeURIComponent(q.get('t'))}` };
  if (q.get('doc') && q.get('t')) return { kind: 'doc', url: `${appBase()}?doc=${encodeURIComponent(q.get('doc'))}&t=${encodeURIComponent(q.get('t'))}` };
  if (q.get('pkg')) return { kind: 'pkg', url: `${appBase()}?pkg=${encodeURIComponent(q.get('pkg'))}` };
  return null;
})();
// solange gefragt wird, öffnen teilen.js / live.js den Link nicht selbst
window.linkGate = !!(LINK_IN && !isStandalone && !store.get('linkInBrowser', false));

function linkChooser(step) {
  let dlg = $('#link-chooser');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'link-chooser'; dlg.className = 'install-guide'; document.body.append(dlg); }
  const what = LINK_IN.kind === 'live' ? 'Geteilte Notiz' : LINK_IN.kind === 'pkg' ? 'Notiz für dich' : 'Geteiltes Diagramm';
  const where = APPLE_TOUCH ? 'auf dem Home-Bildschirm' : 'im Startmenü bzw. auf dem Desktop';
  dlg.innerHTML = '<div class="ig-head"><img src="icons/icon-192.png" alt="" class="ig-icon"><div><h2>' + what + '</h2><p class="muted">' +
    (step === 'copied' ? 'Link ist kopiert ✓' : 'Wo möchtest du sie öffnen?') + '</p></div></div>' +
    (step === 'copied'
      ? `<ol class="ig-steps"><li><b>Orbit</b> ${where} öffnen</li><li><b>Notizen</b> antippen, oben auf <b>🔗 Link einfügen</b></li><li>Falls gefragt: <b>„Einsetzen“</b> tippen</li></ol>` +
        '<p class="muted small-text">So landet die Notiz bei deinen anderen Notizen in der App. (Safari und die App haben getrennte Speicher.)</p>' +
        '<div class="ig-actions"><button type="button" class="btn link" data-lg="browser">Doch hier im Browser öffnen</button><button type="button" class="btn link" data-lg="install">Ich habe Orbit noch nicht installiert</button></div>'
      : '<div class="ig-actions"><button type="button" class="btn primary" data-lg="app">In der Orbit-App öffnen</button><button type="button" class="btn" data-lg="browser">Hier im Browser öffnen</button></div>' +
        '<label class="lg-remember muted small-text"><input type="checkbox" id="lg-remember"> Ich habe die App nicht – Links immer im Browser öffnen</label>');
  dlg.onclick = async (e) => {
    const b = e.target.closest('[data-lg]');
    if (!b) return;
    if (b.dataset.lg === 'app') {
      try { await navigator.clipboard.writeText(LINK_IN.url); } catch { prompt('Link kopieren:', LINK_IN.url); }
      return linkChooser('copied');
    }
    if (b.dataset.lg === 'install') { dlg.close(); return renderInstallGuide(); }
    // im Browser öffnen
    if ($('#lg-remember') && $('#lg-remember').checked) store.set('linkInBrowser', true);
    window.linkGate = false;
    dlg.close();
    if (LINK_IN.kind === 'live' && typeof lvOpenPending === 'function') lvOpenPending();
    if (LINK_IN.kind === 'doc' && typeof shOpenPending === 'function') shOpenPending();
    if (LINK_IN.kind === 'pkg' && typeof pkOpenPending === 'function') pkOpenPending();
  };
  if (!dlg.open) dlg.showModal();
}
if (window.linkGate) setTimeout(() => linkChooser(), 350);

// In der App: kopierten Orbit-Link (Notiz, Diagramm oder Klassen-Einladung) öffnen
function orbitLinkIn(text) {
  const t = String(text || '').trim();
  const m = t.match(/https?:\/\/\S+/);
  let q = null;
  try { q = new URL(m ? m[0] : t).searchParams; } catch {}
  if (q && q.get('live') && q.get('t')) { store.set('lvPending', { id: q.get('live'), t: q.get('t') }); lvOpenPending(); return true; }
  if (q && q.get('doc') && q.get('t')) { store.set('shPending', { id: q.get('doc'), t: q.get('t') }); shOpenPending(); return true; }
  const code = orbitCodeIn((q && q.get('klasse')) || t);
  if (code) { store.set('orbitPendingCode', code); inviteJoin(); return true; }
  return false;
}
async function orbitPasteLink() {
  let t = '';
  try { t = await navigator.clipboard.readText(); } catch {}
  if (!orbitLinkIn(t)) {
    t = prompt('Geteilten Orbit-Link hier einfügen:') || '';
    if (t && !orbitLinkIn(t)) toast('Das ist kein Orbit-Link');
    if (!t) return;
  }
  const lib = $('#notes-dialog');
  if (lib && lib.open) lib.close();
}
$('#lib-paste-link').addEventListener('click', orbitPasteLink);
