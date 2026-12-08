// Szene „Wand“: Laser von links auf eine Betonwand mit Boden, Rauch/Feuer davor (Nachbau des Videos).
// Kopie aus Fluid-Gas-Planet/effekte/laser-wand mit zweiter Betriebsart wie lib/laser/szene_mond.js:
// eingebettet (opt.kopflos): ohne Himmel und Boden, Wand als endlicher Block, Ausgabe in eine eigene Textur: rgba16float, linear (HDR),
// vormultipliziert mit Deckung (Filmkurve und Gamma macht die Karte). Alle Längen „lokal“: Wand x ∈ [−1,1], y ∈ [BODEN,1], Front z = 0.
import { modul, rechnen, uniform, textur3d, binden, verteilen } from '../kern/gpu.js';
import { v3 } from '../kern/mathe.js';
import { GasVolumen } from '../physik/gas/gas.js';
import { materialWerte, laserDaten, bildDaten, kopplungDaten } from '../laser/werte.js';

const hier = (d) => new URL(d, import.meta.url).href;
export const BODEN = -0.85;
export const DICKE = 0.25;                       // maximale Abtragtiefe = Dicke des Wandblocks
export const QUELLE = [-3.3, 0.25, 1.5];         // Austritt des Strahls

export const name = 'Wand';
export const kamera = { ziel: [0.05, -0.35, 0.05], abstand: 2.7, yaw: 0.42, pitch: 0.1 };

export async function erstellen(gpu, Q, planck, uKam, opt = {}) {
  const d = gpu.device, NW = Q.wand, kopflos = !!opt.kopflos;
  if (kopflos && !uKam) uKam = uniform(gpu, 80, 'kamera');
  let sonne = opt.sonne, ausgabe = null, groesse = [0, 0];
  const wtex = (f) => d.createTexture({ size: [NW, NW], format: f, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
  const Z = [wtex('rgba32float'), wtex('rgba32float')], anzeige = wtex('rgba16float');
  const uW = uniform(gpu, 64, 'wand'), uL = uniform(gpu, 80, 'laser'), uC = uniform(gpu, 32, 'kopplung'), uB = uniform(gpu, 80, 'bild');

  // Gas vor der Wand: x ∈ [−1,1], y ∈ [−1,1], z ∈ [−0.25, −0.25 + Tiefe] (Tiefe = 2 · n_z/n_x)
  const gas = await GasVolumen.erstellen(gpu, { n: Q.gas, groesse: 2, mitte: [0, 0, -0.25 + Q.gas[2] / Q.gas[0]], name: 'rauch',
    g: 9.8, oben: [0, 1, 0], T0: 290, alpha: 0.05, newton: 0.06, strahlung: 0.02, wand: 4, vZyklen: Q.zyklen,
    zerfallKondensat: 0.2, zerfallStaub: 0.25, Tref: 2600, LRv: 40000, qref: 1, tau: 0.05, latent: 300, Tmax: 5000 });
  const licht = textur3d(gpu, gas.n.map((x) => Math.max(2, x >> 1)), 'rgba16float', 'licht');

  const [mW, mK, mS, mB] = await Promise.all([modul(gpu, hier('wand.wgsl')), modul(gpu, hier('kopplung.wgsl')), modul(gpu, hier('schatten.wgsl')), modul(gpu, hier('bild.wgsl'))]);
  const plW = rechnen(gpu, mW, 'schritt'), plLeer = rechnen(gpu, mW, 'leeren');
  const plK = rechnen(gpu, mK, 'koppeln'), plS = rechnen(gpu, mS, 'schatten');
  const plB = d.createRenderPipeline({ layout: 'auto', vertex: { module: mB, entryPoint: 'vollbild' },
    fragment: { module: mB, entryPoint: 'bild', targets: [{ format: kopflos ? 'rgba16float' : gpu.format }] } });
  const lin = gpu.lineareSampler;
  const bgW = [0, 1].map((i) => binden(gpu, plW, 0, [uW, uL, Z[i], Z[1 - i], anzeige]));
  const bgLeer = binden(gpu, plLeer, 0, { 0: uW, 3: Z[0], 4: anzeige });
  const bgK = binden(gpu, plK, 0, [gas.uVol, uL, uW, anzeige, lin, uC, gas.skal, gas.rand, gas.quelleS, gas.quelleV]);
  const bgS = binden(gpu, plS, 0, [gas.uVol, uB, gas.skal, lin, licht]);
  const bgB = binden(gpu, plB, 0, [uKam, uL, uW, anzeige, lin, gas.uVol, uB, gas.skal, licht, planck]);

  const quelle = QUELLE;
  let leeren = true, wi = 0, schwenkZeit = 0, zeit = 0, ziel = [0, -0.4, 0];

  return {
    gas,
    get ziel() { return ziel; },
    /** eingebettet: Sonnenrichtung (lokal) */
    setzeSonne(r) { sonne = r; },
    /** eingebettet: Kamera (lokal) */
    setzeKamera({ pos, vor, rechts, oben, tanHalbFov, breite, hoehe, zeit: t }) {
      d.queue.writeBuffer(uKam, 0, new Float32Array([...pos, tanHalbFov, ...vor, 0, ...rechts, 0, ...oben, 0, breite, hoehe, t, 1]));
    },
    neu() { leeren = true; gas.zuruecksetzen(); },
    // Mausstrahl → Punkt auf der Wand
    zielen(ro, rd) {
      if (rd[2] >= 0) return null;
      const p = v3.add(ro, v3.mul(rd, -ro[2] / rd[2]));
      return [Math.max(-0.9, Math.min(0.9, p[0])), Math.max(BODEN + 0.03, Math.min(0.9, p[1])), 0];
    },
    /** nur die Uniforms schreiben (auch bei Pause, damit das Bild gültig bleibt) */
    werte(R, dt, an, mausZiel) {
      ziel = mausZiel ?? [0.55 * Math.sin(0.6 * schwenkZeit), -0.4 + 0.3 * Math.sin(1.02 * schwenkZeit), 0];
      const dir = v3.norm(v3.sub(ziel, quelle)), abstand = v3.len(v3.sub(ziel, quelle));
      const M = materialWerte(R);
      d.queue.writeBuffer(uL, 0, laserDaten(R, quelle, dir, abstand, an, zeit));
      d.queue.writeBuffer(uW, 0, new Float32Array([-1, -1, 2, NW, R.Tv, M.abtrag, R.alpha, M.strahlung, R.A, 290, M.heizung, dt, 1500, DICKE, BODEN, 0]));
      d.queue.writeBuffer(uC, 0, kopplungDaten(R));
      const bd = bildDaten(R, Q, sonne);
      bd[18] = kopflos ? 1 : 0;                  // Bild.div.z: eingebettet
      d.queue.writeBuffer(uB, 0, bd);
      gas.setzen({ wirbel: R.wirbel, strahlung: R.kuehl, newton: R.mischen });
      gas.uniformsSchreiben(dt);
    },
    schritt(enc, dt, R, an, mausZiel) {
      zeit += dt; schwenkZeit += dt * R.schwenk;
      this.werte(R, dt, an, mausZiel);
      let pass = enc.beginComputePass();
      if (leeren) { verteilen(pass, plLeer, [bgLeer], [NW, NW, 1], [8, 8, 1]); leeren = false; wi = 0; }
      verteilen(pass, plW, [bgW[wi]], [NW, NW, 1], [8, 8, 1]);
      wi = 1 - wi;
      verteilen(pass, plK, [bgK], gas.n, [4, 4, 4]);
      pass.end();
      gas.schritt(enc, dt);
      pass = enc.beginComputePass();
      verteilen(pass, plS, [bgS], gas.n.map((x) => Math.max(2, x >> 1)), [4, 4, 4]);
      pass.end();
    },
    /** Seite: zeichnet auf `ansicht`. Eingebettet: zeichnet in die eigene Textur (Größe w×h) und gibt sie zurück. */
    zeichnen(enc, ansicht, w, h) {
      if (kopflos) {
        if (w !== groesse[0] || h !== groesse[1]) {
          groesse = [w, h]; ausgabe?.destroy();
          ausgabe = d.createTexture({ size: [w, h], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
        }
        ansicht = ausgabe.createView();
      }
      const r = enc.beginRenderPass({ colorAttachments: [{ view: ansicht, loadOp: 'clear', storeOp: 'store' }] });
      r.setPipeline(plB); r.setBindGroup(0, bgB); r.draw(3); r.end();
      return ausgabe;
    },
    beenden: async () => {},   // Freigeben aller Texturen/Puffer übernimmt der Aufrufer (gpu.verfolgt)
  };
}
