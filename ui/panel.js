// panel.js – baut aus der Beschreibung eines Moduls (Gruppen mit Schaltern, Wahllisten, Reglern, Knöpfen) die Bedienung im Atrium-Kit-Stil.
// Nur eingehängte Module bekommen ein Panel (raum.js hängt es beim Aushängen ab). Jede Änderung geht über modul.inst.set(k, v).
//
// Beschreibung (modul.inst.gruppen):
//   { id, titel, info?, quelle?, offen?,
//     schalter?: { k, an },                                     Haken in der Kopfzeile, set(k, 0|1)
//     wahl?:   [{ k, name, optionen: [[wert, text], …], wert }],  set(k, wert)
//     regler?: [{ k, name, min, max, schritt?, wert, log?, info?, neu? }],  set(k, zahl); neu = wirkt erst nach „Neu“
//     knoepfe?: [{ name, tat }],
//     bausteine?: [{ an, name, ver, info?, fx?, quelle?, standardAn?, wahl?, regler? }] }   je Funktion: Haken „Name · Version“ mit ⓘ,
//               darunter ihre Wahllisten und Regler (nur sichtbar, wenn an) – Menüregel wie procedural-planets (versionen.js)
// Jeder Regler mit info bekommt ein ⓘ: Blase beim Drüberfahren (erster Satz), Klick = Erklärfenster unten links (Text, Formel, Quelle).
// Vorlagen (modul.inst.vorlagen): [{ name, werte: {k: v} }] – setzt viele Schlüssel auf einmal.

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'html') e.innerHTML = v; else e.setAttribute(k, v); }
  e.append(...kids); return e;
};
const fmt = (v, r) => { const a = Math.abs(v); const d = r.schritt && r.schritt >= 1 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : 4; return String(+(+v).toFixed(d)); };

// ⓘ wie procedural-planets (bedienung/aufbau.ts, tipps.ts): Kreis mit „i“, Blase links neben dem Panel, Erklärfenster unten links
const I_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="4.8" r="1" fill="currentColor"/><path d="M8 7.2v4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
// Laser-Repo 08.12.: Texte umschaltbar (DE/EN), panelSprache(t) überschreibt einzelne Texte
const T = { erkl: 'Erklärung: ', zu: 'Schließen', quelle: 'Quelle: ', dbl: 'Doppelklick auf den Namen setzt nur diesen Regler zurück.', zurueck: 'zurück auf', reset: 'Regler dieses Moduls zurücksetzen' };
export function panelSprache(t) { Object.assign(T, t); }
const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
let tipEl = null, detailEl = null;
const kurz = (t) => { const m = String(t).match(/^.*?[.!?](\s|$)/); return (m ? m[0] : String(t)).trim(); };
function tipZeigen(anker, text) {
  if (!tipEl) { tipEl = el('div', { class: 'vfx-tip' }); tipEl.hidden = true; document.body.append(tipEl); }
  const r = anker.getBoundingClientRect(); tipEl.textContent = text; tipEl.hidden = false;
  let x = r.left - tipEl.offsetWidth - 10, y = r.top;
  if (x < 8) { x = Math.max(8, r.left); y = r.top - tipEl.offsetHeight - 6; }
  tipEl.style.left = x + 'px'; tipEl.style.top = Math.max(8, y) + 'px';
}
const tipWeg = () => { if (tipEl) tipEl.hidden = true; };
function detailOeffnen(titel, text, fx, quelle) {
  if (!detailEl) { detailEl = el('div', { class: 'vfx-detail' }); detailEl.hidden = true; document.body.append(detailEl); }
  detailEl.innerHTML = `<button type="button" class="knopf klein detail-zu" aria-label="${esc(T.zu)}">✕</button><h3>${esc(titel)}</h3><div>${esc(text)}</div>`
    + (fx ? `<p><code>${esc(fx)}</code></p>` : '') + (quelle ? `<p class="quelle">${esc(T.quelle)}${esc(quelle)}</p>` : '')
    + `<p class="zurueck">${esc(T.dbl)}</p>`;
  detailEl.hidden = false; detailEl.querySelector('.detail-zu').addEventListener('click', () => { detailEl.hidden = true; });
}
/** ⓘ-Knopf; zeile = Element, über dem die Blase erscheint */
function iKnopf(zeile, titel, text, fx, quelle) {
  const b = el('button', { type: 'button', class: 'i-knopf', 'aria-label': T.erkl + titel, html: I_SVG });
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); detailOeffnen(titel, text, fx, quelle); });
  zeile.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') tipZeigen(zeile, kurz(text)); });
  zeile.addEventListener('pointerleave', tipWeg);
  return b;
}

/** Baut das Panel eines Moduls. wert(k) liest den aktuellen Wert, setzen(k, v) schreibt (und merkt ihn), Rückgabe: { wurzel, aktualisieren() } */
export function panelBauen(modul, { gemerkt, merken, neuBauen }) {
  const inst = modul.inst, steuer = new Map();       // k → { zeigen(v) }
  const wurzel = el('details', { class: 'mod-panel', open: '' }, el('summary', {}, el('span', { class: 'mod-punkt' }), modul.def.name));
  const koerper = el('div', { class: 'mod-koerper' }); wurzel.append(koerper);

  const setzen = (k, v) => { const r = inst.set(k, v); if (!String(k).startsWith('~')) merken(k, v); Promise.resolve(r).then((x) => { if ((x === 'panel' || x === 'panel!') && neuBauen) neuBauen(x === 'panel!'); }); };   // '~k' = nicht merken; set() = 'panel' (auch als Promise) → Panel neu aufbauen, 'panel!' → dazu gemerkte Werte verwerfen (Szenen-/Voreinstellungswechsel)
  const lesen = (k, vor) => (k in gemerkt ? gemerkt[k] : vor);

  if (inst.vorlagen?.length) {
    const box = el('div', { class: 'vorlagen' });
    for (const vl of inst.vorlagen) box.append(el('button', { class: 'knopf klein', onclick: () => { for (const [k, v] of Object.entries(vl.werte)) { setzen(k, v); steuer.get(k)?.zeigen(v); } } }, vl.name));
    koerper.append(box);
  }
  if (inst.aktionen?.length) {
    const box = el('div', { class: 'vorlagen' });
    for (const a of inst.aktionen) box.append(el('button', { class: 'knopf klein', onclick: () => a.tat() }, a.name));
    koerper.append(box);
  }

  const wahlBauen = (w) => {
    const sel = el('select', { class: 'wahl' }, ...w.optionen.map(([v, t]) => el('option', { value: String(v) }, t)));
    const start = lesen(w.k, w.wert); sel.value = String(start);
    sel.addEventListener('change', () => setzen(w.k, isNaN(+sel.value) ? sel.value : +sel.value));
    steuer.set(w.k, { zeigen: (v) => { sel.value = String(v); } });
    const name = el('span', {}, w.name), zeile = el('label', { class: 'zeile' }, name, sel);
    if (w.info) name.after(iKnopf(zeile, w.name, w.info, w.fx, w.quelle));
    return zeile;
  };
  const reglerBauen = (r) => {
    const zuW = (s) => (r.log ? r.min * Math.pow(r.max / r.min, s / 1000) : r.min + (r.max - r.min) * s / 1000);
    const zuS = (v) => (r.log ? 1000 * Math.log(v / r.min) / Math.log(r.max / r.min) : 1000 * (v - r.min) / (r.max - r.min));
    const aus = el('output', {}), ein = el('input', { type: 'range', min: 0, max: 1000, step: 1 });
    // Nachvollziehbarkeit: geänderte Regler bekommen einen Punkt und einen Knopf, der nur diesen Regler auf den Ausgangswert setzt
    const zurueck = el('button', { class: 'zurueck', type: 'button', title: `${T.zurueck} ${fmt(r.wert, r)}`, onclick: (e) => { e.preventDefault(); setzen(r.k, r.wert); zeigen(r.wert); } }, '↺');
    let lab = null;
    const zeigen = (v) => { ein.value = zuS(v); aus.textContent = fmt(v, r); lab?.classList.toggle('geaendert', fmt(v, r) !== fmt(r.wert, r)); };
    ein.addEventListener('input', () => { let v = zuW(+ein.value); if (r.schritt) v = Math.round(v / r.schritt) * r.schritt; aus.textContent = fmt(v, r); lab.classList.toggle('geaendert', fmt(v, r) !== fmt(r.wert, r)); setzen(r.k, v); });
    const name = el('span', { class: 'regler-name' }, r.name + (r.neu ? ' ●' : ''));
    lab = el('label', { class: 'regler' }, name, zurueck, aus, ein);
    if (r.info) name.append(iKnopf(lab, r.name, r.info, r.fx, r.quelle));
    name.addEventListener('dblclick', (e) => { e.preventDefault(); setzen(r.k, r.wert); zeigen(r.wert); });   // wie Planeten: Doppelklick = nur diesen Regler zurück
    zeigen(lesen(r.k, r.wert));
    steuer.set(r.k, { zeigen });
    return lab;
  };

  for (const g of inst.gruppen) {
    const kopf = el('summary', {});
    let haken = null;
    if (g.schalter) {
      haken = el('input', { type: 'checkbox', class: 'haken' });
      haken.checked = !!lesen(g.schalter.k, g.schalter.an);
      haken.addEventListener('click', (e) => e.stopPropagation());
      haken.addEventListener('change', () => setzen(g.schalter.k, haken.checked ? 1 : 0));
      steuer.set(g.schalter.k, { zeigen: (v) => { haken.checked = v > 0.5; } });
      kopf.append(haken);
    }
    kopf.append(el('span', {}, g.titel));
    const det = el('details', { class: 'gruppe' }, kopf);
    if (g.offen) det.open = true;
    const body = el('div', { class: 'gruppe-koerper' });
    if (g.info) body.append(el('div', { class: 'info' }, g.info));
    if (g.quelle) body.append(el('div', { class: 'quelle' }, T.quelle + g.quelle));
    for (const w of g.wahl ?? []) body.append(wahlBauen(w));
    for (const h of g.haken ?? []) {                 // mehrere Haken in einer Gruppe (z. B. Formel-Schalter)
      const box = el('input', { type: 'checkbox', class: 'haken' }); box.checked = !!lesen(h.k, h.an);
      box.addEventListener('change', () => setzen(h.k, box.checked ? 1 : 0));
      steuer.set(h.k, { zeigen: (v) => { box.checked = v > 0.5; } });
      body.append(el('label', { class: 'zeile', style: 'justify-content:flex-start' }, box, el('span', { html: h.name + (h.info ? `<br><small style="color:var(--text-2)">${h.info}</small>` : '') })));
    }
    for (const r of g.regler ?? []) body.append(reglerBauen(r));
    for (const b of g.bausteine ?? []) {             // je Funktion: Haken „Name · Version“ + ⓘ, darunter ihre Bedienung (nur wenn an)
      const box = el('input', { type: 'checkbox', class: 'haken' });
      const unter = el('div', { class: 'baustein-koerper' });
      const zeigen = (v) => { box.checked = v > 0.5; unter.hidden = !box.checked; };
      zeigen(lesen(b.an, b.standardAn ?? 1));
      box.addEventListener('change', () => { setzen(b.an, box.checked ? 1 : 0); zeigen(box.checked ? 1 : 0); });
      steuer.set(b.an, { zeigen });
      const titel = b.name + (b.ver ? ' · ' + b.ver : '');
      const zeile = el('label', { class: 'zeile baustein' }, box, el('span', {}, titel));
      if (b.info) zeile.append(iKnopf(zeile, titel, b.info, b.fx, b.quelle));
      for (const w of b.wahl ?? []) unter.append(wahlBauen(w));
      for (const r of b.regler ?? []) unter.append(reglerBauen(r));
      body.append(el('div', { class: 'baustein-gruppe' }, zeile, unter));
    }
    if (g.knoepfe?.length) { const box = el('div', { class: 'vorlagen' }); for (const k of g.knoepfe) box.append(el('button', { class: 'knopf klein', onclick: () => k.tat() }, k.name)); body.append(box); }
    det.append(body); koerper.append(det);
  }
  if (inst.menueElement) koerper.append(inst.menueElement);   // Module mit eigenem vollem Menü (Gasriese): unverändert einhängen
  const reset = el('button', { class: 'knopf klein', onclick: () => {
    for (const g of inst.gruppen) {
      if (g.schalter) { setzen(g.schalter.k, g.schalter.an ? 1 : 0); steuer.get(g.schalter.k)?.zeigen(g.schalter.an ? 1 : 0); }
      for (const r of g.regler ?? []) { setzen(r.k, r.wert); steuer.get(r.k)?.zeigen(r.wert); }
      for (const h of g.haken ?? []) { setzen(h.k, h.an ? 1 : 0); steuer.get(h.k)?.zeigen(h.an ? 1 : 0); }
      for (const w of g.wahl ?? []) { setzen(w.k, w.wert); steuer.get(w.k)?.zeigen(w.wert); }
      for (const b of g.bausteine ?? []) {
        const a = b.standardAn ?? 1; setzen(b.an, a); steuer.get(b.an)?.zeigen(a);
        for (const r of b.regler ?? []) { setzen(r.k, r.wert); steuer.get(r.k)?.zeigen(r.wert); }
        for (const w of b.wahl ?? []) { setzen(w.k, w.wert); steuer.get(w.k)?.zeigen(w.wert); }
      }
    }
  } }, T.reset);
  koerper.append(reset);
  return { wurzel, aktualisieren() { for (const g of inst.gruppen) for (const r of [...(g.regler ?? []), ...(g.bausteine ?? []).flatMap((b) => b.regler ?? [])]) steuer.get(r.k)?.zeigen(lesen(r.k, r.wert)); } };
}

export { el };
