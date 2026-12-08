// Oberfläche der VFX-Karte: Leiste oben (Katalog, Liste der laufenden Effekte, Wechselwirkung, Welt und Grafik, Hilfe, Status),
// Feintuning-Karte am gewählten Effekt (schwebt daneben, Linie zum Effekt, oder rechts angedockt), Maus und Tasten.
import { geraetStarten } from './geraet.js';
import { weltStarten, LICHT } from './welt.js';
import { panelBauen, el } from './panel.js';
import { KATALOG } from '../vfx/katalog.js';
import { VORLAGEN } from './vorlagen.js';

const $ = (s) => document.querySelector(s);
const q = new URLSearchParams(location.search);
const SCHMAL = '(max-width: 960px)';     // wie in ui.css: darunter sind die Seitenleisten eingeklappt
const canvas = $('#karte'), zeichen = $('#zeichen'), z2 = zeichen.getContext('2d');
const meldung = (html) => { const m = $('#meldung'); m.hidden = !html; if (html) m.innerHTML = html; };

async function start() {
  const geraet = await geraetStarten(canvas);
  // Auf der eingebauten AMD-Grafik kann die Simulation den Rechner einfrieren: dort erst nach Klick starten
  if (/amd|intel/i.test(geraet.name) && !q.has('jedegpu')) {
    meldung(`<b>Diese Seite läuft auf „${geraet.name}“.</b><br>Die Simulationen sind schwer. Auf einem PC mit zwei Grafikkarten in Windows unter Anzeige → Grafik den Browser auf „Hohe Leistung“ stellen.<br><br><button class="knopf" id="trotzdem">Trotzdem starten</button>`);
    await new Promise((ok) => { $('#trotzdem').onclick = ok; });
    meldung('');
  }
  const welt = weltStarten(geraet, canvas, KATALOG);
  bauKatalog(welt); bauWeltRegler(welt); bauVorlagen(welt); bedienung(welt); menues(welt); karteZiehbar(); effektFenster(); zielmodus(welt); waffenLeiste(welt);
  welt.kam.beiBindung = () => bindungZeigen(welt);
  welt.zuhoerer.add((was) => {
    if (was === 'liste') { bindungPflegen(welt); bauListe(welt); bauAuswahl(welt); }
    if (was === 'panel') bauAuswahl(welt, true);
    if (was === 'status') { statusZeigen(welt); }
  });
  bauListe(welt); bauAuswahl(welt); statusZeigen(welt);
  const ueberlagern = () => { zeichneAuswahl(welt); effekteFuehren(); karteFuehren(welt); requestAnimationFrame(ueberlagern); };
  requestAnimationFrame(ueberlagern);
  window.__vfx = { welt, geraet, vorlage: (id) => VORLAGEN.find((v) => v.id === id).bauen(welt) };
  const vorlage = q.get('vorlage');
  if (vorlage) await window.__vfx.vorlage(vorlage);
  for (const art of (q.get('vfx') ?? (q.has('vorlage') ? '' : 'angriff')).split(',').filter(Boolean)) await setze(welt, art);
}

async function setze(welt, art, knopf) {
  knopf?.classList.add('laedt');
  try { await welt.spawn(art); meldung(''); }
  catch (e) { console.error(e); welt.geraet.fehler.push(`${art}: ${e.message}`); meldung(`<b>${art} konnte nicht starten.</b><br>${e.message}<br><br><button class="knopf" onclick="this.parentElement.hidden=true">Schließen</button>`); }
  finally { knopf?.classList.remove('laedt'); }
}

/** Kachelzeile: Modell-Hinweis und Größe im gewählten Maßstab */
const infoText = (welt, k) => (k.modell || (k.modellKompakt && !welt.einstellungen.echt) ? 'Modell (nicht im echten Maßstab) · ' : '')
  + (k.echt && welt.einstellungen.echt ? `echt ${k.echt >= 1000 ? (k.echt / 1000).toLocaleString('de') + ' km' : k.echt < 1 ? Math.round(k.echt * 100) + ' cm' : k.echt + ' m'} · ` : '') + k.info;
function bauKatalog(welt) {
  const box = $('#katalog');
  const SICHTBAR = KATALOG.filter((k) => !k.verborgen);   // verborgen: eigene Karte entfällt, der Stand ist als Version eines anderen Eintrags wählbar (08.12.: ein Laser)
  for (const gruppe of [...new Set(SICHTBAR.map((k) => k.gruppe))]) {
    box.append(el('div', { class: 'gruppenname' }, gruppe));
    box.append(el('div', { class: 'kacheln' }, ...SICHTBAR.filter((k) => k.gruppe === gruppe).map((k) => {
      const b = el('button', { class: 'knopf', 'data-art': k.art, 'data-such': `${k.name} ${k.info} ${gruppe}`.toLowerCase(),
        onclick: () => setze(welt, k.art, b) },      // das Menü bleibt offen: mehrere Effekte hintereinander wählen
        ...(k.nurLokal ? [] : [el('img', { class: 'vorschau', src: new URL(`../vorschau/${k.art}.jpg`, import.meta.url).href, loading: 'lazy', alt: '', onerror: (e) => e.target.remove() })]),
        el('span', { class: 'kopf' }, '+ ' + k.name, el('span', { class: 'zaehler' })), el('small', { 'data-info': k.art }, infoText(welt, k)));
      return b;
    })));
  }
  // Zähler „2× auf der Karte“ an jeder Kachel, auch nach dem Entfernen
  const zaehlen = () => {
    for (const b of box.querySelectorAll('.knopf[data-art]')) {
      const z = welt.instanzen.filter((i) => i.art === b.dataset.art && !i.stamm).length;
      b.querySelector('.zaehler').textContent = z ? `${z}× auf der Karte` : '';
      b.classList.toggle('da', z > 0);
    }
  };
  welt.zuhoerer.add((was) => { if (was === 'liste') zaehlen(); if (was === 'massstab') for (const k of KATALOG) { const e = box.querySelector(`[data-info="${k.art}"]`); if (e) e.textContent = infoText(welt, k); } });
  // Fremdcode liegt nur lokal (nicht im Repo): solche Einträge nur zeigen, wenn ihre Datei da ist
  for (const k of KATALOG.filter((k) => k.nurLokal)) {
    const b = box.querySelector(`[data-art="${k.art}"]`); b.hidden = true; b.dataset.fehlt = '1';
    fetch(new URL(k.nurLokal, new URL('../vfx/katalog.js', import.meta.url)), { method: 'HEAD' }).then((r) => { if (r.ok) { b.hidden = false; delete b.dataset.fehlt; } }).catch(() => {});
  }
  // Suche: blendet Kacheln (und leere Gruppen) aus, die den Text nicht enthalten
  $('#suche').addEventListener('input', (e) => {
    const t = e.target.value.trim().toLowerCase();
    for (const k of box.querySelectorAll('.kacheln')) {
      let sichtbar = 0;
      for (const b of k.children) { b.hidden = !!b.dataset.fehlt || (!!t && !b.dataset.such.includes(t)); sichtbar += !b.hidden; }
      k.hidden = !sichtbar; k.previousElementSibling.hidden = !sichtbar;
    }
  });
}

/** Menüs der Leiste: immer nur eines offen; Klick in die Karte oder Esc schließt */
const menueZu = (ausser) => { for (const d of document.querySelectorAll('.menue[open]')) if (d !== ausser) d.open = false; };
function menues(welt) {
  for (const d of document.querySelectorAll('.menue')) d.addEventListener('toggle', () => { if (d.open) menueZu(d); });
  canvas.addEventListener('pointerdown', () => menueZu());
  addEventListener('keydown', (e) => { if (e.key === 'Escape') menueZu(); });
  const pk = $('#pause-knopf');
  // Laser-Repo 08.12.: Qualität und Bildgrenze in der Leiste; unter 25 fps (3 s lang) automatisch eine Stufe niedriger
  {
    const STUFEN = ['niedrig', 'mittel', 'hoch', 'ultra'], E = welt.einstellungen;
    const q = el('select', { class: 'knopf', title: 'Qualität (unter 25 fps automatisch niedriger)' }, ...STUFEN.map((x) => el('option', { value: x }, 'Qualität: ' + x)));
    const f = el('select', { class: 'knopf', title: 'höchste Bildrate' }, ...[30, 60, 120, 144, 1000].map((x) => el('option', { value: x }, x === 1000 ? 'fps: frei' : 'max ' + x + ' fps')));
    q.value = E.stufe; f.value = String(E.maxFps);
    q.onchange = () => { E.stufe = q.value; welt.schmutz(); langsam = 0; };
    f.onchange = () => { E.maxFps = +f.value; if (welt.schleife) welt.schleife.maxFps = E.maxFps; };
    pk.after(q, f);
    let langsam = 0;
    setInterval(() => {
      if (E.pause || !welt.instanzen.length || !welt.fps) { langsam = 0; return; }
      langsam = welt.fps < 25 ? langsam + 1 : 0;
      const i = STUFEN.indexOf(E.stufe);
      if (langsam >= 3 && i > 0) { E.stufe = STUFEN[i - 1]; q.value = E.stufe; welt.schmutz(); langsam = -3; }
    }, 1000);
  }
  pk.onclick = () => { welt.einstellungen.pause = !welt.einstellungen.pause; const h = $('[data-welt="pause"]'); if (h) h.checked = welt.einstellungen.pause; welt.schmutz(); };
  const zeigen = () => { const an = welt.einstellungen.pause; pk.classList.toggle('an', an); pk.textContent = an ? '▶ Weiter' : '⏸ Pause'; requestAnimationFrame(zeigen); };
  zeigen();
}

/** Zielmodus: Knopf nur, wenn ein Laser auf der Karte ist; Taste L schaltet, Esc beendet */
function zielmodus(welt) {
  const knopf = $('#ziel-knopf'), z = welt.zielen;
  const schalte = (an) => { z.an = an && !!welt.instanzen.some((i) => i.istLaser); z.feuert = false; welt.schmutz(); };
  knopf.onclick = () => schalte(!z.an);
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, select, textarea') || e.ctrlKey || e.metaKey) return;
    if (e.key.toLowerCase() === 'l') schalte(!z.an);
    if (e.key === 'Escape') schalte(false);
  });
  addEventListener('blur', () => { z.feuert = false; });
  const zeigen = () => {
    const da = welt.instanzen.some((i) => i.istLaser);
    if (!da && z.an) schalte(false);
    knopf.hidden = !da; knopf.classList.toggle('an', z.an); canvas.classList.toggle('zielt', z.an);
    document.body.classList.toggle('zielmodus', z.an);
    requestAnimationFrame(zeigen);
  };
  zeigen();
}

function klappen(id, auf) { for (const a of document.querySelectorAll('.seite')) a.classList.toggle('offen', a.id === id && auf); }

/** Auswählen und die Kamera an den Effekt binden (Doppelklick, Taste F, Knopf „Zentrieren“) */
function fokus(welt, i) {
  if (!welt.instanzen.includes(i)) return;
  if (welt.gewaehlt !== i) welt.waehle(i);
  welt.kam.zentriere(i, canvas.clientWidth / canvas.clientHeight);
  welt.schmutz();
  if (matchMedia(SCHMAL).matches) klappen('rechts', true);
}

/** Entfernte Effekte lösen die Bindung; ohne Auswahl zeigt das Menü den zentrierten Effekt */
function bindungPflegen(welt) {
  if (welt.kam.folgt && !welt.instanzen.includes(welt.kam.folgt)) welt.kam.loese();
  if (!welt.gewaehlt && welt.kam.folgt) welt.gewaehlt = welt.kam.folgt;
}

/** „zentriert“-Anzeige im Kopf des Menüs und in der Liste */
function bindungZeigen(welt) {
  const i = welt.gewaehlt, f = welt.kam.folgt, stand = $('[data-kopf="stand"]');
  if (stand && i) {
    stand.textContent = f === i ? '◎ zentriert: Kamera folgt' : f ? `nicht zentriert (Kamera folgt: ${f.name})` : 'nicht zentriert';
    stand.classList.toggle('an', f === i);
    $('[data-kopf="loesen"]').disabled = !f;
    $('[data-kopf="zentrieren"]').classList.toggle('an', f !== i);
  }
  for (const e of document.querySelectorAll('.eintrag[data-id]')) {
    e.classList.toggle('an', i?.id === +e.dataset.id);
    e.classList.toggle('folgt', f?.id === +e.dataset.id);
  }
}

let listenStand = '';
function bauListe(welt) {
  // Nur bei geändertem Bestand neu bauen: ein Auswahlwechsel behält die Knoten, sonst geht der Doppelklick verloren
  const box = $('#aktiv'), stand = welt.instanzen.map((i) => `${i.id}:${i.name}:${i.physik}`).join('|');
  if (stand === listenStand && box.firstElementChild) { bindungZeigen(welt); statusZeigen(welt); return; }
  listenStand = stand; box.replaceChildren();
  $('#anzahl').textContent = welt.instanzen.length ? `(${welt.instanzen.length})` : '';
  if (!welt.instanzen.length) box.append(el('div', { class: 'leer' }, 'Die Karte ist leer: es wird nichts gerechnet. Oben unter „＋ Effekt“ einen wählen.'));
  for (const i of welt.instanzen) {
    box.append(el('div', { class: 'eintrag', 'data-id': i.id, title: 'Klick: auswählen · Doppelklick: zentrieren', onclick: () => welt.waehle(i), ondblclick: (e) => { if (!e.target.closest('button')) fokus(welt, i); } },
      el('b', {}, i.name),
      el('button', { class: 'knopf klein', title: i.physik ? 'anhalten' : 'weiter', onclick: (e) => { e.stopPropagation(); i.physik = !i.physik; welt.schmutz(); bauListe(welt); bauAuswahl(welt); } }, i.physik ? '⏸' : '▶'),
      el('button', { class: 'knopf klein', title: 'entfernen', onclick: (e) => { e.stopPropagation(); welt.entferne(i); } }, '✕'),
      el('span', { class: 'wert', 'data-wert': i.id }, ''), el('span', { class: 'empf', 'data-empf': i.id }, '')));
  }
  bindungZeigen(welt); statusZeigen(welt);
}

// Regler aus der Modulbeschreibung (Reglerlisten) oder aus dem Effekt selbst (gruppen)
function adapter(welt, i) {
  const m = i.modul;
  return {
    get gruppen() {
      const eigen = i.gruppen ?? [{ id: 'effekt', titel: 'Effekt', offen: true,
        regler: (m.regler ?? []).map(([k, name, min, max, schritt, wert, info]) => ({ k, name, min, max, schritt, wert, info })),
        haken: (m.schalter ?? []).map(([k, name, info]) => ({ k, name, info, an: !!m.standard[k] })) }];
      const allgemein = { id: 'instanz', titel: 'Platz und Qualität', regler: [{ k: '~hoehe', name: 'Höhe über dem Boden (m)', min: 0, max: 12, schritt: 0.1, wert: +(i.pos[1] - i.radius).toFixed(1) },
        ...(i.gruppen ? [] : [{ k: '~radius', name: 'Radius (m)', min: m.radiusMin ?? 0.2, max: 3, schritt: 0.05, wert: i.radius }])],
        wahl: [{ k: '~stufe', name: 'Qualität', optionen: [['global', 'wie Welt'], ['niedrig', 'niedrig'], ['mittel', 'mittel'], ['hoch', 'hoch'], ['ultra', 'ultra']], wert: i.stufe }] };
      return [...eigen, allgemein];
    },
    get menueElement() { return i.menueElement; },
    aktionen: [...(i.aktionen ?? []), { name: 'Neu aufsetzen', tat: () => { i.neuAufsetzen(); welt.schmutz(); } }, { name: 'Entfernen', tat: () => welt.entferne(i) }],
    set(k, v) {
      welt.schmutz();
      if (k === '~hoehe') { i.pos[1] = i.radius + v; i.vel = [0, 0, 0]; return; }
      if (k === '~radius') { const unten = i.pos[1] - i.radius; i.radius = v; i.pos[1] = unten + v; return; }
      if (k === '~stufe') { i.stufe = v; return; }
      if (i.gruppen) return i.set(k, v);
      i.S[k] = (m.schalter ?? []).some((s) => s[0] === k) ? !!v : v; i.setze?.(k);
    },
  };
}
function kopfBauen(welt, i) {
  return el('div', { class: 'auswahl-kopf' },
    el('div', { class: 'kopf-zeile' }, el('b', {}, i.name),
      el('button', { class: 'knopf klein rund', 'data-kopf': 'andocken', onclick: karteKnopf }, '⇥'),
      el('button', { class: 'knopf klein rund', title: 'Auswahl aufheben', onclick: () => { if (welt.kam.folgt === i) welt.kam.loese(); welt.waehle(null); } }, '✕')),
    el('span', { class: 'art' }, `Art: ${i.eintrag.name} · ${i.eintrag.gruppe}`),
    versionWahl(welt, i),
    el('span', { class: 'stand', 'data-kopf': 'stand', 'aria-live': 'polite' }),
    el('div', { class: 'vorlagen' },
      el('button', { class: 'knopf klein', 'data-kopf': 'zentrieren', onclick: () => fokus(welt, i) }, 'Zentrieren'),
      el('button', { class: 'knopf klein', 'data-kopf': 'loesen', onclick: () => welt.kam.loese() }, 'Lösen')));
}

/** Versionsauswahl im Kopf der Karte: jeder alte Stand bleibt wählbar; Wechsel setzt den Effekt am selben Ort neu */
function versionWahl(welt, i) {
  const vs = i.eintrag.versionen ?? [];
  if (vs.length < 2) return '';
  const sel = el('select', { class: 'wahl', title: 'Version dieses Effekts (wird gemerkt)' }, ...vs.map((v) => el('option', { value: v.id }, v.name)));
  sel.value = i.version?.id ?? '';
  for (const o of sel.options) { const v = vs.find((x) => x.id === o.value); Promise.resolve(welt.versionVorhanden(v)).then((ok) => { if (!ok) { o.disabled = true; o.textContent += ' – fehlt hier'; } }); }
  sel.addEventListener('change', () => {
    const v = vs.find((x) => x.id === sel.value);
    if (v?.seite) { window.open(new URL(v.seite, new URL('../vfx/katalog.js', import.meta.url)), '_blank'); sel.value = i.version?.id ?? ''; return; }   // Urfassung: eigene Seite, unverändert
    welt.wechsleVersion(i, sel.value).catch((e) => meldung(`<b>Version ${sel.value} konnte nicht starten.</b><br>${e.message}`)); });
  return el('label', { class: 'zeile version' }, el('span', {}, 'Version'), sel);
}

let panelFuer = null, panel = null;
function bauAuswahl(welt, neu = false) {
  const box = $('#auswahl'), seite = $('#rechts'), i = welt.gewaehlt, wechsel = panelFuer !== i;
  if (!wechsel && !neu && box.firstElementChild) { bindungZeigen(welt); return; }
  const rollen = seite.scrollTop;
  panelFuer = i; panel = null; box.replaceChildren();
  seite.hidden = !i;
  if (!i) box.append(el('div', { class: 'leer' }, 'Kein Effekt gewählt. Auf einen Effekt in der Karte oder in der Liste klicken.'));
  else {
    const gemerkt = { ...i.S };
    const teil = panelBauen({ inst: adapter(welt, i), def: { name: 'Feintuning' } }, { gemerkt, merken: (k, v) => { gemerkt[k] = v; }, neuBauen: () => bauAuswahl(welt, true) });
    panel = { teil, gemerkt };
    box.append(kopfBauen(welt, i), teil.wurzel);
    reiterBauen(teil.wurzel, i.eintrag.art);
  }
  andockenZeigen();
  seite.scrollTop = wechsel ? 0 : rollen;                         // anderer Effekt: oben anfangen
  bindungZeigen(welt);
}

/** Die Gruppen des Feintunings als Reiter: immer eine Gruppe sichtbar statt einer langen Liste. Zuletzt gewählter Reiter je Effektart bleibt. */
const letzterReiter = new Map();
function reiterBauen(wurzel, art) {
  if (localStorage.getItem('vfx-feintuning') !== 'reiter') return;   // Standard: alle Gruppen untereinander wie bis 05.12. (Reiter wählbar)
  const gruppen = [...wurzel.querySelectorAll(':scope > .mod-koerper > details.gruppe')];
  if (gruppen.length < 2) return;
  const leiste = el('div', { class: 'reiter', role: 'tablist' });
  const zeige = (n) => {
    gruppen.forEach((g, k) => { g.hidden = k !== n; if (k === n) g.open = true; leiste.children[k].classList.toggle('an', k === n); leiste.children[k].setAttribute('aria-selected', k === n); });
    letzterReiter.set(art, n);
  };
  gruppen.forEach((g, n) => leiste.append(el('button', { class: 'reiter-knopf', role: 'tab', onclick: () => zeige(n) }, g.querySelector('summary span:last-child')?.textContent ?? `Gruppe ${n + 1}`)));
  gruppen[0].before(leiste); wurzel.classList.add('mit-reitern');
  zeige(Math.min(letzterReiter.get(art) ?? 0, gruppen.length - 1));
}

/** Feintuning-Karte: vier Lagen. „folgt“ = schwebt neben dem gewählten Effekt (Standard), „frei“ = am Kopf gezogen und abgelegt,
    „links“/„rechts“ = am Fensterrand angedockt (beim Ablegen nah am Rand rastet sie ein). Größe: Ecke unten rechts ziehen (CSS resize).
    Lage und Größe bleiben gespeichert. Schmale Schirme: immer Platte unten. */
const KARTE_SCHLUESSEL = 'vfx-karte';
let karte = (() => { try { return { modus: 'folgt', ...JSON.parse(localStorage.getItem(KARTE_SCHLUESSEL) ?? '{}') }; } catch { return { modus: 'folgt' }; } })();
let kartePos = null, linie = null;
const karteMerken = () => localStorage.setItem(KARTE_SCHLUESSEL, JSON.stringify(karte));
function andockenZeigen() {
  const k = $('[data-kopf="andocken"]'); if (!k) return;
  const los = karte.modus !== 'folgt';
  k.classList.toggle('an', los); k.textContent = los ? '⟲' : '⇥';
  k.title = los ? 'wieder neben dem Effekt schweben lassen' : 'rechts andocken (oder am Kopf ziehen und irgendwo ablegen)';
}
function karteKnopf() { karte.modus = karte.modus === 'folgt' ? 'rechts' : 'folgt'; karteMerken(); andockenZeigen(); }

/** Ziehen am Kartenkopf (nicht an Knöpfen): frei ablegen, nah am linken/rechten Rand andocken. Größe aus CSS resize merken. */
function karteZiehbar() { ziehbar($('#rechts'), karte, karteMerken, andockenZeigen); }

/** Gemeinsam für Feintuning-Karte und Effektfenster: am Kopf ziehen (st.modus = 'frei', Lage st.x/st.y), nah am Rand rastet es
    links/rechts ein, Größe (CSS resize) bleibt in st.b/st.h. `merken` speichert, `nachher` frischt die Knöpfe auf. */
function ziehbar(seite, st, merken, nachher) {
  let zug = null;
  seite.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.auswahl-kopf') || e.target.closest('button, input, select, a') || matchMedia(SCHMAL).matches) return;
    const b = seite.getBoundingClientRect();
    zug = { dx: e.clientX - b.left, dy: e.clientY - b.top, x0: e.clientX, y0: e.clientY }; seite.setPointerCapture(e.pointerId); seite.classList.add('zieht'); e.preventDefault();
  });
  seite.addEventListener('pointermove', (e) => {
    if (!zug || (zug.x0 !== undefined && Math.hypot(e.clientX - zug.x0, e.clientY - zug.y0) < 4)) return;
    zug.x0 = undefined; st.modus = 'frei';
    st.x = Math.max(0, Math.min(innerWidth - 80, e.clientX - zug.dx)); st.y = Math.max(0, Math.min(innerHeight - 60, e.clientY - zug.dy));
    seite.classList.toggle('rastet-links', e.clientX < 40); seite.classList.toggle('rastet-rechts', e.clientX > innerWidth - 40);
  });
  const los = (e) => {
    if (!zug) return; zug = null; seite.classList.remove('zieht', 'rastet-links', 'rastet-rechts');
    if (st.modus !== 'frei') return;                                         // nur geklickt, nicht gezogen
    if (e.clientX < 40) st.modus = 'links'; else if (e.clientX > innerWidth - 40) st.modus = 'rechts';
    merken(); nachher();
  };
  seite.addEventListener('pointerup', los); seite.addEventListener('pointercancel', los);
  if (st.b) { seite.style.width = st.b + 'px'; seite.style.height = st.h + 'px'; }
  new ResizeObserver(() => {                                   // nur echte Größenänderung durch den Nutzer merken (Inline-Maße von resize)
    if (!seite.style.width || seite.hidden || seite.classList.contains('eingeklappt')) return;
    st.b = Math.round(seite.offsetWidth); st.h = Math.round(seite.offsetHeight); merken();
  }).observe(seite);
}

/** Effektauswahl als Seitenfenster (Standard: links angedockt): ＋ Effekte in der Leiste klappt es ein und aus; ▾ klappt nur den Inhalt zu;
    am Kopf ziehen: frei ablegen, am Rand einrasten (links/rechts). Lage, Größe und Zustand bleiben gespeichert. */
const EFFEKTE_SCHLUESSEL = 'vfx-effekte';
const effekte = (() => { try { return { modus: 'links', offen: !matchMedia(SCHMAL).matches, zu: false, ...JSON.parse(localStorage.getItem(EFFEKTE_SCHLUESSEL) ?? '{}') }; } catch { return { modus: 'links', offen: true, zu: false }; } })();
const belegt = { l: 0, r: 0 };      // Breite, die das Effektfenster am linken/rechten Rand einnimmt (die Karte weicht aus)
const effekteMerken = () => localStorage.setItem(EFFEKTE_SCHLUESSEL, JSON.stringify(effekte));
function effektFenster() {
  const seite = $('#links'), knopf = $('#effekt-knopf');
  const zeigen = () => {
    seite.hidden = !effekte.offen; knopf.classList.toggle('an', effekte.offen);
    seite.classList.toggle('eingeklappt', effekte.zu);
    const d = seite.querySelector('[data-kopf="seite"]'), k = seite.querySelector('[data-kopf="klappen"]');
    const rechts = effekte.modus === 'rechts';
    d.textContent = rechts ? '⇤' : '⇥'; d.title = rechts ? 'links andocken (oder am Kopf ziehen und irgendwo ablegen)' : 'rechts andocken (oder am Kopf ziehen und irgendwo ablegen)';
    k.textContent = effekte.zu ? '▸' : '▾'; k.title = effekte.zu ? 'ausklappen' : 'einklappen';
  };
  const setze = (offen) => { effekte.offen = offen; effekteMerken(); zeigen(); if (offen && !effekte.zu) setTimeout(() => $('#suche').focus(), 0); };
  knopf.onclick = () => setze(!effekte.offen);
  seite.querySelector('[data-kopf="zu"]').onclick = () => setze(false);
  seite.querySelector('[data-kopf="klappen"]').onclick = () => { effekte.zu = !effekte.zu; effekteMerken(); zeigen(); };
  seite.querySelector('[data-kopf="seite"]').onclick = () => { effekte.modus = effekte.modus === 'rechts' ? 'links' : 'rechts'; effekteMerken(); zeigen(); };
  ziehbar(seite, effekte, effekteMerken, zeigen);
  zeigen();
}
/** Jedes Bild: Lage des Effektfensters (angedockt oder frei) und der Platz, den es am Rand belegt */
function effekteFuehren() {
  const seite = $('#links'); belegt.l = belegt.r = 0;
  if (seite.hidden) return;
  const schmal = matchMedia(SCHMAL).matches, modus = schmal ? 'links' : effekte.modus;
  seite.classList.toggle('angedockt-links', modus === 'links'); seite.classList.toggle('angedockt', modus === 'rechts');
  if (modus === 'frei') {
    const oben = $('#leiste').getBoundingClientRect().bottom + 10;
    const y = Math.max(oben, Math.min(innerHeight - 60, effekte.y ?? oben));
    seite.style.left = Math.max(0, Math.min(innerWidth - 80, effekte.x ?? 20)) + 'px'; seite.style.top = y + 'px'; seite.style.maxHeight = (innerHeight - y - 10) + 'px';   // bleibt im Bild
  } else { seite.style.left = ''; seite.style.top = ''; seite.style.maxHeight = ''; if (!schmal) belegt[modus === 'links' ? 'l' : 'r'] = seite.offsetWidth + 10; }
  document.documentElement.style.setProperty('--links-belegt', belegt.l + 'px'); document.documentElement.style.setProperty('--rechts-belegt', belegt.r + 'px');
}

function karteFuehren(welt) {
  const seite = $('#rechts'), i = welt.gewaehlt; linie = null;
  if (!i || seite.hidden) return;
  const w = innerWidth, h = innerHeight, c = welt.kam.projiziere(i.pos, w, h);
  const schmal = matchMedia(SCHMAL).matches, weg = !c || c[0] < 0 || c[0] > w || c[1] < 0 || c[1] > h;
  const modus = schmal ? 'rechts' : karte.modus === 'folgt' && weg ? 'rechts' : karte.modus;
  seite.classList.toggle('angedockt', modus === 'rechts'); seite.classList.toggle('angedockt-links', modus === 'links');
  const kb = seite.offsetWidth, kh = seite.offsetHeight, oben = $('#leiste').getBoundingClientRect().bottom + 10, rand = 12;
  const r = c ? Math.min(260, Math.max(24, (i.radius / (c[2] * welt.kam.tanHalbFov)) * (h / 2))) : 0;   // Bildradius des Effekts
  if (modus === 'folgt') {
    const rechtsFrei = w - c[0] >= c[0] * 0.75;                                                      // rechts, solange dort genug Platz ist
    let x = rechtsFrei ? c[0] + r * 1.4 + 80 : c[0] - r * 1.4 - 80 - kb;
    x = Math.max(rand + belegt.l, Math.min(w - kb - rand - belegt.r, x));
    let y = Math.max(oben, Math.min(h - kh - rand, c[1] - 90));
    if (!kartePos) kartePos = [x, y];
    kartePos[0] += (x - kartePos[0]) * 0.18; kartePos[1] += (y - kartePos[1]) * 0.18;               // weich folgen statt springen
    seite.style.left = kartePos[0].toFixed(1) + 'px'; seite.style.top = kartePos[1].toFixed(1) + 'px';
  } else if (modus === 'frei') {
    kartePos = null;
    seite.style.left = Math.max(0, Math.min(w - 80, karte.x)) + 'px'; seite.style.top = Math.max(oben, Math.min(h - 60, karte.y)) + 'px';
  } else { seite.style.left = ''; seite.style.top = ''; kartePos = null; }
  if (!c || schmal) return;
  const b = seite.getBoundingClientRect(), links = c[0] < b.left;
  const ziel = [links ? b.left : b.right, Math.max(b.top + 24, Math.min(b.bottom - 24, b.top + 46))];
  // Linie beginnt am Rand des Effekts (nicht mitten hindurch) und endet auf Höhe des Kartenkopfs
  const dx = ziel[0] - c[0], dy = ziel[1] - c[1], l = Math.hypot(dx, dy) || 1, ab = Math.min(r * 1.1, l * 0.5);
  linie = { mitte: [c[0], c[1]], von: [c[0] + dx / l * ab, c[1] + dy / l * ab], zu: ziel };
}

/** Nach dem Ziehen die Regler nachführen (Höhe; bei Griffen auch die Werte in S, die der Griff geändert hat), ohne Neuaufbau */
function reglerAuffrischen(welt, vorher) {
  const i = welt.gewaehlt; if (!panel || !i || panelFuer !== i) return;
  if (vorher) for (const [k, v] of Object.entries(i.S ?? {})) if (vorher[k] !== v) panel.gemerkt[k] = v;
  panel.teil.aktualisieren();
}

function statusZeigen(welt) {
  let summe = 0;
  for (const i of welt.instanzen) {
    const ms = welt.gpuMs.get(i.id); if (ms !== undefined && i.physik) summe += ms;
    const w = document.querySelector(`[data-wert="${i.id}"]`), e = document.querySelector(`[data-empf="${i.id}"]`);
    if (w) w.textContent = [ms !== undefined ? `GPU ${ms.toFixed(1)} ms` : null, i.stats?.(), i.physik ? null : 'angehalten'].filter(Boolean).join(' · ');
    if (e) e.textContent = i.empfaengt ?? '';
  }
  const g = welt.geraet, hud = $('#hud');
  hud.replaceChildren(`${welt.uebergabenJeSekunde ? welt.fps.toFixed(0) + ' fps' : 'Ruhe: keine GPU-Arbeit'} · GPU-Übergaben ${welt.uebergabenJeSekunde}/s · Effekte ${summe.toFixed(1)} ms · ${g.name}`,
    g.fehler.length ? el('span', { class: 'schlecht' }, ` · ${g.fehler.length} Fehler: ${g.fehler[g.fehler.length - 1]}`) : '');
}

function bauWeltRegler(welt) {
  const box = $('#welt-regler'), E = welt.einstellungen;
  const regler = (name, k, min, max, schritt) => {
    const aus = el('output', {}, String(E[k])), ein = el('input', { type: 'range', min, max, step: schritt });
    ein.value = E[k]; ein.addEventListener('input', () => { E[k] = +ein.value; aus.textContent = ein.value; welt.schmutz(); });
    return el('label', { class: 'regler' }, el('span', {}, name), aus, ein);
  };
  const wahl = (name, k, optionen, nach) => {
    const s = el('select', {}, ...optionen.map((o) => el('option', { value: o }, o)));
    s.value = E[k]; s.addEventListener('change', () => { E[k] = s.value; welt.schmutz(); nach?.(); });
    return el('label', { class: 'zeile' }, el('span', {}, name), s);
  };
  const haken = (name, k) => {
    const h = el('input', { type: 'checkbox', class: 'haken', 'data-welt': k }); h.checked = E[k];
    h.addEventListener('change', () => { E[k] = h.checked; welt.schmutz(); });
    return el('label', { class: 'zeile' }, el('span', {}, name), h);
  };
  // Oberfläche: dunkel (Thema „nacht“, Standard: dunkle Glaskarten über dem hellen Atelier-Raum) oder hell („wolke“), beide aus
  // core/ui.css; Wahl bleibt gespeichert (neuer Schlüssel: alte Testwerte unter „vfx-oberflaeche“ gelten nicht mehr)
  const oberflaeche = () => {
    const s = el('select', {}, el('option', { value: 'dunkel' }, 'dunkel'), el('option', { value: 'hell' }, 'hell'));
    const setze = (v) => { document.documentElement.dataset.theme = v === 'dunkel' ? 'nacht' : 'wolke'; localStorage.setItem('vfx-oberflaeche-wahl', v); };
    s.value = localStorage.getItem('vfx-oberflaeche-wahl') === 'hell' ? 'hell' : 'dunkel'; setze(s.value);
    s.addEventListener('change', () => setze(s.value));
    return el('label', { class: 'zeile' }, el('span', {}, 'Oberfläche'), s);
  };
  // Feintuning-Menü: Liste = alle Gruppen untereinander (wie bis 05.12.), Reiter = eine Gruppe je Reiter (seit 05.12.)
  const feintuning = () => {
    const s = el('select', {}, el('option', { value: 'liste' }, 'Liste (wie vorher)'), el('option', { value: 'reiter' }, 'Reiter'));
    s.value = localStorage.getItem('vfx-feintuning') === 'reiter' ? 'reiter' : 'liste';
    s.addEventListener('change', () => { localStorage.setItem('vfx-feintuning', s.value); bauAuswahl(welt, true); });
    return el('label', { class: 'zeile' }, el('span', {}, 'Feintuning-Menü'), s);
  };
  // Maßstab: echt = Größe der Quelle in Metern (gilt für neu gesetzte Effekte), kompakt = die alten verkleinerten Kartengrößen
  const massstab = () => {
    const s = el('select', { title: 'gilt für neu gesetzte Effekte' }, el('option', { value: 'echt' }, 'echt (Meter der Quelle)'), el('option', { value: 'kompakt' }, 'kompakt (alt, verkleinert)'));
    s.value = E.echt ? 'echt' : 'kompakt';
    s.addEventListener('change', () => { E.echt = s.value === 'echt'; localStorage.setItem('vfx-massstab', s.value); welt.zuhoerer.forEach((f) => f('massstab')); });
    return el('label', { class: 'zeile' }, el('span', {}, 'Maßstab'), s);
  };
  box.append(el('div', { class: 'gruppe-koerper' },
    haken('Effekte wirken aufeinander', 'koppeln'), haken('Alles anhalten', 'pause'), haken('Maßlatte (Größenvergleich, 1,8 m)', 'massstab'),
    wahl('Lichtstimmung', 'licht', Object.keys(LICHT)),
    oberflaeche(), massstab(), feintuning(),
    regler('Sonne: Richtung (°)', 'sonneAz', 0, 360, 1), regler('Sonne: Höhe (°)', 'sonneHoehe', 2, 90, 1), regler('Sonne: Stärke', 'sonneStaerke', 0, 3, 0.05),
    regler('Schwerkraft (m/s²)', 'schwerkraft', 0, 20, 0.1), regler('Bildauflösung (×)', 'skala', 0.4, 1, 0.05), regler('Leuchten (Bloom)', 'leuchten', 0, 3, 0.05),
    el('button', { class: 'knopf klein', onclick: () => welt.leeren() }, 'Karte leeren')));
}

function bauVorlagen(welt) {
  $('#vorlagen').append(...VORLAGEN.map((v) => el('button', { class: 'knopf klein', title: v.info, 'data-vorlage': v.id, onclick: () => v.bauen(welt) }, v.name)));
}

/** Waffenleiste (unten, nur wenn eine Waffe auf der Karte ist): Werkzeug der linken Maustaste, Waffe, Voreinstellungen, die drei
    wichtigen Regler. Alles Weitere steht im Feintuning der Waffe unter „Fein“. */
const WERKZEUGE = [['schneiden', '✂ Schneiden', 'auf einem Körper drücken und ziehen: der Strahl schneidet der Maus nach'],
  ['zeichnen', '✏ Zeichnen', 'Linie oder Muster auf den Körper malen – beim Loslassen fährt der Strahl sie ab'],
  ['angriff', '🎯 Angriff', 'Körper anklicken: Muster, Runde um Runde, bis er zerlegt ist'],
  ['greifen', '✋ Greifen', 'Körper und Brocken ziehen und werfen']];
const VORGABEN = [['Skalpell', 'ritzt: dünn, 35 cm tief, ohne Rückstoß', { tiefe: 0.35, breite: 0.02, stoss: 0 }],
  ['Trennschnitt', 'dünn und ganz durch', { tiefe: 12, breite: 0.04, stoss: 1.2 }],
  ['Brecheisen', 'breit, ganz durch, stößt die Brocken weg', { tiefe: 12, breite: 0.13, stoss: 2.8 }]];
function waffenLeiste(welt) {
  const box = $('#waffen'), H = welt.hand;
  // Die Leiste gehört zum Laser vom 06.12.; ältere Laserversionen werden wie damals bedient (L = zielen, Feintuning-Karte)
  const neu = (i) => i?.istLaser && i.version?.id === '06.12.';
  const waffe = () => (neu(welt.laser) && welt.instanzen.includes(welt.laser) ? welt.laser : welt.instanzen.find(neu));
  const setze = (werte) => { const l = waffe(); if (!l) return; for (const [k, v] of Object.entries(werte)) l.set(k, v); welt.schmutz(); if (welt.gewaehlt === l) bauAuswahl(welt, true); zeigen(true); };
  const knoepfe = WERKZEUGE.map(([id, name, info]) => el('button', { class: 'knopf', 'data-werkzeug': id, title: info, onclick: () => { H.werkzeug = id; if (id !== 'zeichnen' && id !== 'angriff') waffe()?.halt(); zeigen(true); } }, name));
  const wahl = (k, optionen, titel) => { const s = el('select', { 'data-waffe': k, title: titel }, ...optionen.map(([v, n]) => el('option', { value: v }, n))); s.addEventListener('change', () => setze({ [k]: s.value })); return s; };
  const regler = (k, name, min, max, schritt, einheit) => {
    const aus = el('output', {}), ein = el('input', { type: 'range', min, max, step: schritt, 'data-waffe': k });
    ein.addEventListener('input', () => { const l = waffe(); if (!l) return; l.set(k, ein.value); aus.textContent = `${(+ein.value).toFixed(k === 'breite' ? 3 : 1)} ${einheit}`; welt.schmutz(); });
    ein.addEventListener('change', () => { if (welt.gewaehlt === waffe()) bauAuswahl(welt, true); });
    return el('label', { class: 'wregler' }, el('span', {}, name), aus, ein);
  };
  const muster = wahl('muster', [['gitter', 'Gitter'], ['kreuz', 'Stern'], ['spirale', 'Spirale']], 'Angriffsmuster');
  const hinweis = el('div', { class: 'whinweis' });
  box.append(
    el('div', { class: 'wzeile' }, ...knoepfe, muster,
      el('button', { class: 'knopf', title: 'Abfahren abbrechen (Esc)', 'data-waffe': 'halt', onclick: () => waffe()?.halt() }, '■ Stopp'),
      el('button', { class: 'knopf', title: 'alle Körper wieder unversehrt', 'data-waffe': 'neu', onclick: () => { waffe()?.halt(); for (const i of [...welt.instanzen]) if (i.koerper && !i.stamm) i.neuAufsetzen(); welt.schmutz(); } }, '↺ Neu')),
    el('div', { class: 'wzeile' }, wahl('waffe', [['stern', 'Todesstern'], ['hand', 'Handlaser']], 'Waffe'),
      ...VORGABEN.map(([n, info, w]) => el('button', { class: 'knopf klein', title: info, 'data-vorgabe': n, onclick: () => setze(w) }, n)),
      regler('tiefe', 'Stärke', 0.1, 12, 0.1, 'm'), regler('breite', 'Breite', 0.02, 0.2, 0.005, 'm'), regler('tempo', 'Tempo', 0.3, 10, 0.1, 'm/s')),
    hinweis);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') waffe()?.halt(); });
  let stand = '';
  function zeigen(neu) {
    const l = waffe();
    box.hidden = !l;
    document.body.classList.toggle('mit-waffe', !!l);
    if (l) {
      const jetzt = [l.id, H.werkzeug, l.S.waffe, l.S.muster, l.S.tiefe, l.S.breite, l.S.tempo].join();
      if (neu === true || jetzt !== stand) {
        stand = jetzt;
        knoepfe.forEach((b) => b.classList.toggle('an', b.dataset.werkzeug === H.werkzeug));
        for (const e of box.querySelectorAll('[data-waffe]')) {
          const k = e.dataset.waffe; if (l.S[k] === undefined) continue;
          if (document.activeElement !== e || neu === true) e.value = l.S[k];
          if (e.type === 'range') e.previousElementSibling.textContent = `${(+l.S[k]).toFixed(k === 'breite' ? 3 : 1)} ${k === 'tempo' ? 'm/s' : 'm'}`;
        }
        muster.hidden = H.werkzeug !== 'angriff';
        hinweis.textContent = WERKZEUGE.find((w) => w[0] === H.werkzeug)[2] + ' · daneben ziehen: Kamera · Rad: Zoom';
      }
    }
    if (neu !== true) requestAnimationFrame(zeigen);
  }
  zeigen();
}

/** Zeichnung auf der Karte: beim Malen und solange der Strahl sie abfährt */
let malt = null;
function zeichneWeg(welt, w, h) {
  const l = welt.instanzen.find((i) => i.istLaser && i.auftrag && !i.auftrag.angriff);
  const punkte = malt ?? l?.auftrag.punkte;
  if (!punkte || punkte.length < 2) return;
  z2.save(); z2.lineCap = 'round'; z2.lineJoin = 'round';
  for (const [breite, farbe] of [[7, '#05130acc'], [3, '#5dff9b']]) {
    z2.lineWidth = breite; z2.strokeStyle = farbe; z2.beginPath();
    let offen = false;
    for (const q of punkte) {
      const p = welt.kam.projiziere(q.koerper?.koerper && q.ruhe ? q.koerper.koerper.zuWelt(q.ruhe) : q.p, w, h);
      if (!p) { offen = false; continue; }
      if (offen) z2.lineTo(p[0], p[1]); else z2.moveTo(p[0], p[1]);
      offen = true;
    }
    z2.stroke();
  }
  z2.restore();
}

// Griff-Vertrag: inst.griffe() → [{ name, pos: [x, y, z] (Welt), farbe: '#rrggbb', ziehe(neuPos) }]
const griffFehler = new WeakSet();
function griffeVon(i) {
  if (!i?.griffe) return [];
  try { return (i.griffe() ?? []).filter((g) => g?.pos?.length === 3 && g.pos.every(Number.isFinite)); }
  catch (e) { if (!griffFehler.has(i)) { griffFehler.add(i); console.warn(i.name, 'griffe():', e); } return []; }
}
/** Liegt der Zielgriff hinter dem Todesstern selbst, gehört der Klick dem Todesstern (verschieben), nicht dem verdeckten Griff */
function griffVerdeckt(welt, i, g) {
  if (!i?.istLaser) return false;
  const e = welt.kam.pos, d = g.pos.map((x, k) => x - e[k]), l = Math.hypot(...d) || 1, oc = e.map((x, k) => x - i.pos[k]);
  const b = (oc[0] * d[0] + oc[1] * d[1] + oc[2] * d[2]) / l, D = b * b - (oc[0] ** 2 + oc[1] ** 2 + oc[2] ** 2 - i.radius ** 2);
  return D > 0 && -b - Math.sqrt(D) > 0 && -b - Math.sqrt(D) < l;
}
let griffAktiv = null;     // Name des Griffs unter dem Zeiger bzw. in der Hand

function zeichneGriffe(welt, w, h) {
  for (const g of griffeVon(welt.gewaehlt)) {
    const c = welt.kam.projiziere(g.pos, w, h); if (!c || griffVerdeckt(welt, welt.gewaehlt, g)) continue;
    const r = g.name === griffAktiv ? 11 : 8;
    z2.beginPath(); z2.arc(c[0], c[1], r, 0, Math.PI * 2); z2.fillStyle = g.farbe ?? '#ffd35a'; z2.fill();
    z2.lineWidth = 3; z2.strokeStyle = '#05070b'; z2.stroke();
    z2.beginPath(); z2.arc(c[0], c[1], r + 2.5, 0, Math.PI * 2); z2.lineWidth = 1.4; z2.strokeStyle = '#ffffff'; z2.stroke();
    z2.font = '600 12px system-ui'; z2.textAlign = 'left'; z2.lineJoin = 'round';
    z2.lineWidth = 3.5; z2.strokeStyle = '#05070bcc'; z2.strokeText(g.name, c[0] + r + 8, c[1] + 4);
    z2.fillStyle = '#ffffff'; z2.fillText(g.name, c[0] + r + 8, c[1] + 4);
  }
}

function zeichneAuswahl(welt) {
  const w = zeichen.clientWidth, h = zeichen.clientHeight;
  if (zeichen.width !== w || zeichen.height !== h) { zeichen.width = w; zeichen.height = h; }
  z2.clearRect(0, 0, w, h);
  zeichneWeg(welt, w, h);
  zeichneMasslatte(welt, w, h);
  if (!welt.gewaehlt) return;
  zeichneRing(welt, welt.gewaehlt, w, h);
  zeichneLinie();
  zeichneGriffe(welt, w, h);
}

/** Maßlatte neben dem gewählten Effekt: 1,8 m hoch (Körpergröße eines Menschen), Marken je 0,5 m; dazu die Breite des Effekts in Metern.
    So sieht man sofort, wie groß ein Effekt wirklich ist (Welteinheit = 1 m). */
function zeichneMasslatte(welt, w, h) {
  if (!welt.einstellungen.massstab) return;
  const i = welt.gewaehlt ?? welt.kam.folgt ?? welt.instanzen[0]; if (!i) return;
  const kam = welt.kam, r = kam.rechts, ext = i.halb ? Math.max(...i.halb) : i.radius;
  const x0 = i.pos[0] + r[0] * (ext * 1.2 + 0.5), z0 = i.pos[2] + r[2] * (ext * 1.2 + 0.5);
  const p = (y) => kam.projiziere([x0, y, z0], w, h), fuss = p(0), kopf = p(1.8);
  if (!fuss || !kopf) return;
  z2.save(); z2.lineCap = 'round'; z2.textAlign = 'left'; z2.font = '600 11px system-ui';
  const linie = (a, b, breite, farbe) => { z2.beginPath(); z2.moveTo(a[0], a[1]); z2.lineTo(b[0], b[1]); z2.lineWidth = breite; z2.strokeStyle = farbe; z2.stroke(); };
  linie(fuss, kopf, 4, '#05070bcc'); linie(fuss, kopf, 2, '#ffd35a');
  for (const m of [0.5, 1, 1.5, 1.8]) {
    const q = p(m); if (!q) continue;
    linie([q[0] - 5, q[1]], [q[0] + 5, q[1]], 3.5, '#05070bcc'); linie([q[0] - 5, q[1]], [q[0] + 5, q[1]], 1.6, '#ffd35a');
  }
  const text = `1,8 m · ${i.name}: ≈ ${(2 * ext).toFixed(ext < 1 ? 1 : 0)} m breit`;
  z2.lineJoin = 'round'; z2.lineWidth = 3.5; z2.strokeStyle = '#05070bcc'; z2.strokeText(text, kopf[0] + 9, kopf[1] + 4);
  z2.fillStyle = '#ffe9a8'; z2.fillText(text, kopf[0] + 9, kopf[1] + 4);
  z2.restore();
}

/** Verbindungslinie Effekt → Feintuning-Karte (wie die Bau-Linie bei Homeworld) */
function zeichneLinie() {
  if (!linie) return;
  const [a, b] = [linie.von, linie.zu], knick = [a[0] + (b[0] - a[0]) * 0.55, b[1]];
  const farbe = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#6a6cf0';
  z2.save(); z2.lineCap = 'round'; z2.lineJoin = 'round';
  z2.strokeStyle = 'rgba(255,255,255,.75)'; z2.lineWidth = 4;
  z2.beginPath(); z2.moveTo(a[0], a[1]); z2.lineTo(knick[0], knick[1]); z2.lineTo(b[0], b[1]); z2.stroke();
  z2.strokeStyle = farbe; z2.lineWidth = 1.6; z2.stroke();
  z2.fillStyle = '#fff'; z2.beginPath(); z2.arc(a[0], a[1], 4.5, 0, Math.PI * 2); z2.fill();
  z2.fillStyle = farbe; z2.beginPath(); z2.arc(a[0], a[1], 3, 0, Math.PI * 2); z2.fill();
  z2.beginPath(); z2.arc(b[0], b[1], 3, 0, Math.PI * 2); z2.fill();
  z2.restore();
}

function zeichneRing(welt, i, w, h) {
  const c = welt.kam.projiziere(i.pos, w, h); if (!c) return;
  const r = (i.radius / (c[2] * welt.kam.tanHalbFov)) * (h / 2);
  const fuss = welt.kam.projiziere([i.pos[0], 0.01, i.pos[2]], w, h);
  z2.strokeStyle = '#7fb4ff99'; z2.lineWidth = 1.2; z2.beginPath();
  for (let n = 0; n <= 48; n++) {
    const a = (n / 48) * Math.PI * 2, p = welt.kam.projiziere([i.pos[0] + Math.cos(a) * i.radius, 0.02, i.pos[2] + Math.sin(a) * i.radius], w, h);
    if (p) { if (n) z2.lineTo(p[0], p[1]); else z2.moveTo(p[0], p[1]); }
  }
  z2.stroke();
  if (fuss && i.pos[1] - i.radius > 0.3) { z2.beginPath(); z2.setLineDash([3, 5]); z2.moveTo(c[0], c[1]); z2.lineTo(fuss[0], fuss[1]); z2.stroke(); z2.setLineDash([]); }
  z2.fillStyle = '#dbe8ff'; z2.font = '12px system-ui'; z2.textAlign = 'center'; z2.fillText((welt.kam.folgt === i ? '◎ ' : '') + i.name, c[0], Math.max(40, c[1] - r - 8));
}

function bedienung(welt) {
  const kam = welt.kam;
  let zieh = null;
  const sichtstrahl = (x, y) => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    return { o: kam.pos, d: kam.strahl((x / w) * 2 - 1, 1 - (y / h) * 2, w / h) };
  };
  const skalar = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const meterJePixel = (p) => {
    const e = kam.pos, tiefe = Math.max(0.5, skalar([p[0] - e[0], p[1] - e[1], p[2] - e[2]], kam.vor));
    return (tiefe * kam.tanHalbFov) / (canvas.clientHeight / 2);
  };

  // Sichtstrahl gegen das Volumen eines Effekts: Box inst.halb (große Rechengebiete), sonst Kugel inst.radius → [rein, raus] oder null
  const schnitt = (s, i) => {
    if (i.halb) {
      let rein = 0, raus = Infinity;
      for (let k = 0; k < 3; k++) {
        const a = (i.pos[k] - i.halb[k] - s.o[k]) / (s.d[k] || 1e-9), b = (i.pos[k] + i.halb[k] - s.o[k]) / (s.d[k] || 1e-9);
        rein = Math.max(rein, Math.min(a, b)); raus = Math.min(raus, Math.max(a, b));
      }
      return raus >= rein ? [rein, raus] : null;
    }
    const r = Math.max(i.radius, 12 * meterJePixel(i.pos));        // ferne oder winzige Effekte behalten 12 px Fangradius
    const om = [s.o[0] - i.pos[0], s.o[1] - i.pos[1], s.o[2] - i.pos[2]], b = skalar(om, s.d), disk = b * b - skalar(om, om) + r * r;
    if (disk < 0) return null;
    const wurzel = Math.sqrt(disk);
    return wurzel - b >= 0 ? [Math.max(0, -b - wurzel), wurzel - b] : null;
  };
  const volumen = (i) => (i.halb ? 8 * i.halb[0] * i.halb[1] * i.halb[2] : (4 / 3) * Math.PI * i.radius ** 3);
  // Der vorderste Treffer gewinnt; überlappt ihn ein kleinerer (Effekt in einem großen Gebiet), gewinnt der kleinere
  const treffer = (x, y) => {
    const s = sichtstrahl(x, y), alle = [];
    for (const i of welt.instanzen) { const t = schnitt(s, i); if (t) alle.push({ inst: i, rein: t[0], raus: t[1], v: volumen(i) }); }
    if (!alle.length) return null;
    alle.sort((a, b) => a.rein - b.rein || a.v - b.v);
    let beste = alle[0];
    for (const t of alle) if (t.rein <= beste.raus && t.v < beste.v) beste = t;
    // Anfasshöhe: die Stelle des Sichtstrahls nächst der Mitte (innerhalb des Volumens), so bleibt der Effekt unter der Maus
    const m = beste.inst.pos, nah = Math.max(beste.rein, Math.min(beste.raus, skalar([m[0] - s.o[0], m[1] - s.o[1], m[2] - s.o[2]], s.d)));
    return { inst: beste.inst, innen: beste.rein === 0, hoehe: s.o[1] + s.d[1] * nah - m[1] };   // innen: Kamera steckt im Volumen
  };
  const griffBei = (x, y, art) => {
    const w = canvas.clientWidth, h = canvas.clientHeight; let beste = null, nah = art === 'touch' ? 26 : 16;
    griffeVon(welt.gewaehlt).forEach((g, n) => {
      const c = kam.projiziere(g.pos, w, h); if (!c || griffVerdeckt(welt, welt.gewaehlt, g)) return;
      const a = Math.hypot(x - c[0], y - c[1]);
      if (a <= nah) { nah = a; beste = { g, n }; }
    });
    return beste;
  };
  // Waffe unter der Maus: liegt an (oder knapp neben) dem Zeiger ein schneidbarer Körper? Knapp daneben zählt, damit ein Schnitt
  // außerhalb der Kante beginnen kann
  const waffeBei = (x, y) => {
    if (welt.hand.werkzeug === 'greifen' || welt.zielen.an) return null;
    const l = welt.instanzen.includes(welt.laser) ? welt.laser : welt.instanzen.find((i) => i.istLaser);
    if (!l?.erster) return null;
    const weit = welt.hand.werkzeug === 'angriff' ? 6 : 40;
    for (const [dx, dy] of [[0, 0], [weit, 0], [-weit, 0], [0, weit], [0, -weit], [weit * 0.7, weit * 0.7], [-weit * 0.7, -weit * 0.7], [weit * 0.7, -weit * 0.7], [-weit * 0.7, weit * 0.7]]) {
      const s = sichtstrahl(x + dx, y + dy), h = l.erster(s.o, s.d);
      if (h.koerper) return { laser: l, ziel: h.koerper, weite: h.t };
    }
    return null;
  };
  const malePunkt = (laser) => {
    const s = welt.zeiger.strahl, p = laser.mausZiel(), h = laser.erster(s.o, s.d);
    const q = { p, an: malt.length > 0 };
    if (h.koerper?.koerper) { q.koerper = h.koerper; q.ruhe = h.koerper.koerper.zuRuhelage(h.punkt); }
    malt.push(q);
  };
  const aufEbene = (s, y) => { const t = (y - s.o[1]) / s.d[1]; return t > 0 && t < 200 ? [s.o[0] + s.d[0] * t, y, s.o[2] + s.d[2] * t] : null; };
  // Weg eines gezogenen Punkts seit dem letzten Schritt: waagerecht auf der Ebene durch den Punkt, mit Umschalt senkrecht
  const zugWeg = (punkt, s, e) => {
    const dx = e.clientX - zieh.ax, dy = e.clientY - zieh.ay, alt = zieh.strahl;
    zieh.ax = e.clientX; zieh.ay = e.clientY; zieh.strahl = s;
    const m = meterJePixel(punkt);
    if (e.shiftKey) return [0, -dy * m, 0];
    if (Math.abs(alt.d[1]) > 0.12 && Math.abs(s.d[1]) > 0.12) {
      const a = aufEbene(alt, punkt[1]), b = aufEbene(s, punkt[1]);
      if (a && b) return [b[0] - a[0], 0, b[2] - a[2]];
    }
    // flacher Blick auf die Ebene (z. B. Kamera auf Höhe des Effekts): nach Bildschirmrichtung, Maus hoch = weg von der Kamera
    const r = kam.rechts, v = kam.vor, l = Math.hypot(v[0], v[2]) || 1;
    return [r[0] * dx * m - (v[0] / l) * dy * m * 2, 0, r[2] * dx * m - (v[2] / l) * dy * m * 2];
  };
  const rand = (x) => Math.max(-welt.kante, Math.min(welt.kante, x));

  const ende = () => {
    if (!zieh) return;
    const z = zieh; zieh = null;
    if (z.feuer) { welt.zielen.feuert = false; welt.hand.druck = false; welt.schmutz(); return; }
    if (z.malt) { if (malt.length > 1) z.malt.fahre(malt, { auge: [...kam.pos] }); malt = null; welt.schmutz(); return; }
    if (z.innen && z.weg < 4 && welt.instanzen.includes(z.innen)) welt.waehle(z.innen);
    if (!z.inst && !z.griff) return;
    if (z.inst) z.inst.vel = z.weg > 4 && performance.now() - z.zeit < 120 ? z.vel : [0, 0, 0];
    griffAktiv = null; welt.greift = false; kam.halte(false); welt.schmutz();
    if (z.weg >= 4) reglerAuffrischen(welt, z.griff?.S);
  };

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    ende();
    canvas.setPointerCapture(e.pointerId);
    const x = e.clientX, y = e.clientY, links = e.button === 0 && !e.altKey;       // Alt + Ziehen dreht immer
    welt.zeiger.strahl = sichtstrahl(x, y);
    // Zielmodus: linke Taste feuert, rechte dreht die Kamera. Den Todesstern selbst anfassen verschiebt ihn weiterhin.
    if (welt.zielen.an) {
      const t = treffer(x, y);
      if (links && !(t && t.inst.istLaser)) { welt.zielen.feuert = true; zieh = { x, y, feuer: true, weg: 0 }; welt.schmutz(); return; }
      if (e.button === 2) { zieh = { x, y, ax: x, ay: y, taste: 0, strahl: sichtstrahl(x, y), inst: null, griff: null, vel: [0, 0, 0], zeit: performance.now(), weg: 0 }; return; }
    }
    const griff = links ? griffBei(x, y, e.pointerType) : null;                    // Griffe haben Vorrang
    // Waffe: auf einem Körper drücken = benutzen (die Waffe selbst anfassen verschiebt sie weiterhin)
    const w = links && !griff && !e.shiftKey && !e.ctrlKey && !treffer(x, y)?.inst.istLaser ? waffeBei(x, y) : null;
    if (w) {
      welt.laser = w.laser; kam.loese(); w.laser.zielWeite = w.weite;
      if (welt.hand.werkzeug === 'schneiden') { w.laser.halt(); welt.hand.druck = true; zieh = { x, y, feuer: true, weg: 0 }; }
      else if (welt.hand.werkzeug === 'zeichnen') { w.laser.halt(); malt = []; malePunkt(w.laser); zieh = { x, y, malt: w.laser, weg: 0, mx: x, my: y }; }
      else w.laser.angreifen(w.ziel);
      welt.schmutz(); return;
    }
    const t = links && !griff ? treffer(x, y) : null;
    const i = t && !t.innen ? t.inst : null;                                       // aus dem Inneren eines Gebiets heraus: drehen
    zieh = { x, y, ax: x, ay: y, taste: e.button, strahl: sichtstrahl(x, y), inst: i, innen: t?.innen ? t.inst : null, griff: null, vel: [0, 0, 0], zeit: performance.now(), weg: 0 };
    if (griff) {
      const von = welt.gewaehlt;
      zieh.griff = { inst: von, n: griff.n, name: griff.g.name, p: [...griff.g.pos], S: { ...von.S } };
      griffAktiv = griff.g.name;
    } else if (i) { welt.waehle(i); zieh.hoehe = t.hoehe; }
    if (griff || i) { welt.greift = true; kam.halte(true); welt.schmutz(); }
  });
  canvas.addEventListener('pointermove', (e) => {
    const s = sichtstrahl(e.clientX, e.clientY);
    welt.zeiger.strahl = s; welt.zeiger.x = e.clientX / canvas.clientWidth; welt.zeiger.y = e.clientY / canvas.clientHeight;
    if (welt.zielen.an) welt.schmutz();
    if (zieh?.feuer) { welt.schmutz(); return; }
    if (zieh?.malt) { if (Math.hypot(e.clientX - zieh.mx, e.clientY - zieh.my) > 5) { zieh.mx = e.clientX; zieh.my = e.clientY; malePunkt(zieh.malt); } return; }
    if (!zieh) {
      const g = griffBei(e.clientX, e.clientY, e.pointerType);
      griffAktiv = g?.g.name ?? null; canvas.style.cursor = g ? 'move' : waffeBei(e.clientX, e.clientY) ? 'crosshair' : '';
      return;
    }
    const gezogen = zieh.inst ?? zieh.griff?.inst;
    if (gezogen && !welt.instanzen.includes(gezogen)) return ende();
    const dx = e.clientX - zieh.x, dy = e.clientY - zieh.y; zieh.x = e.clientX; zieh.y = e.clientY; zieh.weg += Math.abs(dx) + Math.abs(dy);
    const i = zieh.inst, gz = zieh.griff;
    if (gz) {
      if (zieh.weg < 4) return;
      const liste = griffeVon(gz.inst), g = liste[gz.n]?.name === gz.name ? liste[gz.n] : liste.find((x) => x.name === gz.name);
      if (!g) return;
      const d = zugWeg(gz.p, s, e);
      gz.p = gz.p.map((x, k) => x + d[k]);
      try { g.ziehe([...gz.p]); } catch (f) { console.warn(gz.inst.name, 'ziehe():', f); }
      welt.schmutz();
    } else if (i) {
      if (zieh.weg < 4) return;
      const alt = [...i.pos];
      const d = zugWeg([i.pos[0], i.pos[1] + zieh.hoehe, i.pos[2]], s, e);
      if (d[1]) i.pos[1] = Math.max(i.radius, i.pos[1] + d[1]);
      if (d[0] || d[2]) { i.pos[0] = rand(i.pos[0] + d[0]); i.pos[2] = rand(i.pos[2] + d[2]); }
      const jetzt = performance.now(), dt = Math.max(0.008, (jetzt - zieh.zeit) / 1000); zieh.zeit = jetzt;
      zieh.vel = i.pos.map((x, n) => 0.5 * zieh.vel[n] + 0.5 * Math.max(-25, Math.min(25, (x - alt[n]) / dt)));
      welt.schmutz();
    } else if (zieh.taste === 0) kam.drehe(dx, dy);
    else kam.schiebe(dx, dy);
  });
  canvas.addEventListener('pointerup', ende); canvas.addEventListener('pointercancel', ende); canvas.addEventListener('lostpointercapture', ende);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); kam.zoom(e.deltaY); }, { passive: false });
  canvas.addEventListener('dblclick', (e) => {
    if (e.button !== 0 || e.altKey || welt.zielen.an || griffBei(e.clientX, e.clientY) || waffeBei(e.clientX, e.clientY)) return;
    const t = treffer(e.clientX, e.clientY);
    if (t) fokus(welt, t.inst); else kam.loese();                                  // Doppelklick ins Leere löst die Bindung
  });
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, select, textarea') || e.ctrlKey || e.metaKey) return;
    const t = e.key.toLowerCase();
    if ('wasdqe'.includes(t) && t.length === 1) welt.tasten.add(t);
    if (t === 'f' && welt.gewaehlt) fokus(welt, welt.gewaehlt);
    if (t === 'delete' && welt.gewaehlt) welt.entferne(welt.gewaehlt);
    if (t === ' ') { e.preventDefault(); welt.einstellungen.pause = !welt.einstellungen.pause; const h = document.querySelector('[data-welt="pause"]'); if (h) h.checked = welt.einstellungen.pause; welt.schmutz(); }
  });
  addEventListener('keyup', (e) => welt.tasten.delete(e.key.toLowerCase()));
  addEventListener('blur', () => welt.tasten.clear());
  for (const b of document.querySelectorAll('[data-klapp]')) b.onclick = () => klappen(b.dataset.klapp, !document.getElementById(b.dataset.klapp).classList.contains('offen'));
  welt.kante = 28;
}

start().catch((e) => { console.error(e); meldung(`<b>Start fehlgeschlagen.</b><br>${e.message}`); });
