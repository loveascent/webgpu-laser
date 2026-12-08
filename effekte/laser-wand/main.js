// Laser · v3 · 08.12.2026 – Hauptseite des Laser-Repos (index.html im Wurzelordner).
// Physik und Bild stecken in den Szenen (szene_wand.js v3, szene_mond.js v1) und den Modulen unter effekte/.
// Neu gegenüber v2 (versionen/v2-2026-12-08):
//  • Menü mit dem Baukasten der VFX-Karte (ui/panel.js, Atrium-Kit-CSS): je Funktion Haken „Name · Version · Datum“ mit ⓘ,
//    Regler nur sichtbar, wenn an. Alle Haken der Urfassung an + Würfel/Rauchraum/Leuchten aus = Bild der Urfassung.
//  • Szenenwechsel als Warteschlange: v2 verwarf einen Wechsel, solange noch geladen wurde (`if (laedt) return`), und die Werte des
//    Todessterns (P = 1e8 W …) blieben in der Wand stehen → weißes Bild, Absturz. Jetzt: es wird geladen, bis die gewünschte Szene
//    steht, und jede Szene beginnt mit Startwerten + eigenen Vorgaben + dem, was der Nutzer in genau dieser Szene geändert hat.
//  • Steuerung: linke Taste auf Wand/Würfel/Mond halten = Laser folgt der Maus; daneben ziehen oder rechte Taste = Kamera drehen;
//    Rad = Abstand; Leertaste = Dauerfeuer (Selbstschwenk) an/aus; N = neu.
//  • Anzeige: Bilder je Sekunde, ms je Bild (Abstand der Bilder) und ms bis die GPU fertig ist (bildSchleife).
//  • Deutsch / Englisch (?lang=de|en, sonst Sprache des Browsers).
import { gpuStarten, uniform, bildSchleife, startFreigabe } from '../kern/gpu.js';
import { kameraStarten } from '../kern/kamera.js';
import { v3 } from '../kern/mathe.js';
import { schwarzkoerperTabelle } from '../licht/schwarzkoerper.js';
import { QUALI } from './qualitaet.js';
import { REGLER, REGLER_START } from './regler.js';
import { panelBauen, panelSprache } from '../../ui/panel.js';

const SZENEN = { wand: () => import('./szene_wand.js'), mond: () => import('./szene_mond.js') };
const $ = (id) => document.getElementById(id);
const url = new URLSearchParams(location.search);
const SPRACHE = (url.get('lang') || localStorage.getItem('webgpu-laser-sprache') || (navigator.language || 'en')).slice(0, 2) === 'de' ? 'de' : 'en';
const de = SPRACHE === 'de';
const t = (d, e) => (de ? d : e);
document.documentElement.lang = SPRACHE;

// ── Texte der Seite ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const SEITE = {
  szene: t('Szene', 'Scene'), version: t('Version', 'Version'), grafik: t('Grafik', 'Graphics'), qualitaet: t('Qualität', 'Quality'),
  bildrate: t('Bildrate', 'Frame rate'), frei: t('frei', 'free'), feuer: t('Dauerfeuer', 'Auto-fire'), neu: t('Neu', 'Reset'),
  hilfe: t('Linke Taste auf Wand, Würfel oder Mond halten: der Laser folgt der Maus und schneidet. Daneben ziehen oder rechte Taste: Kamera drehen. Rad: näher / weiter. Leertaste: Dauerfeuer an/aus (der Strahl schwenkt selbst). N: neuer Würfel / neue Wand. Jede Funktion hat rechts einen Haken mit Version und ⓘ.',
    'Hold the left button on the wall, cube or moon: the laser follows the mouse and cuts. Drag elsewhere or use the right button: orbit the camera. Wheel: zoom. Space: auto-fire on/off (the beam sweeps by itself). N: new cube / new wall. Every feature has a checkbox with version and ⓘ on the right.'),
  sprache: t('English', 'Deutsch'),
  ohneGpu: t('Dieser Browser kann kein WebGPU. Bitte Chrome oder Edge (aktuell) nehmen.', 'This browser has no WebGPU. Please use a current Chrome or Edge.'),
  menue: t('Laser · Einstellungen', 'Laser · Settings'),
};
const SZENEN_NAMEN = [['wand', t('Betonwand + Würfel · v3 · 08.12.', 'Concrete wall + cube · v3 · 08 Dec')], ['mond', t('Todesstern → Mond · v1 · 15.11.', 'Death ray → moon · v1 · 15 Nov')]];
const VERSIONEN = [
  ['', t('v3 · 08.12. · diese Seite (cinematisch)', 'v3 · 08 Dec · this page (cinematic)')],
  ['versionen/v2-2026-12-08/effekte/laser-wand/', t('v2 · 08.12. · Bühne mit Menü', 'v2 · 08 Dec · stage with menu')],
  ['versionen/v1-2026-10-06/effekte/laser-wand/', t('v1 · 06.10. · Urfassung', 'v1 · 06 Oct · original')],
];
panelSprache(de ? {} : { erkl: 'Explain: ', zu: 'Close', quelle: 'Source: ', dbl: 'Double-click the name to reset only this slider.', zurueck: 'back to', reset: 'Reset all sliders' });

// Reglernamen englisch (Formeln bleiben, wie sie in regler.js der Urfassung stehen)
const EN = { P: 'Power P [W]', w0: 'Beam waist w₀ [m]', lambda: 'Wavelength λ [nm]', M2: 'Beam quality M²', fokus: 'Focus (fraction of distance)',
  dunst: 'Haze σ_air [1/m]', schwenk: 'Sweep speed', A: 'Absorptance A (kerf)', Tv: 'Vaporisation T_v [K]', Lv: 'Heat of vaporisation L [MJ/kg]',
  bohr: 'Drilling speed limit [m/s]', delta: 'Heated layer δ [mm]', alpha: 'Thermal diffusivity α [m²/s]', eps: 'Emissivity ε', haut: 'Cooling skin d [mm]',
  wirbel: 'Vorticity confinement ε', dampf: 'Vapour per removal (expansion)', staub: 'Dust per removal', jet: 'Outflow [m/s]', albedo: 'Smoke albedo ϖ',
  mischen: 'Mixing k [1/s]', kuehl: 'Gas radiation', gluehen: 'Glow exposure', sonne: 'Sunlight', belichtung: 'Exposure' };
const RG = Object.fromEntries(Object.values(REGLER).flat().map((r) => [r[0], r]));
const regler = (...k) => k.map((x) => { const [key, name, min, max, start, formel, log] = RG[x];
  return { k: key, name: de ? name : EN[key], min, max, wert: VORGABE[key] ?? start, log: !!log, info: formel, fx: formel, quelle: 'regler.js (v1 · 06.10.)' }; });
// Leuchten (Bloom): einziger neuer Regler
const START = { ...REGLER_START, leuchtStaerke: 0.5 };
let VORGABE = { ...START };   // Ausgangswerte der geladenen Szene (Startwerte + ihre Vorgaben, z. B. Mond P = 1e8 W)

// ── Menü: je Funktion ein Haken „Name · Version · Datum“ (Daten = Änderungsdatum der Datei, in der die Funktion steckt) ─────────
function gruppen(szene) {
  const nur = (sz, b) => (sz.includes(szene) ? [b] : []);
  return [
    { titel: 'Laser', offen: true, bausteine: [
      { an: 'strahl', name: t('Strahl', 'Beam'), ver: t('v1 · 05.10.', 'v1 · 05 Oct'), info: t('Gaußstrahl: Leistung, Taille, Wellenlänge, Strahlqualität, Fokus, Dunst (laser.wgsl, physik/strahl). Aus: der Laser schweigt.', 'Gaussian beam: power, waist, wavelength, beam quality, focus, haze (laser.wgsl, physik/strahl). Off: the laser is silent.'),
        regler: regler('P', 'w0', 'lambda', 'M2', 'fokus', 'dunst') },
      { an: 'bahn', name: t('Schwenk', 'Sweep'), ver: t('v1 · 06.10.', 'v1 · 06 Oct'), info: t('Bei Dauerfeuer fährt der Strahl eine Lissajous-Bahn über das Ziel; mit Würfel über das größte Stück. Aus: der Strahl steht still.', 'With auto-fire the beam follows a Lissajous path over the target; with the cube over the largest piece. Off: the beam stands still.'),
        regler: regler('schwenk') }] },
    { titel: t('Ziel', 'Target'), offen: true, bausteine: [
      ...nur(['wand'], { an: 'wuerfel', name: t('Würfel', 'Cube'), ver: t('v1 · 08.12.', 'v1 · 08 Dec'), info: t('Schneidbarer Betonwürfel vor der Wand, aus der VFX-Karte (physik/bruch, wuerfel.js). Der Schnitt ist geometrisch, abgetrennte Stücke fallen (Rapier), Brocken zerfallen; die Schnittfuge raucht ins selbe Gasgitter wie die Wand. Aus: nur die Wand wie in der Urfassung.', 'Cuttable concrete cube in front of the wall, from the VFX map (physik/bruch, wuerfel.js). The cut is geometric, separated pieces fall (Rapier), chunks crumble; the kerf smokes into the same gas grid as the wall. Off: wall only, as in the original.') }),
      { an: 'abtrag', name: t('Abtrag (Schnitt)', 'Ablation (cut)'), ver: t('v1 · 05.10.', 'v1 · 05 Oct'), info: t('Heizen, Verdampfen und Abtragen des Werkstoffs; Schnittstärke über Absorption, Verdampfungswärme und Bohrtempo (wand.wgsl). Aus: nichts wird abgetragen.', 'Heating, vaporising and removing material; cut strength via absorptance, heat of vaporisation and drilling speed (wand.wgsl). Off: nothing is removed.'),
        regler: regler('A', 'Tv', 'Lv', 'bohr', 'delta', 'alpha', 'eps', 'haut') }] },
    { titel: t('Rauch', 'Smoke'), offen: true, bausteine: [
      { an: 'rauch', name: t('Rauch und Feuer', 'Smoke and fire'), ver: t('v1 · 06.10.', 'v1 · 06 Oct'), info: t('Der Rauch der Urfassung, unverändert: Dampf und Staub aus der Schnittfuge im 3D-Gasgitter mit Auftrieb, Wirbelverstärkung und Mehrfachstreuung (kopplung.wgsl, physik/gas, bild.wgsl). Aus: keine Quelle und kein Rauchbild.', 'The smoke of the original, unchanged: vapour and dust from the kerf in a 3D gas grid with buoyancy, vorticity confinement and multiple scattering (kopplung.wgsl, physik/gas, bild.wgsl). Off: no source, no smoke.'),
        regler: regler('wirbel', 'dampf', 'staub', 'jet', 'albedo', 'mischen', 'kuehl') },
      ...nur(['wand'], { an: 'rauchraum', name: t('Rauchraum groß', 'Large smoke volume'), ver: t('v1 · 08.12.', 'v1 · 08 Dec'), info: t('Das Gasgitter hat 3,2 m Kante statt 2 m, steht auf dem Boden und reicht höher; die Zellgröße bleibt etwa gleich (qualitaet.js gasRaum). Lädt die Szene neu. Aus: Box der Urfassung.', 'The gas grid is 3.2 m wide instead of 2 m, sits on the ground and reaches higher; cell size stays about the same (qualitaet.js gasRaum). Reloads the scene. Off: box of the original.') }),
      ...nur(['wand'], { an: 'rschatten', name: t('Rauchschatten', 'Smoke shadow'), ver: t('v1 · 05.10.', 'v1 · 05 Oct'), info: t('Der Rauch wirft Schatten auf Wand und Boden (bild.wgsl, rauch_schatten). Aus: volles Sonnenlicht.', 'The smoke casts shadows on wall and ground (bild.wgsl, rauch_schatten). Off: full sunlight.') })] },
    { titel: t('Bild', 'Image'), bausteine: [
      ...nur(['wand'], { an: 'leuchten', name: t('Leuchten (Bloom)', 'Glow (bloom)'), ver: t('v1 · 08.12.', 'v1 · 08 Dec'), info: t('Helles streut weich ins Bild wie bei einer Kamera: Verkleinerungskette mit 13 Proben und Vergrößerung mit 3×3-Zelt (Jimenez 2014), nur über einer Schwelle; aus der VFX-Karte (bild/leuchten.js). Aus: Bild der Urfassung.', 'Bright light bleeds softly like in a camera: 13-tap downsample chain and 3×3 tent upsample (Jimenez 2014), only above a threshold; from the VFX map (bild/leuchten.js). Off: image of the original.'),
        regler: [{ k: 'leuchtStaerke', name: t('Stärke', 'Strength'), min: 0, max: 3, wert: 0.5, info: t('Anteil des Leuchtens, das auf das Bild addiert wird.', 'Amount of glow added to the image.'), fx: 'c += 0.16 · Stärke · Leuchten', quelle: 'bild/leuchten.js' }] }),
      { an: 'glut', name: t('Glühen (Planck)', 'Glow (Planck)'), ver: t('v1 · 05.10.', 'v1 · 05 Oct'), info: t('Heißes Gestein und Gas leuchten nach dem Planckschen Strahlungsgesetz (licht/schwarzkoerper.js). Aus: kein Glühen.', 'Hot rock and gas emit light by Planck\'s law (licht/schwarzkoerper.js). Off: no glow.'), regler: regler('gluehen') },
      { an: 'sonnenlicht', name: t('Sonnenlicht', 'Sunlight'), ver: t('v1 · 05.10.', 'v1 · 05 Oct'), info: t('Sonne mit Henyey-Greenstein-Phase und Oktaven-Mehrfachstreuung im Rauch. Aus: nur Umgebungs- und Laserlicht.', 'Sun with Henyey-Greenstein phase and octave multiple scattering in the smoke. Off: ambient and laser light only.'), regler: regler('sonne') },
      ...nur(['wand'], { an: 'film', name: t('Filmkurve', 'Tone curve'), ver: '', info: t('Abbildung von HDR auf den Bildschirm. v1 05.10.: ACES-Näherung (Narkowicz 2015), so sah die Urfassung aus. v2 01.12.: erweiterte Reinhard-Kurve (Weißpunkt 4).', 'HDR to screen. v1 05 Oct: ACES fit (Narkowicz 2015), the look of the original. v2 01 Dec: extended Reinhard (white point 4).'),
        wahl: [{ k: 'filmV', name: t('Version', 'Version'), optionen: [[1, t('v1 · 05.10. · ACES (Narkowicz)', 'v1 · 05 Oct · ACES (Narkowicz)')], [2, t('v2 · 01.12. · Reinhard Weißpunkt 4', 'v2 · 01 Dec · Reinhard white point 4')]], wert: 1 }],
        regler: regler('belichtung') }),
      ...nur(['wand'], { an: 'himmel', name: t('Himmel', 'Sky'), ver: t('v1 · 05.10.', 'v1 · 05 Oct'), info: t('Himmelsverlauf nach Höhe plus Sonnenscheibe (bild.wgsl). Aus: schwarzer Hintergrund.', 'Sky gradient by height plus sun disc (bild.wgsl). Off: black background.') }),
      ...nur(['wand'], { an: 'boden', name: t('Boden', 'Ground'), ver: t('v1 · 05.10.', 'v1 · 05 Oct'), info: t('Sandboden vor der Wand mit Rauchschatten und Laserlicht (bild.wgsl). Aus: kein Boden.', 'Sand ground in front of the wall with smoke shadow and laser light (bild.wgsl). Off: no ground.') }),
      ...nur(['mond'], { an: 'planet', name: t('Gasplanet', 'Gas giant'), ver: t('v1 · 15.11.', 'v1 · 15 Nov'), info: t('Gasplanet mit zonalen Bändern hinter dem Mond (objekte/gasplanet.wgsl). Aus: kein Planet.', 'Gas giant with zonal bands behind the moon (objekte/gasplanet.wgsl). Off: no planet.') })] },
  ];
}
// Standard der Haken: alles der Urfassung an; Würfel, großer Rauchraum und Leuchten (v3 = cinematisch) ebenfalls an
// Haken-Schlüssel dürfen nicht wie Regler heißen (schwenk, sonne sind Regler)
const HAKEN_START = { strahl: 1, bahn: 1, wuerfel: 1, abtrag: 1, rauch: 1, rauchraum: 1, rschatten: 1, leuchten: 1, glut: 1, sonnenlicht: 1, film: 1, filmV: 1, himmel: 1, boden: 1, planet: 1 };

// ── Gemerktes: Haken für alle Szenen, Reglerwerte je Szene ───────────────────────────────────────────────────────────────────
const SPEICHER = 'webgpu-laser-v3';
const M = (() => { try { return JSON.parse(localStorage.getItem(SPEICHER)) ?? {}; } catch { return {}; } })();
M.an ??= {}; M.werte ??= {};
const AN = { ...HAKEN_START, ...M.an };
for (const k of Object.keys(HAKEN_START)) if (url.has(k)) AN[k] = +url.get(k);
const speichern = () => { try { localStorage.setItem(SPEICHER, JSON.stringify(M)); } catch { /* privat */ } };

const R = {};
let gewuenscht = ['wand', 'mond'].includes(url.get('szene')) ? url.get('szene') : 'wand';
let szene = null, dauerfeuer = url.get('feuer') !== '0', zielt = false, mausPos = [0.5, 0.5], panel = null;

function meldung(text) { const m = $('meldung'); m.textContent = text; m.hidden = !text; }

// Leiste beschriften
for (const e of document.querySelectorAll('[data-t]')) e.textContent = SEITE[e.dataset.t];
$('hinweis').textContent = SEITE.hilfe;
$('szene').innerHTML = SZENEN_NAMEN.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
$('szene').value = gewuenscht;
$('version').innerHTML = VERSIONEN.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
$('version').onchange = (e) => { if (e.target.value) location.href = new URL('../../' + e.target.value, import.meta.url).href ; };
$('sprache').textContent = SEITE.sprache;
$('sprache').onclick = () => { const s = de ? 'en' : 'de'; localStorage.setItem('webgpu-laser-sprache', s); url.set('lang', s); location.search = url.toString(); };

/** Status der Szenen (deutsch geschrieben) für die englische Seite übersetzen */
const STATUS_EN = [[/Würfel: (\d+) Stücke?/, 'Cube: $1 piece(s)'], [/ohne Starrkörper \(Rapier nicht geladen\)/, 'no rigid bodies (Rapier not loaded)'],
  [/Mond GETEILT/, 'Moon SPLIT'], [/Schnitt (\d+) %/, 'Cut $1 %'], [/ · durch/, ' · through'], [/ · brennt/, ' · burning'], [/Festzellen in Schnittebene/, 'solid cells in cut plane']];
const statusText = (s) => (de ? s : STATUS_EN.reduce((a, [re, e]) => a.replace(re, e), s));

try { await start(); } catch (e) { meldung((navigator.gpu ? 'Fehler: ' : SEITE.ohneGpu + '\n') + e.message); console.error(e); }

async function start() {
  const canvas = $('bild');
  const gpu = await gpuStarten(canvas);
  await startFreigabe(gpu, $('warnung'));
  const d = gpu.device;
  const planck = await schwarzkoerperTabelle(gpu);
  const uKam = uniform(gpu, 80, 'kamera');
  const kam = kameraStarten(canvas, {});
  let qName = url.get('q') && QUALI[url.get('q')] ? url.get('q') : (gpu.diskret ? 'pc' : 'handy');
  let alt = performance.now(), fps = 60, msBild = 16.7, letztesZiel = null, hudZeit = 0;   // vor dem Start der Schleife
  const schleife = bildSchleife(gpu, bild, { maxFps: url.has('fps') ? +url.get('fps') : QUALI[qName].fps });
  if (url.has('pruefen')) Object.assign(window, { __gpu: gpu, __schleife: schleife, __R: R, __AN: AN });

  // ── Menü ──
  const modul = { def: { name: SEITE.menue }, inst: { gruppen: [], set: setzen } };
  function setzen(k, v) {
    if (k in HAKEN_START) {
      AN[k] = v; M.an[k] = v; speichern();
      if (k === 'wuerfel' && szene?.name === 'wand') szene.wuerfel(!!v);
      if (k === 'rauchraum' && szene?.name === 'wand') laden();
    } else { R[k] = v; (M.werte[szene?.name ?? gewuenscht] ??= {})[k] = v; speichern(); }
  }
  function panelNeu(name) {
    modul.inst.gruppen = gruppen(name);
    const gemerkt = { ...AN, ...(M.werte[name] ?? {}) };
    panel = panelBauen(modul, { gemerkt, merken: () => {} });
    $('auswahl').replaceChildren(panel.wurzel);
  }

  // ── Szene laden: Warteschlange (der Todesstern-Fehler) ──
  let laeuft = null, nochmal = false, altRes = null, geladen = null;
  async function einmal() {
    const name = gewuenscht, Q = QUALI[qName];
    const alt = szene; szene = null;
    await alt?.beenden?.();
    await d.queue.onSubmittedWorkDone();     // erst die GPU-Arbeit der alten Szene abwarten, dann ihre Puffer freigeben
    if (altRes) for (const r of altRes) { try { r.destroy(); } catch { /* schon weg */ } gpu.verfolgt.delete(r); }
    const vorher = new Set(gpu.verfolgt);
    const mod = await SZENEN[name]();
    const neu = await mod.erstellen(gpu, Q, planck, uKam, { rauchraum: name === 'wand' && !!AN.rauchraum });
    altRes = new Set([...gpu.verfolgt].filter((r) => !vorher.has(r)));
    for (const k of Object.keys(R)) delete R[k];
    VORGABE = { ...START, ...(mod.vorgaben ?? {}) };
    Object.assign(R, VORGABE, M.werte[name] ?? {});
    for (const [k, v] of url) if (k in START) R[k] = +v;
    if (geladen !== name) {
      const k = { ...(mod.kameraV3 ?? mod.kamera) };
      const kp = url.get('kam')?.split(',').map(Number);
      if (kp && !geladen) Object.assign(k, { yaw: kp[0], pitch: kp[1], abstand: kp[2] });
      kam.minPitch = name === 'wand' ? 0.02 : -1.45;   // Wand: Kamera nicht unter den Boden
      Object.assign(kam, k); kam.ziel = [...k.ziel]; kam.zielSoll = [...k.ziel]; kam.abstandSoll = k.abstand;
      panelNeu(name);
    }
    if (name === 'wand') await neu.wuerfel(!!AN.wuerfel);
    neu.name = name;
    if (name === gewuenscht) { szene = neu; geladen = name; if (url.has('pruefen')) window.__szene = szene; }
    else { await neu.beenden?.(); }   // während des Ladens wurde schon wieder umgeschaltet
  }
  function laden() {
    if (laeuft) { nochmal = true; return laeuft; }
    laeuft = (async () => {
      do { nochmal = false; try { await einmal(); meldung(''); } catch (e) { meldung('Fehler: ' + e.message); console.error(e); } } while (nochmal);
      laeuft = null;
    })();
    return laeuft;
  }

  // ── Leiste ──
  $('szene').onchange = (e) => { gewuenscht = e.target.value; laden(); };
  $('quali').innerHTML = Object.entries(QUALI).map(([k, q]) => `<option value="${k}">${q.name}</option>`).join('');
  $('quali').value = qName;
  $('quali').onchange = (e) => { qName = e.target.value; schleife.maxFps = QUALI[qName].fps; $('fps').value = String(QUALI[qName].fps); laden(); };
  $('fps').value = String(schleife.maxFps);
  $('fps').onchange = (e) => { schleife.maxFps = +e.target.value; };
  const feuerZeigen = () => $('feuer').classList.toggle('an', dauerfeuer);
  $('feuer').onclick = () => { dauerfeuer = !dauerfeuer; feuerZeigen(); };
  feuerZeigen();
  const neuMachen = () => (szene?.neuLaden ? laden() : szene?.neu());
  $('neu').onclick = neuMachen;
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, select, textarea')) return;
    if (e.code === 'Space') { e.preventDefault(); dauerfeuer = !dauerfeuer; feuerZeigen(); }
    if (e.code === 'KeyN') neuMachen();
  });

  // ── Steuerung: Strahl aus der Maus; linke Taste auf einem Ziel = zielen, sonst Kamera ──
  const strahlAus = (px, py) => {
    const r = canvas.getBoundingClientRect(), c = kam.daten(), a = r.width / r.height, tf = Math.tan(c.fov / 2);
    const x = ((px - r.left) / r.width) * 2 - 1, y = 1 - ((py - r.top) / r.height) * 2;
    return [c.pos, v3.norm(v3.add(c.vor, v3.add(v3.mul(c.rechts, x * a * tf), v3.mul(c.oben, y * tf))))];
  };
  const trifft = (e) => { if (!szene) return false; const [ro, rd] = strahlAus(e.clientX, e.clientY); return szene.trifft ? szene.trifft(ro, rd) : szene.zielen(ro, rd) != null; };
  if (url.has('pruefen')) Object.assign(window, { __kam: kam, __strahlAus: strahlAus, __trifft: trifft });
  kam.greiftNicht = (e) => {
    if (!trifft(e)) return false;
    zielt = true; canvas.setPointerCapture(e.pointerId); canvas.classList.add('zielt');
    mausPos = [e.clientX, e.clientY];
    return true;
  };
  canvas.addEventListener('pointermove', (e) => {
    mausPos = [e.clientX, e.clientY];
    if (!zielt && e.buttons === 0 && e.pointerType === 'mouse') canvas.classList.toggle('zielt', trifft(e));
  });
  const loslassen = () => { zielt = false; };
  canvas.addEventListener('pointerup', loslassen);
  canvas.addEventListener('pointercancel', loslassen);

  await laden();

  // ── Bildschleife ──
  function bild(jetzt) {
    const echt = Math.min((jetzt - alt) / 1000, 0.25); alt = jetzt;
    msBild += (echt * 1000 - msBild) * 0.08; fps = 1000 / Math.max(msBild, 0.1);
    if (!szene) return;
    const dt = Math.min(Math.max(echt, 1 / 240), 1 / 30);   // Simulation in Echtzeit, auch bei 30 fps
    const Q = QUALI[qName];
    const [w, h] = gpu.groesse(Q.skala);
    kam.schritt(dt);
    const c = kam.daten();
    let ziel = null;
    if (zielt) { const [ro, rd] = strahlAus(mausPos[0], mausPos[1]); ziel = szene.zielen(ro, rd) ?? letztesZiel; letztesZiel = ziel; }
    else letztesZiel = null;
    const feuer = !!AN.strahl && (zielt || dauerfeuer);
    d.queue.writeBuffer(uKam, 0, new Float32Array([...c.pos, Math.tan(c.fov / 2), ...c.vor, 0, ...c.rechts, 0, ...c.oben, 0, w, h, jetzt / 1000, R.belichtung]));
    const enc = d.createCommandEncoder();
    szene.schritt(enc, dt, wirksam(), feuer, ziel);
    szene.zeichnen(enc, gpu.ctx.getCurrentTexture().createView(), w, h);
    d.queue.submit([enc.finish()]);
    szene.nachAbgabe?.();
    if (jetzt - hudZeit > 250) {
      hudZeit = jetzt;
      $('hud').textContent = `${fps.toFixed(0)} fps · ${msBild.toFixed(1)} ms/${t('Bild', 'frame')} · GPU ${schleife.ms.toFixed(1)} ms · ${w}×${h} · ${Q.name} · ${gpu.name}`
        + (szene.status?.() ? ' · ' + statusText(szene.status()) : '') + (gpu.fehler.length ? ' · ' + gpu.fehler.at(-1) : '');
    }
  }
}

/** Wirksame Werte: Haken aus = Funktion aus (Regler bleiben stehen), dazu Schalter-Bits für die Shader (wie v2) */
function wirksam() {
  const E = { ...R };
  if (!AN.bahn) E.schwenk = 0;
  if (!AN.abtrag) E.Lv = Infinity;                       // Abtrag ∝ 1/L → 0
  if (!AN.rauch) { E.dampf = 0; E.staub = 0; E.jet = 0; }
  if (!AN.glut) E.gluehen = 0;
  if (!AN.sonnenlicht) E.sonne = 0;
  E.__schalter = (AN.himmel ? 0 : 1) | (AN.boden ? 0 : 2) | (AN.rauch ? 0 : 4) | (AN.rschatten ? 0 : 8) | (AN.film && +AN.filmV === 2 ? 16 : 0) | (AN.planet ? 0 : 32);
  E.__leuchten = AN.leuchten ? R.leuchtStaerke : 0;
  return E;
}
