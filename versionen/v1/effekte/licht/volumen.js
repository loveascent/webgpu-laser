// Licht: zeichnet ein Gasvolumen über das Szenenbild (Schattengitter + Vollbild-Strahlverfolgung).
import { modul, rechnen, uniform, textur3d, binden, verteilen } from '../kern/gpu.js';

// Dynamischer Aufruf (kein Literal), damit der Bündler die Shader-Dateien nicht in umbenannte Assets verwandelt: die Welt lädt sie aus dem WGSL-Paket.
const hier = (d) => new URL(d, import.meta.url).href;

export const VOLUMEN_STANDARD = {
  kond: [0.75, 0.72, 0.68], sigmaKond: 30, staub: [0.55, 0.45, 0.36], sigmaStaub: 40,
  dampfGluehen: 4, gasGluehen: 0, planckSkala: 3e-6, g: 0.4,
  randZellen: 14, umgebung: 0.02, tyndall: 1, trefferLicht: 0.05, schatten: [0, 0, 0, 0],
};

export class VolumenBild {
  static async erstellen(gpu, gas, koerper, strahl, planck, p) {
    const v = new VolumenBild(gpu, gas, koerper, strahl, planck, p);
    await v.bauen();
    return v;
  }
  constructor(gpu, gas, koerper, strahl, planck, p = {}) {
    Object.assign(this, { gpu, gas, koerper, strahl, planck });
    this.p = { ...VOLUMEN_STANDARD, ...p };
  }
  async bauen() {
    const { gpu, gas } = this;
    this.uB = uniform(gpu, 96, 'volumenBild');
    this.licht = textur3d(gpu, gas.n.map((x) => Math.max(1, x >> 1)), 'rgba16float', 'licht');
    const [mL, mV] = await Promise.all([modul(gpu, hier('volumen_licht.wgsl')),
      modul(gpu, hier('volumen.wgsl'))]);
    this.plL = rechnen(gpu, mL, 'licht');
    this.bgL = binden(gpu, this.plL, 0, [gas.uVol, this.uB, gas.skal, gpu.lineareSampler, this.koerper.uK, this.koerper.anzeige, this.licht]);
    this.plV = gpu.device.createRenderPipeline({ layout: 'auto', vertex: { module: mV, entryPoint: 'vollbild' },
      fragment: { module: mV, entryPoint: 'volumen', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] } });
  }
  setzen(p) { Object.assign(this.p, p); }
  koerperSetzen(k) {
    this.koerper = k;
    this.bgL = binden(this.gpu, this.plL, 0, [this.gas.uVol, this.uB, this.gas.skal, this.gpu.lineareSampler, k.uK, k.anzeige, this.licht]);
  }
  // Bindgruppe fürs Zeichnen (bei neuer Bildgröße neu)
  ziele(uK, tiefe) {
    this.bgV = binden(this.gpu, this.plV, 0, { 0: uK, 1: this.gas.uVol, 2: this.uB, 3: this.gas.skal, 4: this.licht, 5: this.gpu.lineareSampler,
      7: tiefe, 8: this.planck, 9: this.strahl.uS, 10: this.strahl.treffer });
  }
  schreiben(sonne) {
    const p = this.p;
    this.gpu.device.queue.writeBuffer(this.uB, 0, new Float32Array([...sonne, ...p.kond, p.sigmaKond, ...p.staub, p.sigmaStaub,
      p.dampfGluehen, p.gasGluehen, p.planckSkala, p.g, p.randZellen, p.umgebung, p.tyndall, p.trefferLicht, ...p.schatten]));
  }
  lichtRechnen(enc, sonne) {
    this.schreiben(sonne);
    const pass = enc.beginComputePass({ label: 'volumen.licht' });
    verteilen(pass, this.plL, [this.bgL], this.licht.size ? [this.licht.width, this.licht.height, this.licht.depthOrArrayLayers] : this.gas.n, [4, 4, 4]);
    pass.end();
  }
  /** ziel = [rgba16float (L, T), r32float (Tiefe)] in Volumenauflösung */
  zeichnen(enc, ziel) {
    const r = enc.beginRenderPass({ colorAttachments: ziel.map((t) => ({ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
    r.setPipeline(this.plV); r.setBindGroup(0, this.bgV); r.draw(3); r.end();
  }
}
