// Kern MLS-MPM für Flüssigkeiten (eigener Code): Puffer, Pipelines, Zeitschritt. Die Rechnung steht in kern.wgsl (Hu et al. 2018, Tait/Stomakhin).
// Gemeinsame Grundlage für vfx/wasser, vfx/ozean und vfx/flow. Alles in Zellen (Gitterweite 1) und Sekunden; die Umrechnung in Meter macht das Modul.
const FIX_GRENZE = 8;   // höchstens so viele Teilschritte je Bild
let quelle = null;
async function kernQuelle() {
  quelle ??= fetch(new URL('./kern.wgsl', import.meta.url)).then((r) => { if (!r.ok) throw new Error('kern.wgsl nicht geladen'); return r.text(); });
  return quelle;
}

export class MpmKern {
  /**
   * @param {GPUDevice} device
   * @param {{gitter:number[], kapazitaet:number, name?:string}} opt Gitterknoten je Achse, größte Teilchenzahl
   */
  static async erzeuge(device, opt) { return new MpmKern(device, opt, await kernQuelle()); }

  constructor(device, { gitter, kapazitaet, name = 'mpm' }, code) {
    this.device = device; this.gitter = [...gitter]; this.kap = kapazitaet; this.anzahl = 0; this.zeit = 0;
    const [nx, ny, nz] = gitter, zellen = nx * ny * nz;
    const puf = (label, size, extra = 0) => device.createBuffer({ label: `${name}: ${label}`, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | extra });
    this.ort = puf('Ort', kapazitaet * 16); this.tempo = puf('Tempo', kapazitaet * 16); this.affin = puf('affin', kapazitaet * 48);
    this.acc = puf('Summen', zellen * 16); this.knoten = puf('Gitter', zellen * 16);
    this.uni = device.createBuffer({ label: `${name}: Uniforms`, size: 400, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.ub = new ArrayBuffer(400); this.f = new Float32Array(this.ub); this.u = new Uint32Array(this.ub);
    // Einstellungen (Zellen, Sekunden); das Modul darf sie jederzeit ändern
    this.p = {
      masse: 1, zug: 0, steif: 500, gamma: 7, visk: 0.05, vmax: 80, schwere: [0, -1, 0], schwereBetrag: 20, schwereArt: 0,
      wandMin: [2, 2, 2], wandMax: [nx - 3, ny - 3, nz - 3], wandV: [0, 0, 0],
      maus: [0, 0, 0], mausRadius: 5, mausV: [0, 0, 0], mausStaerke: 0, mausRate: 40, antrieb: 0, dtMax: 1 / 240,
    };
    this.modi = new Float32Array(64);
    const modul = this.modul = device.createShaderModule({ label: `${name}: kern.wgsl`, code });
    const konst = { NX: nx, NY: ny, NZ: nz };
    const pipe = (entryPoint) => device.createComputePipeline({ label: `${name}: ${entryPoint}`, layout: 'auto', compute: { module: modul, entryPoint, constants: konst } });
    this.pipes = { p2g: pipe('p2g'), gitterschritt: pipe('gitterschritt'), g2p: pipe('g2p') };
    const bindung = (pipe, nr) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: nr.map((b) => ({ binding: b, resource: { buffer: [this.uni, this.ort, this.tempo, this.affin, this.acc, this.knoten][b] } })) });
    this.gruppen = { p2g: bindung(this.pipes.p2g, [0, 1, 2, 3, 4]), gitterschritt: bindung(this.pipes.gitterschritt, [0, 4, 5]), g2p: bindung(this.pipes.g2p, [0, 1, 2, 3, 5]) };
  }

  /** Kompilierfehler und -warnungen des Shaders */
  async meldungen() { return (await this.modul.getCompilationInfo()).messages.map((m) => `${m.type} Z.${m.lineNum}: ${m.message}`); }

  /** Teilchen setzen: orte = [x,y,z, …] in Zellen; v optional. Ruhedichte 1, C = 0. */
  setzeTeilchen(orte, v = null) {
    const n = Math.min(orte.length / 3, this.kap), q = this.device.queue;
    const o = new Float32Array(n * 4), t = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { o.set([orte[i * 3], orte[i * 3 + 1], orte[i * 3 + 2], 1], i * 4); if (v) t.set([v[i * 3], v[i * 3 + 1], v[i * 3 + 2], 0], i * 4); }
    q.writeBuffer(this.ort, 0, o); q.writeBuffer(this.tempo, 0, t); q.writeBuffer(this.affin, 0, new Float32Array(n * 12));
    this.anzahl = n; this.zeit = 0;
    return n;
  }

  /** Antriebsfeld: 8 ebene Wellen, je mit Beschleunigung a ⟂ Wellenvektor k (also divergenzfrei). wellenlaenge in Zellen, tempo = Kreisfrequenz je Mode */
  setzeAntriebsfeld(wellenlaenge, tempo, samen = 1) {
    let s = (samen * 2654435761) >>> 0;
    const z = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };   // einfacher linearer Kongruenzgenerator
    const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
    const kreuz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    for (let m = 0; m < 8; m++) {
      const rd = () => norm([z() * 2 - 1, z() * 2 - 1, z() * 2 - 1]);
      const kd = rd(), lam = wellenlaenge * (0.6 + 0.8 * z()), k = kd.map((x) => (x * 2 * Math.PI) / lam);
      const a = norm(kreuz(kd, rd()));
      this.modi.set([...a, tempo * (0.6 + 0.8 * z()), ...k, z() * 2 * Math.PI], m * 8);
    }
  }

  /** Rechnet dt Sekunden (in Teilschritten ≤ p.dtMax) in den Befehlspuffer: je Teilschritt P2G, Gitter, G2P */
  schritt(enc, dt) {
    const p = this.p, f = this.f, u = this.u;
    const teil = Math.max(1, Math.min(FIX_GRENZE, Math.ceil(dt / p.dtMax))), sub = Math.min(dt / teil, p.dtMax * 1.5);
    this.zeit += sub * teil;
    f[0] = sub; f[1] = p.masse; f[2] = p.steif; f[3] = p.gamma; f[4] = p.visk; f[5] = p.vmax; f[6] = p.schwereBetrag; u[7] = p.schwereArt;
    u[8] = this.anzahl; f[9] = this.zeit; f[10] = p.antrieb; f[11] = p.mausRate;
    f.set([...p.schwere, p.zug], 12); f.set([...p.wandMin, 0], 16); f.set([...p.wandMax, 0], 20); f.set([...p.wandV, 0], 24);
    f.set([...p.maus, p.mausRadius], 28); f.set([...p.mausV, p.mausStaerke], 32); f.set(this.modi, 36);
    this.device.queue.writeBuffer(this.uni, 0, this.ub);   // einmal je Aufruf: die Teilschritte teilen sich die Uniforms
    if (!this.anzahl) return teil;
    const pass = enc.beginComputePass({ label: 'MPM: Schritt' }), zellen = this.gitter[0] * this.gitter[1] * this.gitter[2];
    for (let s = 0; s < teil; s++) {
      for (const [name, n] of [['p2g', this.anzahl], ['gitterschritt', zellen], ['g2p', this.anzahl]]) {
        pass.setPipeline(this.pipes[name]); pass.setBindGroup(0, this.gruppen[name]); pass.dispatchWorkgroups(Math.ceil(n / 64));
      }
    }
    pass.end();
    return teil;
  }

  /** Teilchen zurücklesen (langsam, für Prüfungen): { ort, tempo, dichte } */
  async lies() {
    const d = this.device, n = this.anzahl, enc = d.createCommandEncoder();
    const kopie = (b) => { const s = d.createBuffer({ size: n * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); enc.copyBufferToBuffer(b, 0, s, 0, n * 16); return s; };
    const a = kopie(this.ort), b = kopie(this.tempo);
    d.queue.submit([enc.finish()]);
    await Promise.all([a.mapAsync(GPUMapMode.READ), b.mapAsync(GPUMapMode.READ)]);
    const o = new Float32Array(a.getMappedRange().slice(0)), t = new Float32Array(b.getMappedRange().slice(0));
    a.destroy(); b.destroy();
    return { n, ort: o, tempo: t };
  }

  frei() { for (const b of [this.ort, this.tempo, this.affin, this.acc, this.knoten, this.uni]) b.destroy(); }
}

/** Gitter aus Teilchenorten in einer Kugel (Mitte c, Radius r) mit der Teilchenzahl n: kubisches Gitter, leicht verwackelt. Gibt { orte, abstand } zurück. */
export function fuelleKugel(c, r, n, wackel = 0.12) {
  const abstand = Math.cbrt((4 / 3) * Math.PI * r ** 3 / n), orte = [], z = () => Math.random() - 0.5;
  const m = Math.ceil(r / abstand);
  for (let k = -m; k <= m; k++) for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) {
    const p = [i, j, k].map((x) => (x + 0.5) * abstand);
    if (Math.hypot(...p) < r) orte.push(c[0] + p[0] + z() * wackel * abstand, c[1] + p[1] + z() * wackel * abstand, c[2] + p[2] + z() * wackel * abstand);
  }
  return { orte, abstand };
}

/** Gitter in einem Kasten [von, bis] mit etwa n Teilchen */
export function fuelleKasten(von, bis, n, wackel = 0.12) {
  const vol = (bis[0] - von[0]) * (bis[1] - von[1]) * (bis[2] - von[2]), abstand = Math.cbrt(vol / n), orte = [], z = () => Math.random() - 0.5;
  const zahl = [0, 1, 2].map((a) => Math.max(1, Math.floor((bis[a] - von[a]) / abstand)));
  const sch = [0, 1, 2].map((a) => (bis[a] - von[a]) / zahl[a]);
  for (let k = 0; k < zahl[2]; k++) for (let j = 0; j < zahl[1]; j++) for (let i = 0; i < zahl[0]; i++)
    orte.push(von[0] + (i + 0.5) * sch[0] + z() * wackel * sch[0], von[1] + (j + 0.5) * sch[1] + z() * wackel * sch[1], von[2] + (k + 0.5) * sch[2] + z() * wackel * sch[2]);
  return { orte, abstand, volumen: vol };
}
