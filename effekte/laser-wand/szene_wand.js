// Szene „Wand“: Laser von links auf eine Betonwand mit Boden, Rauch/Feuer davor (Nachbau des Videos).
// v3 · 08.12.2026 (Laser-Repo), Änderungen gegenüber der Urfassung (versionen/v1-2026-10-06, 06.10.) – jede per Haken abschaltbar:
//  • Rauchraum: das Gasgitter ist größer (Q.rauchraum statt 2 m Kante, Zellgröße etwa gleich), steht auf dem Boden und reicht
//    höher – der Rauch stößt nicht mehr nach 1 m an den Deckel. Löser, Werte und Bild des Rauchs sind die der Urfassung.
//  • Würfel: schneidbarer Betonwürfel vor der Wand (wuerfel.js, aus der VFX-Karte), Stücke fallen (Rapier), Rauch der Schnittfuge
//    und Staub beim Zerfall gehen in dasselbe Gasgitter (kopplung_wuerfel.wgsl).
//  • Bild: bild.wgsl gibt HDR aus, danach Leuchten (Bloom) und dieselbe Filmkurve wie vorher (bild/leuchten.js).
import { modul, rechnen, uniform, textur3d, binden, verteilen } from '../kern/gpu.js';
import { v3 } from '../kern/mathe.js';
import { GasVolumen } from '../physik/gas/gas.js';
import { materialWerte, laserDaten, bildDaten, kopplungDaten } from './werte.js';
import { buehneErstellen, glutSetzen } from './wuerfel.js';
import { leuchtenErstellen } from '../bild/leuchten.js';

const hier = (d) => new URL(d, import.meta.url).href;
const BODEN = -0.85;
const QUELLE = [-3.3, 0.25, 1.5];                 // Austritt des Strahls (Urfassung)
export const WUERFEL = { ort: [-0.35, BODEN, 0.8], halb: 0.42 };   // Würfel: Mitte über dem Boden, halbe Kante [m]

export const name = 'Wand';
export const kamera = { ziel: [0.05, -0.35, 0.05], abstand: 2.7, yaw: 0.42, pitch: 0.1 };
// v3: Kamera etwas weiter weg, damit Würfel und hoher Rauchraum ins Bild passen
export const kameraV3 = { ziel: [-0.15, -0.15, 0.35], abstand: 3.6, yaw: 0.5, pitch: 0.16 };

export async function erstellen(gpu, Q, planck, uKam, opt = {}) {
  const d = gpu.device, NW = Q.wand;
  const wtex = (f) => d.createTexture({ size: [NW, NW], format: f, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
  const Z = [wtex('rgba32float'), wtex('rgba32float')], anzeige = wtex('rgba16float');
  const uW = uniform(gpu, 64, 'wand'), uL = uniform(gpu, 80, 'laser'), uC = uniform(gpu, 32, 'kopplung'), uB = uniform(gpu, 80, 'bild');

  // Gas vor der Wand. Urfassung: x ∈ [−1,1], y ∈ [−1,1], z ∈ [−0.25, −0.25 + Tiefe] (Tiefe = 2 · n_z/n_x).
  // v3 Rauchraum (opt.rauchraum): Kante G statt 2 m, Gitter Q.gasRaum (gleiche Zellgröße ≈ 2 cm), Unterkante knapp unter dem Boden.
  const gross = !!opt.rauchraum;
  const n = gross ? Q.gasRaum : Q.gas, G = gross ? Q.rauchraum : 2;
  const tiefe = G * n[2] / n[0];
  const mitte = gross ? [-0.1, BODEN - 0.1 + G / 2, -0.25 + tiefe / 2] : [0, 0, -0.25 + Q.gas[2] / Q.gas[0]];
  const gas = await GasVolumen.erstellen(gpu, { n, groesse: G, mitte, name: 'rauch',
    g: 9.8, oben: [0, 1, 0], T0: 290, alpha: 0.05, newton: 0.06, strahlung: 0.02, wand: 4, vZyklen: Q.zyklen,
    zerfallKondensat: 0.2, zerfallStaub: 0.25, Tref: 2600, LRv: 40000, qref: 1, tau: 0.05, latent: 300, Tmax: 5000 });
  const licht = textur3d(gpu, gas.n.map((x) => Math.max(2, x >> 1)), 'rgba16float', 'licht');

  const [mW, mK, mKW, mS, mB] = await Promise.all(['wand.wgsl', 'kopplung.wgsl', 'kopplung_wuerfel.wgsl', 'schatten.wgsl', 'bild.wgsl'].map((f) => modul(gpu, hier(f))));
  const plW = rechnen(gpu, mW, 'schritt'), plLeer = rechnen(gpu, mW, 'leeren');
  const plK = rechnen(gpu, mK, 'koppeln'), plKW = rechnen(gpu, mKW, 'koppeln'), plS = rechnen(gpu, mS, 'schatten');
  const plB = d.createRenderPipeline({ layout: 'auto', vertex: { module: mB, entryPoint: 'vollbild' },
    fragment: { module: mB, entryPoint: 'bild', targets: [{ format: 'rgba16float' }] } });
  const lin = gpu.lineareSampler;
  const bgW = [0, 1].map((i) => binden(gpu, plW, 0, [uW, uL, Z[i], Z[1 - i], anzeige]));
  const bgLeer = binden(gpu, plLeer, 0, { 0: uW, 3: Z[0], 4: anzeige });
  const bgK = binden(gpu, plK, 0, [gas.uVol, uL, uW, anzeige, lin, uC, gas.skal, gas.rand, gas.quelleS, gas.quelleV]);
  const bgS = binden(gpu, plS, 0, [gas.uVol, uB, gas.skal, lin, licht]);

  // Würfel-Bühne (Netz, Schattenkarte, Starrkörper)
  const buehne = await buehneErstellen(gpu, { uKam, boden: BODEN, wand: 0, gitter: Q.koerper });
  glutSetzen(buehne, planck);
  const uE = uniform(gpu, 16 + 8 * 16 + 2 * 16, 'kopplung.extra');
  const bgKW = new WeakMap();   // je Körper (FesterKoerper) eine Bindung der Würfel-Kopplung
  const bindKW = (k) => {
    let b = bgKW.get(k);
    if (!b) { b = binden(gpu, plKW, 0, [gas.uVol, uL, uW, anzeige, lin, uC, gas.skal, gas.rand, gas.quelleS, gas.quelleV, k.uK, k.anzeige, uE]); bgKW.set(k, b); }
    return b;
  };
  const leuchten = leuchtenErstellen(gpu);
  let netzZiele = null, bgB = null, B_ = 0, H_ = 0;
  const zieleBauen = (w, h) => {
    if (w === B_ && h === H_ && bgB) return;
    netzZiele?.forEach((t) => t.destroy());
    const T = (f) => d.createTexture({ size: [w, h], format: f, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    netzZiele = [T('rgba16float'), T('r32float'), T('depth32float')];
    leuchten.groesse(w, h);
    bgB = binden(gpu, plB, 0, [uKam, uL, uW, anzeige, lin, gas.uVol, uB, gas.skal, licht, planck,
      netzZiele[0], netzZiele[1], buehne.kette.schattenAnsicht, buehne.kette.vergleichSampler, buehne.kette.schattenPuffer]);
    B_ = w; H_ = h; netzLeer = true;
  };
  let netzLeer = true;

  let leeren = true, wi = 0, schwenkZeit = 0, zeit = 0, ziel = [0, -0.4, 0], vorher = null, getroffen = null, wuerfelAn = false, bild = 0;
  let schalter = 0, staerke = 0, film = 0, statusText = '';

  /** Erster Treffer entlang ro + t·rd: Würfel/Stück, Wand (z = 0) oder Boden. { t, k } */
  const erster = (ro, rd, mitKoerpern) => {
    let t = 60, k = null;
    if (rd[2] < 0 && ro[2] > 0) { const tw = -ro[2] / rd[2], p = v3.add(ro, v3.mul(rd, tw)); if (Math.abs(p[0]) < 6 && p[1] > BODEN) t = tw; }
    if (rd[1] < 0) { const tb = (BODEN - ro[1]) / rd[1]; if (tb > 0 && tb < t) t = tb; }
    if (mitKoerpern) for (const b of buehne.koerper) { const ti = b.koerper?.treffer(ro, rd, t); if (ti !== null && ti !== undefined && ti < t) { t = ti; k = b; } }
    return { t, k };
  };

  return {
    gas, buehne,
    async neu() {
      leeren = true; gas.zuruecksetzen(); vorher = null;
      if (wuerfelAn) await buehne.neu(WUERFEL.ort.map((x, i) => (i === 1 ? BODEN + WUERFEL.halb : x)), WUERFEL.halb);
    },
    async wuerfel(an) {
      wuerfelAn = an; vorher = null;
      if (an && !buehne.koerper.length) await buehne.neu(WUERFEL.ort.map((x, i) => (i === 1 ? BODEN + WUERFEL.halb : x)), WUERFEL.halb);
      if (!an) for (const k of [...buehne.koerper]) await buehne.weg(k);
    },
    get wuerfelAn() { return wuerfelAn; },
    /** Mausstrahl → Zielpunkt (Würfel, Wand oder Boden). Urfassung: nur die Wand, auf ±0.9 m begrenzt. */
    zielen(ro, rd) {
      if (wuerfelAn) { const h = erster(ro, rd, true); if (h.k || h.t < 59) return v3.add(ro, v3.mul(rd, h.t)); return null; }
      if (rd[2] >= 0) return null;
      const p = v3.add(ro, v3.mul(rd, -ro[2] / rd[2]));
      return [Math.max(-0.9, Math.min(0.9, p[0])), Math.max(BODEN + 0.03, Math.min(0.9, p[1])), 0];
    },
    /** Trifft der Mausstrahl etwas, das man schneiden kann? (Wand oder Würfel) */
    trifft(ro, rd) {
      const h = erster(ro, rd, wuerfelAn);
      if (h.k) return true;
      const p = v3.add(ro, v3.mul(rd, h.t));
      return h.t < 59 && Math.abs(p[2]) < 0.05 && Math.abs(p[0]) < 1 && p[1] < 1;
    },
    schritt(enc, dt, R, an, mausZiel) {
      zeit += dt; schwenkZeit += dt * R.schwenk; bild++;
      schalter = R.__schalter ?? 0; staerke = R.__leuchten ?? 0; film = (schalter & 16) ? 1 : 0;
      // Selbst schwenken: ohne Würfel über die Wand (Urfassung), mit Würfel über den größten Körper
      let auto = [0.55 * Math.sin(0.6 * schwenkZeit), -0.4 + 0.3 * Math.sin(1.02 * schwenkZeit), 0];
      if (wuerfelAn && buehne.koerper.length) {
        const g = [...buehne.koerper].sort((a, b) => b.liter - a.liter)[0];
        const r = Math.max(0.1, Math.min(g.halb[1], 0.6));
        auto = v3.add(g.pos, [0.9 * r * Math.sin(0.6 * schwenkZeit), 0.95 * r * Math.sin(1.02 * schwenkZeit + 0.7), 0]);
      }
      ziel = mausZiel ?? auto;
      const dir = v3.norm(v3.sub(ziel, QUELLE));
      // Ende des Strahls: Wand oder Boden (der Schnitt durch den Würfel ist sofort offen, der Strahl geht durch die Fuge)
      const ende = erster(QUELLE, dir, false), abstand = ende.t;
      const M = materialWerte(R);
      d.queue.writeBuffer(uL, 0, laserDaten(R, QUELLE, dir, abstand, an, zeit));
      d.queue.writeBuffer(uW, 0, new Float32Array([-1, -1, 2, NW, R.Tv, M.abtrag, R.alpha, M.strahlung, R.A, 290, M.heizung, dt, 1500, 0.25, BODEN, 0]));
      d.queue.writeBuffer(uC, 0, kopplungDaten(R));
      const bd = bildDaten(R, Q); bd[18] = schalter | (wuerfelAn ? 128 : 0) | 64;
      d.queue.writeBuffer(uB, 0, bd);
      gas.setzen({ wirbel: R.wirbel, strahlung: R.kuehl, newton: R.mischen });

      // Würfel: überstrichene Fläche zwischen letztem und jetzigem Strahl schneiden (wie die Karte, Richtung „entlang des Strahls“)
      getroffen = null;
      if (wuerfelAn) {
        buehne.dt = dt; buehne.bildNr = bild;
        const s0 = R.sonne;
        Object.assign(buehne.licht, { richtung: v3.norm([-0.45, 0.72, 0.53]), staerke: s0 / 1.6, glut: R.gluehen });
        const fern = v3.add(QUELLE, v3.mul(dir, abstand + 0.02));
        if (an) {
          const erst = erster(QUELLE, dir, true);
          getroffen = erst.k;
          const T = Math.min(3300, 1500 + (Math.log10(R.P) - 3) * 300);
          const v = vorher ?? { e: QUELLE, b: fern };
          const s = { e0: v.e, b0: v.b, e1: QUELLE, b1: fern, r: Math.max(1.5 * R.w0, 0.008), T, richtung: dir, stoss: 0.6, gluehen: R.gluehen, von: 'laser' };
          for (const k of buehne.koerper) k.schneide(s);
          vorher = { e: QUELLE, b: fern };
        } else vorher = null;
        for (const k of [...buehne.koerper]) k.zeichne(enc);
        // Staubquellen (Zerfall, Aufschlag) für die Kopplung: höchstens 8, je 0,35 s
        const q = buehne.quellen = buehne.quellen.filter((x) => (x.zeit -= dt) > 0).slice(-8);
        const e = new Float32Array(4 + 32 + 8);
        // w: Massenausgleich der Schnittfuge (kopplung_wuerfel.wgsl Teil 2): b klingt mit e^(−6t) ab, Summe über die Bilder = h / (1 − e^(−6dt))
        e.set([getroffen ? 1 : 0, q.length, 0.02 * R.staub, 1 - Math.exp(-6 * dt)]);
        q.forEach((x, i) => { e.set([...x.ort, x.radius * 1.6], 4 + i * 4); e[36 + i] = x.menge; });
        d.queue.writeBuffer(uE, 0, e);
      }

      let pass = enc.beginComputePass();
      if (leeren) { verteilen(pass, plLeer, [bgLeer], [NW, NW, 1], [8, 8, 1]); leeren = false; wi = 0; }
      verteilen(pass, plW, [bgW[wi]], [NW, NW, 1], [8, 8, 1]);
      wi = 1 - wi;
      gas.uniformsSchreiben(dt);
      const kw = wuerfelAn && buehne.koerper.length ? (getroffen ?? buehne.koerper[0]).koerper : null;
      if (kw) verteilen(pass, plKW, [bindKW(kw)], gas.n, [4, 4, 4]);
      else verteilen(pass, plK, [bgK], gas.n, [4, 4, 4]);
      pass.end();
      gas.schritt(enc, dt);
      pass = enc.beginComputePass();
      verteilen(pass, plS, [bgS], gas.n.map((x) => Math.max(2, x >> 1)), [4, 4, 4]);
      pass.end();
      const stk = buehne.koerper.length;
      statusText = wuerfelAn ? `Würfel: ${stk} ${stk === 1 ? 'Stück' : 'Stücke'}${buehne.starr ? '' : ' · ohne Starrkörper (Rapier nicht geladen)'}` : '';
    },
    zeichnen(enc, ansicht, w, h) {
      zieleBauen(w, h);
      if (wuerfelAn) {
        buehne.schattenRechnen(enc, v3.norm([-0.45, 0.72, 0.53]), [-0.2, -0.4, 0.5]);
        const p = enc.beginRenderPass({ label: 'Würfel: Netz',
          colorAttachments: [{ view: netzZiele[0].createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' },
            { view: netzZiele[1].createView(), loadOp: 'clear', clearValue: { r: 1e9, g: 0, b: 0, a: 0 }, storeOp: 'store' }],
          depthStencilAttachment: { view: netzZiele[2].createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        for (const k of buehne.koerper) k.zeichneFest(p);
        p.end(); netzLeer = false;
      } else if (!netzLeer) netzLeer = true;
      const r = enc.beginRenderPass({ colorAttachments: [{ view: leuchten.hdrAnsicht, loadOp: 'clear', storeOp: 'store' }] });
      r.setPipeline(plB); r.setBindGroup(0, bgB); r.draw(3); r.end();
      leuchten.ausgeben(enc, ansicht, { staerke, film, zeit: performance.now() / 1000 });
    },
    nachAbgabe() { for (const k of buehne.koerper) k.nachAbgabe(); },
    status: () => statusText,
    beenden: async () => { await buehne.beenden(); leuchten.beenden(); netzZiele?.forEach((t) => t.destroy()); },
  };
}
