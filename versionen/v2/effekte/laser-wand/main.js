// Laser-Effekte – Seite: Regler, Qualitätsstufen, Szenenwahl, gebremste Bildschleife.
// Die Physik steckt in den Szenen (szene_*.js) und den Modulen unter effekte/physik, effekte/licht.
import { gpuStarten, uniform, bildSchleife, startFreigabe } from '../kern/gpu.js';
import { kameraStarten } from '../kern/kamera.js';
import { v3 } from '../kern/mathe.js';
import { schwarzkoerperTabelle } from '../licht/schwarzkoerper.js';
import { rayleigh } from './werte.js';

const SZENEN = { wand: () => import('./szene_wand.js'), mond: () => import('./szene_mond.js') };

import { QUALI } from './qualitaet.js';

import { REGLER } from './regler.js';

const $ = (id) => document.getElementById(id);
const info = $('info');
const R = {}, ruecksetzer = [], vorgabeSetzen = {};
const url = new URLSearchParams(location.search);

// ── v2 08.12.: Menü wie der Felsplanet (procedural-planets): je Funktion ein Haken „Name · Version · Datum“ mit ⓘ,
// darunter ihre Regler (nur sichtbar, wenn an). Alles an = genau die Urfassung v1 (alt/original/effekte/laser-wand).
// Daten der Versionen = Änderungsdatum der Datei, in der die Funktion steckt (Urfassung Fluid-Gas-Planet/effekte).
const RG = Object.fromEntries(Object.values(REGLER).flat().map((r) => [r[0], r]));
const nimm = (...k) => k.map((x) => RG[x]);
const MENUE = [
  { titel: 'Ziel', wahl: { k: 'szene', name: 'Objekt', info: 'Was der Laser schneidet. Betonwand: Höhenfeld-Abtrag (szene_wand.js, wand.wgsl). Todesstern → Mond: Pegelmengen-Abtrag, der Mond bricht in zwei Hälften, die auseinandertreiben (szene_mond.js, physik/koerper).',
    optionen: [['wand', 'Betonwand · v1 · 06.10.'], ['mond', 'Todesstern → Mond · v1 · 15.11.']] } },
  { titel: 'Hintergrund', bausteine: [
    { k: 'himmel', name: 'Himmel', ver: 'v1 · 05.10.', szenen: ['wand'], info: 'Himmelsverlauf nach Höhe plus Sonnenscheibe (bild.wgsl, himmel). Aus: schwarzer Hintergrund.' },
    { k: 'boden', name: 'Boden', ver: 'v1 · 05.10.', szenen: ['wand'], info: 'Sandboden vor der Wand mit Rauchschatten und Laserlicht (bild.wgsl). Aus: kein Boden.' },
    { k: 'planet', name: 'Gasplanet', ver: 'v1 · 15.11.', szenen: ['mond'], info: 'Gasplanet mit zonalen Bändern hinter dem Mond (objekte/gasplanet.wgsl). Aus: Planet aus dem Bild wie in der eingebetteten Fassung.' }] },
  { titel: 'Laser', bausteine: [
    { k: 'strahl', name: 'Strahl', ver: 'v1 · 05.10.', info: 'Gaußstrahl: Leistung, Taille, Wellenlänge, Strahlqualität, Fokus, Dunst (laser.wgsl, physik/strahl). Aus: Laser schweigt.', regler: nimm('P', 'w0', 'lambda', 'M2', 'fokus', 'dunst') },
    { k: 'schwenk', name: 'Schwenk', ver: 'v1 · 06.10.', info: 'Der Strahl fährt eine Lissajous-Bahn über das Ziel (szene_wand.js / szene_mond.js). Aus: Strahl steht still.', regler: nimm('schwenk') },
    { k: 'maus', name: 'Maus zielt', ver: 'v1 · 06.10.', an: false, info: 'Der Strahl folgt dem Mauszeiger statt der Bahn (main.js, szene.zielen).' }] },
  { titel: 'Schnitt', bausteine: [
    { k: 'abtrag', name: 'Abtrag (Schnitt)', ver: 'v1 · 05.10.', info: 'Heizen, Verdampfen und Abtragen des Werkstoffs; Schnittstärke über Absorption, Verdampfungswärme und Bohrtempo (wand.wgsl, physik/koerper). Aus: Verdampfungswärme unendlich, nichts wird abgetragen.', regler: nimm('A', 'Tv', 'Lv', 'bohr', 'delta', 'alpha', 'eps', 'haut') }] },
  { titel: 'Rauch', bausteine: [
    { k: 'rauch', name: 'Rauch und Feuer', ver: 'v1 · 06.10.', info: 'Dampf und Staub aus der Schnittfuge im 3D-Gasgitter mit Auftrieb, Wirbelverstärkung und Mehrfachstreuung (kopplung.wgsl, physik/gas, bild.wgsl). Aus: keine Quelle und kein Rauchbild.', regler: nimm('wirbel', 'dampf', 'staub', 'jet', 'albedo', 'mischen', 'kuehl') },
    { k: 'rschatten', name: 'Rauchschatten', ver: 'v1 · 05.10.', szenen: ['wand'], info: 'Der Rauch wirft Schatten auf Wand und Boden (bild.wgsl, rauch_schatten). Aus: volles Sonnenlicht.' }] },
  { titel: 'Bild', bausteine: [
    { k: 'glut', name: 'Glühen (Planck)', ver: 'v1 · 05.10.', info: 'Heißes Gestein und Gas leuchten nach dem Planckschen Strahlungsgesetz (licht/schwarzkoerper.js). Aus: kein Glühen.', regler: nimm('gluehen') },
    { k: 'sonne', name: 'Sonnenlicht', ver: 'v1 · 05.10.', info: 'Sonne mit Henyey-Greenstein-Phase und Oktaven-Mehrfachstreuung im Rauch. Aus: nur Umgebungs- und Laserlicht.', regler: nimm('sonne') },
    { k: 'film', name: 'Filmkurve', ver: '', immer: true, szenen: ['wand'], info: 'Abbildung von HDR auf den Bildschirm. v1 05.10.: ACES-Näherung (Narkowicz 2015), so sah die Urfassung aus. v2 01.12.: erweiterte Reinhard-Kurve (Weißpunkt 4), die die VFX-Karte am 01.12. eingesetzt hat.',
      version: { k: 'filmV', optionen: [['1', 'v1 · 05.10. · ACES (Narkowicz)'], ['2', 'v2 · 01.12. · Reinhard Weißpunkt 4']] }, regler: nimm('belichtung') }] },
];
const SPEICHER = 'laserbuehne-v2';
const AN = (() => { try { return JSON.parse(localStorage.getItem(SPEICHER) ?? '{}'); } catch { return {}; } })();
for (const g of MENUE) for (const b of g.bausteine ?? []) if (!(b.k in AN)) AN[b.k] = b.an ?? true;
AN.filmV ??= '1'; AN.szene ??= url.get('szene') || 'wand';
const merke = () => localStorage.setItem(SPEICHER, JSON.stringify(AN));
const sichtbar = [];   // [element, szenen] – je Szene ein-/ausblenden
const I_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="4.8" r="1" fill="currentColor"/><path d="M8 7.2v4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let tipp = null;
function iKnopf(zeile, titel, text, kurz) {
  const b = el('button', 'i'); b.type = 'button'; b.innerHTML = I_SVG; b.setAttribute('aria-label', 'Erklärung: ' + titel);
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const d = $('detail'); d.hidden = false; d.querySelector('h3').textContent = titel; d.querySelector('div').textContent = text; };
  if (kurz) {
    zeile.addEventListener('pointerenter', () => { tipp ??= document.body.appendChild(el('div', 'tipp')); const r = zeile.getBoundingClientRect(); tipp.textContent = kurz; tipp.hidden = false;
      tipp.style.top = r.top + 'px'; tipp.style.left = Math.max(8, r.left - tipp.offsetWidth - 14) + 'px'; });
    zeile.addEventListener('pointerleave', () => { if (tipp) tipp.hidden = true; });
  }
  return b;
}
function reglerZeile([k, name, min, max, start, formel, log]) {
  const zuW = (s) => log ? min * Math.pow(max / min, s / 1000) : min + (max - min) * s / 1000;
  const zuS = (v) => log ? 1000 * Math.log(v / min) / Math.log(max / min) : 1000 * (v - min) / (max - min);
  const z = el('label', 'regler'), kopf = el('div', 'kopf'), n = el('span', 'name', name.replace(/\s*\[.*\]$/, '')), w = el('span', 'wert');
  const ein = el('input'); ein.type = 'range'; ein.min = 0; ein.max = 1000;
  const zeigen = () => { const e = name.match(/\[(.*)\]$/)?.[1]; w.textContent = `${+R[k].toPrecision(3)}${e ? ' ' + e : ''}`; z.classList.toggle('geaendert', R[k] !== start); };
  const setzen = (v) => { R[k] = v; ein.value = zuS(v); zeigen(); };
  ein.oninput = () => { R[k] = zuW(+ein.value); zeigen(); };
  n.ondblclick = (e) => { e.preventDefault(); setzen(start); };   // wie Planeten: Doppelklick = nur diesen Regler zurück
  ruecksetzer.push(() => setzen(start)); vorgabeSetzen[k] = setzen;
  setzen(url.has(k) ? +url.get(k) : start);
  n.append(iKnopf(z, name, `${formel}\n\nStartwert ${start}. Doppelklick auf den Namen setzt nur diesen Regler zurück. Quelle: regler.js der Urfassung.`));
  kopf.append(n, w); z.append(kopf, ein);
  return z;
}
let szeneWechsel = null;
function reglerBauen() {
  const box = $('regler');
  for (const g of MENUE) {
    const sek = el('section', 'gruppe'), h = el('h2', null, g.titel), zu = el('button', 'zu', '−'); zu.type = 'button';
    zu.onclick = () => { sek.classList.toggle('eingeklappt'); zu.textContent = sek.classList.contains('eingeklappt') ? '+' : '−'; };
    h.append(zu); sek.append(h);
    if (g.wahl) {
      const z = el('label', 'zeile'), n = el('span', 'name', g.wahl.name), sel = el('select');
      for (const [v, t] of g.wahl.optionen) { const o = el('option', null, t); o.value = v; sel.append(o); }
      sel.value = AN[g.wahl.k]; sel.onchange = () => { AN[g.wahl.k] = sel.value; merke(); szeneWechsel?.(sel.value); };
      n.append(iKnopf(z, g.wahl.name, g.wahl.info)); z.append(n, sel); sek.append(z);
    }
    for (const b of g.bausteine ?? []) {
      const block = el('div', 'baustein'), zeile = el('label', 'haken'), titel = b.name + (b.ver ? ' · ' + b.ver : '');
      const unter = el('div', 'unter');
      if (!b.immer) {
        const box = el('input'); box.type = 'checkbox'; box.checked = !!AN[b.k];
        box.onchange = () => { AN[b.k] = box.checked; merke(); unter.hidden = !box.checked; };
        unter.hidden = !box.checked; zeile.append(box);
      }
      zeile.append(el('span', null, titel), iKnopf(zeile, titel, b.info, b.ver || null));
      block.append(zeile);
      if (b.version) {
        const z = el('label', 'zeile'), n = el('span', 'name', b.name + ': Version'), sel = el('select');
        for (const [v, t] of b.version.optionen) { const o = el('option', null, t); o.value = v; sel.append(o); }
        sel.value = AN[b.version.k]; sel.onchange = () => { AN[b.version.k] = sel.value; merke(); };
        z.append(n, sel); unter.append(z);
      }
      for (const r of b.regler ?? []) unter.append(reglerZeile(r));
      block.append(unter); sek.append(block);
      if (b.szenen) sichtbar.push([block, b.szenen]);
    }
    box.append(sek);
  }
}
const szeneZeigen = (name) => { for (const [e, sz] of sichtbar) e.hidden = !sz.includes(name); };
/** Wirksame Werte: Haken aus = Funktion ausgeschaltet (Regler bleiben stehen), dazu Schalter-Bits für die Shader (v2) */
function wirksam() {
  const E = { ...R };
  if (!AN.schwenk) E.schwenk = 0;
  if (!AN.abtrag) E.Lv = Infinity;                       // Abtrag ∝ 1/L → 0
  if (!AN.rauch) { E.dampf = 0; E.staub = 0; E.jet = 0; }
  if (!AN.glut) E.gluehen = 0;
  if (!AN.sonne) E.sonne = 0;
  E.__schalter = (AN.himmel ? 0 : 1) | (AN.boden ? 0 : 2) | (AN.rauch ? 0 : 4) | (AN.rschatten ? 0 : 8) | (AN.filmV === '2' ? 16 : 0) | (AN.planet ? 0 : 32);
  return E;
}

try { reglerBauen(); await start(); } catch (e) { info.textContent = 'Fehler:\n' + e.message; console.error(e); }

async function start() {
  const canvas = $('c');
  const gpu = await gpuStarten(canvas);
  await startFreigabe(gpu, $('warnung'));
  const d = gpu.device;
  if (url.has('pruefen')) window.__gpu = gpu;
  const planck = await schwarzkoerperTabelle(gpu);
  const uKam = uniform(gpu, 80, 'kamera');

  const kam = kameraStarten(canvas, {});
  let szene = null, szeneName = AN.szene, qName = url.get('q') || (gpu.diskret ? 'pc' : 'handy');
  let feuer = true, maus = false, mausPos = [0.5, 0.5], laedt = false, altRes = null;
  const schleife = bildSchleife(gpu, bild, { maxFps: QUALI[qName].fps });
  if (url.has('pruefen')) window.__schleife = schleife;

  async function laden() {
    if (laedt) return;
    laedt = true;
    const alt = szene; szene = null;
    try {
      // Erst die GPU-Arbeit der alten Szene und laufende Rücklesungen abwarten, dann alles freigeben (sonst: Absturz beim Umschalten)
      await alt?.beenden?.();
      await d.queue.onSubmittedWorkDone();
      if (altRes) { altRes.forEach((r) => { try { r.destroy(); } catch { /* schon weg */ } altRes.delete(r); gpu.verfolgt.delete(r); }); }
      const vorher = new Set(gpu.verfolgt);
      const mod = await SZENEN[szeneName]();
      szene = await mod.erstellen(gpu, QUALI[qName], planck, uKam);
      altRes = new Set([...gpu.verfolgt].filter((r) => !vorher.has(r)));
      if (!alt || alt.name !== mod.name) {
        for (const [k, v] of Object.entries(mod.vorgaben || {})) vorgabeSetzen[k]?.(v);
        const k = { ...mod.kamera };
        const kp = url.get('kam')?.split(',').map(Number);
        if (kp && !alt) Object.assign(k, { yaw: kp[0], pitch: kp[1], abstand: kp[2] });
        Object.assign(kam, k); kam.zielSoll = [...k.ziel]; kam.abstandSoll = k.abstand;
      }
      szene.name = mod.name;
      if (url.has('pruefen')) window.__szene = szene;
      if (url.has('pruefen')) window.__pruefen = async () => ({ S: await szene.gas.statistik(), V: await szene.gas.statistik(szene.gas.V[0]), rand: await szene.gas.statistik(szene.gas.rand), quelle: await szene.gas.statistik(szene.gas.quelleS) });
    } catch (e) { info.textContent = 'Fehler:\n' + e.message; console.error(e); }
    laedt = false;
  }

  // Leiste
  $('neu').onclick = () => (szene?.neuLaden ? laden() : szene?.neu());
  $('alle').onclick = () => ruecksetzer.forEach((f) => f());
  szeneWechsel = (n) => { szeneName = n; szeneZeigen(n); laden(); };   // v2: Ziel im Menü statt in der Leiste
  szeneZeigen(szeneName);
  $('quali').innerHTML = Object.entries(QUALI).map(([k, q]) => `<option value="${k}">${q.name}</option>`).join('');
  $('quali').value = qName;
  $('quali').onchange = (e) => { qName = e.target.value; schleife.maxFps = QUALI[qName].fps; $('fps').value = String(QUALI[qName].fps); laden(); };
  $('fps').value = String(QUALI[qName].fps);
  $('fps').onchange = (e) => { schleife.maxFps = +e.target.value; };
  canvas.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); mausPos = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; });
  await laden();

  let alt = performance.now(), fps = 60;
  function bild(jetzt) {
    if (!szene) return;
    const echt = Math.min((jetzt - alt) / 1000, 0.1); alt = jetzt;
    fps += (1 / Math.max(echt, 1e-3) - fps) * 0.05;
    const dt = Math.min(Math.max(echt, 1 / 240), 1 / 30);   // Simulation in Echtzeit, auch bei 30 fps
    const Q = QUALI[qName];
    const [w, h] = gpu.groesse(Q.skala);
    kam.schritt(dt);
    const c = kam.daten();
    feuer = !!AN.strahl; maus = !!AN.maus;   // v2: Haken Strahl / Maus zielt
    let ziel = null;
    if (maus) {
      const a = w / h, t = Math.tan(c.fov / 2);
      const rd = v3.norm(v3.add(c.vor, v3.add(v3.mul(c.rechts, (mausPos[0] * 2 - 1) * a * t), v3.mul(c.oben, (1 - mausPos[1] * 2) * t))));
      ziel = szene.zielen(c.pos, rd);
    }
    d.queue.writeBuffer(uKam, 0, new Float32Array([...c.pos, Math.tan(c.fov / 2), ...c.vor, 0, ...c.rechts, 0, ...c.oben, 0, w, h, jetzt / 1000, R.belichtung]));
    const enc = d.createCommandEncoder();
    szene.schritt(enc, dt, wirksam(), feuer, ziel);
    szene.zeichnen(enc, gpu.ctx.getCurrentTexture().createView(), w, h);
    d.queue.submit([enc.finish()]);
    szene.nachAbgabe?.();
    const zR = rayleigh(R), theta = R.M2 * R.lambda * 1e-9 / (Math.PI * R.w0);
    info.textContent = `${gpu.name} · ${Q.name} ${w}×${h} · ${fps.toFixed(0)} fps (GPU ${schleife.ms.toFixed(1)} ms)\n`
      + `z_R = ${zR.toPrecision(3)} m · θ = ${(theta * 1e3).toPrecision(3)} mrad · I₀ = ${(2 * R.P / (Math.PI * R.w0 ** 2)).toExponential(2)} W/m²`
      + (szene.status ? ' · ' + szene.status() : '') + (gpu.fehler.length ? '\n' + gpu.fehler.join('\n') : '');
  }
}
