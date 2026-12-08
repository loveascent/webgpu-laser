// Netz eines Körpers: Eckenpuffer und Zeichenauftrag (netz.wgsl). `rechnen` nur, wenn sich das Material geändert hat.
import { modul, rechnen, speicher, binden, verteilen } from '../../kern/gpu.js';

const hier = (d) => new URL(d, import.meta.url).href;
const pipelines = new WeakMap();
async function pipelinesFuer(gpu) {
  let p = pipelines.get(gpu.device.queue);
  if (!p) {
    p = (async () => { const m = await modul(gpu, hier('netz.wgsl')); return { netz: rechnen(gpu, m, 'netz'), deckel: rechnen(gpu, m, 'deckel') }; })();
    pipelines.set(gpu.device.queue, p);
  }
  return p;
}

export class Netz {
  static async erstellen(gpu, koerper) {
    const n = new Netz(); await n.bauen(gpu, koerper); return n;
  }
  async bauen(gpu, k) {
    this.gpu = gpu; this.k = k; this.pl = await pipelinesFuer(gpu);
    const [x, y, z] = k.n;
    // Fläche in Zellen: Hülle des Gitters × 3 Reserve für Schnittflächen, je Viereck 6 Ecken zu 16 Byte
    const ecken = Math.min(1_800_000, Math.max(36_000, 36 * (x * y + y * z + z * x)));
    this.ecken = speicher(gpu, ecken * 16, `${k.name}.netz`);
    this.auftrag = speicher(gpu, 16, `${k.name}.netz.auftrag`, GPUBufferUsage.INDIRECT);
    this.bg = [0, 1].map((i) => binden(gpu, this.pl.netz, 0, { 0: k.uK, 3: k.Z[i], 4: this.ecken, 5: this.auftrag }));
    this.bgDeckel = binden(gpu, this.pl.deckel, 0, { 4: this.ecken, 5: this.auftrag });
  }
  rechnen(enc) {
    const k = this.k;
    this.gpu.device.queue.writeBuffer(this.auftrag, 0, new Uint32Array(4));
    const pass = enc.beginComputePass({ label: `${k.name}.netz` });
    verteilen(pass, this.pl.netz, [this.bg[k.aktuell]], k.n.map((v) => v + 1), [4, 4, 4]);
    verteilen(pass, this.pl.deckel, [this.bgDeckel], [1, 1, 1], [1, 1, 1]);
    pass.end();
    k.netzAlt = false;
  }
  frei() { this.ecken?.destroy(); this.auftrag?.destroy(); }
}