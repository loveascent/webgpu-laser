// Strahl: Zustand und Treffer-Rechner. Die Quelle (Todesstern o. a.) setzt nur Ursprung, Richtung, Leistung.
import { modul, rechnen, uniform, speicher, binden } from '../../kern/gpu.js';
import { v3 } from '../../kern/mathe.js';

// Dynamischer Aufruf (kein Literal), damit der Bündler die Shader-Dateien nicht in umbenannte Assets verwandelt: die Welt lädt sie aus dem WGSL-Paket.
const hier = (d) => new URL(d, import.meta.url).href;

export const STRAHL_STANDARD = {
  leistung: 40, taille: 0.035, rayleigh: 6, taillenAbstand: 3,
  farbe: [0.35, 1.0, 0.45], helligkeit: 6,
  medium: null, // { mitte, radius, skalenhoehe, kappa0, oben }
};

export class Strahl {
  static async erstellen(gpu, opt) { const s = new Strahl(gpu, opt); await s.bauen(); return s; }

  constructor(gpu, p = {}) {
    this.gpu = gpu;
    this.p = { ...STRAHL_STANDARD, ...p };
    this.quelle = [0, 0, 0]; this.richtung = [0, 0, 1]; this.aktiv = false; this.t = 0;
  }

  async bauen() {
    const { gpu } = this;
    this.uS = uniform(gpu, 96, 'strahl.S');
    this.treffer = speicher(gpu, 48, 'strahl.treffer', GPUBufferUsage.VERTEX);
    this.lesen = gpu.device.createBuffer({ size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.treffInfo = { art: 0, abstand: 1e4, pos: [0, 0, 0] }; this.zaehler = 0; this.liest = false;
    this.pl = rechnen(gpu, await modul(gpu, hier('strahl_treffer.wgsl')), 'treffer');
    this.schreiben();
  }

  verbinden(koerper) {
    this.koerper = koerper;
    this.bg = binden(this.gpu, this.pl, 0, [this.uS, koerper.uK, koerper.anzeige, this.gpu.lineareSampler, this.treffer]);
  }

  setzen(p) { Object.assign(this.p, p); }
  zielen(quelle, ziel) { this.quelle = quelle; this.richtung = v3.norm(v3.sub(ziel, quelle)); }

  schreiben() {
    const p = this.p, m = p.medium, f = new Float32Array(24);
    f.set([...this.quelle, this.aktiv ? 1 : 0, ...this.richtung, p.leistung, p.taille, p.rayleigh, p.taillenAbstand, this.t]);
    if (m) f.set([...m.mitte, m.kappa0, m.radius, m.skalenhoehe, m.oben, 1], 12);
    f.set([...p.farbe, p.helligkeit], 20);
    this.gpu.device.queue.writeBuffer(this.uS, 0, f);
  }

  schritt(enc, dt) {
    this.t += dt;
    this.schreiben();
    const pass = enc.beginComputePass({ label: 'strahl.treffer' });
    pass.setPipeline(this.pl);
    pass.setBindGroup(0, this.bg);
    pass.dispatchWorkgroups(1);
    pass.end();
    // Treffer alle 3 Bilder zur CPU holen (48 Byte): die Szene steuert damit den Schwenk (weiter erst, wenn durchgebrannt)
    if (!this.liest && ++this.zaehler % 3 === 0) {
      this.liest = true;
      enc.copyBufferToBuffer(this.treffer, 0, this.lesen, 0, 48);
      this.nachAbgabe = () => { this.abfrage = this._lesen(); };
    }
  }
  async _lesen() {
    try {
      await this.lesen.mapAsync(GPUMapMode.READ);
      if (this.tot) return;
      const f = new Float32Array(this.lesen.getMappedRange().slice(0, 48));
      this.lesen.unmap();
      this.treffInfo = { art: f[7], abstand: f[3], pos: [f[0], f[1], f[2]] };   // art: 0 nichts getroffen, 1 fester Körper, 2 Medium
    } finally { this.liest = false; }
  }
  nachAbgabeAusfuehren() { if (this.nachAbgabe) { const f = this.nachAbgabe; this.nachAbgabe = null; f(); } }
  async beenden() { this.tot = true; if (this.abfrage) { try { await this.abfrage; } catch { /* Puffer schon weg */ } } }
}
