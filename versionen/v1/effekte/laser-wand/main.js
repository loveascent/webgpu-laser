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

function reglerBauen() {
  const box = $('regler');
  for (const [gruppe, liste] of Object.entries(REGLER)) {
    const h = document.createElement('h3'); h.textContent = gruppe; box.appendChild(h);
    for (const [k, name, min, max, start, formel, log] of liste) {
      const zuW = (s) => log ? min * Math.pow(max / min, s / 1000) : min + (max - min) * s / 1000;
      const zuS = (v) => log ? 1000 * Math.log(v / min) / Math.log(max / min) : 1000 * (v - min) / (max - min);
      const z = document.createElement('label');
      const kopf = document.createElement('div'); kopf.className = 'kopf';
      const w = document.createElement('span');
      const rs = document.createElement('button'); rs.textContent = '↺'; rs.title = 'Auf Startwert zurück';
      const ein = document.createElement('input'); ein.type = 'range'; ein.min = 0; ein.max = 1000;
      const zeigen = () => { w.textContent = `${name}: ${+R[k].toPrecision(3)}`; rs.classList.toggle('geaendert', R[k] !== start); };
      const setzen = (v) => { R[k] = v; ein.value = zuS(v); zeigen(); };
      ein.oninput = () => { R[k] = zuW(+ein.value); zeigen(); };
      rs.onclick = (e) => { e.preventDefault(); setzen(start); };
      ruecksetzer.push(() => setzen(start));
      vorgabeSetzen[k] = setzen;
      setzen(url.has(k) ? +url.get(k) : start);
      const f = document.createElement('small'); f.textContent = formel;
      kopf.append(w, rs); z.append(kopf, ein, f); box.appendChild(z);
    }
  }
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
  let szene = null, szeneName = url.get('szene') || 'wand', qName = url.get('q') || (gpu.diskret ? 'pc' : 'handy');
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
  const knopfAn = () => { $('feuer').classList.toggle('an', feuer); $('maus').classList.toggle('an', maus); };
  $('feuer').onclick = () => { feuer = !feuer; knopfAn(); };
  $('maus').onclick = () => { maus = !maus; knopfAn(); };
  $('neu').onclick = () => (szene?.neuLaden ? laden() : szene?.neu());
  $('alle').onclick = () => ruecksetzer.forEach((f) => f());
  $('szene').value = szeneName;
  $('szene').onchange = (e) => { szeneName = e.target.value; laden(); };
  $('quali').innerHTML = Object.entries(QUALI).map(([k, q]) => `<option value="${k}">${q.name}</option>`).join('');
  $('quali').value = qName;
  $('quali').onchange = (e) => { qName = e.target.value; schleife.maxFps = QUALI[qName].fps; $('fps').value = String(QUALI[qName].fps); laden(); };
  $('fps').value = String(QUALI[qName].fps);
  $('fps').onchange = (e) => { schleife.maxFps = +e.target.value; };
  canvas.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); mausPos = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; });
  knopfAn();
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
    let ziel = null;
    if (maus) {
      const a = w / h, t = Math.tan(c.fov / 2);
      const rd = v3.norm(v3.add(c.vor, v3.add(v3.mul(c.rechts, (mausPos[0] * 2 - 1) * a * t), v3.mul(c.oben, (1 - mausPos[1] * 2) * t))));
      ziel = szene.zielen(c.pos, rd);
    }
    d.queue.writeBuffer(uKam, 0, new Float32Array([...c.pos, Math.tan(c.fov / 2), ...c.vor, 0, ...c.rechts, 0, ...c.oben, 0, w, h, jetzt / 1000, R.belichtung]));
    const enc = d.createCommandEncoder();
    szene.schritt(enc, dt, R, feuer, ziel);
    szene.zeichnen(enc, gpu.ctx.getCurrentTexture().createView(), w, h);
    d.queue.submit([enc.finish()]);
    szene.nachAbgabe?.();
    const zR = rayleigh(R), theta = R.M2 * R.lambda * 1e-9 / (Math.PI * R.w0);
    info.textContent = `${gpu.name} · ${Q.name} ${w}×${h} · ${fps.toFixed(0)} fps (GPU ${schleife.ms.toFixed(1)} ms)\n`
      + `z_R = ${zR.toPrecision(3)} m · θ = ${(theta * 1e3).toPrecision(3)} mrad · I₀ = ${(2 * R.P / (Math.PI * R.w0 ** 2)).toExponential(2)} W/m²`
      + (szene.status ? ' · ' + szene.status() : '') + (gpu.fehler.length ? '\n' + gpu.fehler.join('\n') : '');
  }
}
