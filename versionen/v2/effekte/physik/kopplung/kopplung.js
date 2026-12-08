// Kopplung: verbindet ein Gasvolumen mit Strahl und Körper (je Gasvolumen eine Instanz).
import { modul, rechnen, uniform, binden, verteilen } from '../../kern/gpu.js';

// Dynamischer Aufruf (kein Literal), damit der Bündler die Shader-Dateien nicht in umbenannte Assets verwandelt: die Welt lädt sie aus dem WGSL-Paket.
const hier = (d) => new URL(d, import.meta.url).href;

export const KOPPLUNG_STANDARD = {
  dampfJeAbtrag: 1.2, staubJeAbtrag: 0.5, strahlGeschw: 1.2, rueckstoss: 0.35,
  heizMedium: 0.01, heizRauch: 0.004, Tdampf: 3200, ansprechen: 40, heizMax: 2000,
};

let pipeline = null;

export class Kopplung {
  static async erstellen(gpu, gas, strahl, koerper, p) {
    const k = new Kopplung(gpu, gas, strahl, koerper, p);
    pipeline ??= rechnen(gpu, await modul(gpu, hier('kopplung.wgsl')), 'koppeln');
    k.bauen();
    return k;
  }
  constructor(gpu, gas, strahl, koerper, p = {}) {
    Object.assign(this, { gpu, gas, strahl, koerper });
    this.p = { ...KOPPLUNG_STANDARD, ...p };
  }
  bauen() {
    const { gpu, gas, strahl, koerper } = this;
    this.uC = uniform(gpu, 48, 'kopplung');
    this.bg = binden(gpu, pipeline, 0, [gas.uVol, strahl.uS, strahl.treffer, koerper.uK, koerper.anzeige,
      gpu.lineareSampler, this.uC, gas.skal, gas.rand, gas.quelleS, gas.quelleV]);
  }
  setzen(p) { Object.assign(this.p, p); }
  schritt(enc) {
    const p = this.p;
    this.gpu.device.queue.writeBuffer(this.uC, 0, new Float32Array([
      p.dampfJeAbtrag, p.staubJeAbtrag, p.strahlGeschw, p.rueckstoss, p.heizMedium, p.heizRauch, p.Tdampf, p.ansprechen, p.heizMax, 0, 0, 0]));
    this.gas.uniformsSchreiben(0);   // Volumen-Lage aktuell halten (dt wird im Gas-Schritt gesetzt)
    const pass = enc.beginComputePass({ label: 'kopplung' });
    verteilen(pass, pipeline, [this.bg], this.gas.n, [4, 4, 4]);
    pass.end();
  }
}
