// Screen-Space-Fluid-Rendering (eigener Code, Verfahren in flaeche.wgsl): Teilchen → Tiefe + Dicke → Glättung → Wasserbild (vormultipliziert, rgba16float).
// Die Kamera wird als Ort + Basis (rechts, oben, vor) übergeben, alles im Raum des Lösers (Zellen); es braucht keine Matrizen.
let quelle = null;
async function flaecheQuelle() {
  quelle ??= fetch(new URL('./flaeche.wgsl', import.meta.url)).then((r) => { if (!r.ok) throw new Error('flaeche.wgsl nicht geladen'); return r.text(); });
  return quelle;
}
const FERN = 1.0e3;

export class Flaeche {
  static async erzeuge(device, opt = {}) { return new Flaeche(device, opt, await flaecheQuelle()); }

  constructor(device, { name = 'Wasser' }, code) {
    this.device = device; this.name = name; this.b = 0; this.h = 0;
    const modul = this.modul = device.createShaderModule({ label: `${name}: flaeche.wgsl`, code });
    const mix = { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } };
    this.tiefeP = device.createRenderPipeline({ label: `${name}: Tiefe`, layout: 'auto',
      vertex: { module: modul, entryPoint: 'vsTiefe' }, fragment: { module: modul, entryPoint: 'fsTiefe', targets: [{ format: 'r32float' }] },
      primitive: { topology: 'triangle-list' }, depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' } });
    this.dickeP = device.createRenderPipeline({ label: `${name}: Dicke`, layout: 'auto',
      vertex: { module: modul, entryPoint: 'vsDicke' }, fragment: { module: modul, entryPoint: 'fsDicke', targets: [{ format: 'r16float', blend: mix }] },
      primitive: { topology: 'triangle-list' } });
    this.glattP = ['glattX', 'glattY'].map((e) => device.createComputePipeline({ label: `${name}: ${e}`, layout: 'auto', compute: { module: modul, entryPoint: e } }));
    this.bildP = device.createRenderPipeline({ label: `${name}: Bild`, layout: 'auto',
      vertex: { module: modul, entryPoint: 'vsBild' }, fragment: { module: modul, entryPoint: 'fsBild', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' } });
    this.uni = device.createBuffer({ label: `${name}: Ansicht`, size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.uf = new Float32Array(36);
    this.smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  }

  /** Texturen für ein Bild der Größe b×h (und Bindungen) anlegen; himmel = Würfeltextur-Ansicht */
  bauen(b, h, himmel) {
    this.frei(false);
    const d = this.device, T = (label, format, usage) => d.createTexture({ label: `${this.name}: ${label}`, size: [b, h], format, usage });
    const R = GPUTextureUsage.RENDER_ATTACHMENT, B = GPUTextureUsage.TEXTURE_BINDING, S = GPUTextureUsage.STORAGE_BINDING;
    this.tex = { roh: T('Tiefe roh', 'r32float', R | B), a: T('Tiefe A', 'r32float', S | B), b: T('Tiefe B', 'r32float', S | B), dicke: T('Dicke', 'r16float', R | B), z: T('Z', 'depth32float', R) };
    this.b = b; this.h = h;
    const v = Object.fromEntries(Object.entries(this.tex).map(([k, t]) => [k, t.createView()])), u = { binding: 0, resource: { buffer: this.uni } };
    const g = (pipe, e) => d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [u, ...e] });
    const tv = (binding, view) => ({ binding, resource: view });
    this.gTiefe = d.createBindGroup({ layout: this.tiefeP.getBindGroupLayout(0), entries: [u, { binding: 1, resource: { buffer: this.ortPuffer ?? this.leer() } }] });
    this.gDicke = d.createBindGroup({ layout: this.dickeP.getBindGroupLayout(0), entries: [u, { binding: 1, resource: { buffer: this.ortPuffer ?? this.leer() } }] });
    this.gX0 = g(this.glattP[0], [tv(2, v.roh), tv(6, v.a)]);
    this.gY = g(this.glattP[1], [tv(2, v.a), tv(6, v.b)]);
    this.gX1 = g(this.glattP[0], [tv(2, v.b), tv(6, v.a)]);
    const bild = (tiefe) => g(this.bildP, [tv(2, tiefe), tv(3, v.dicke), tv(4, himmel), { binding: 5, resource: this.smp }]);
    this.gBild = bild(v.b); this.gBildRoh = bild(v.roh);
    this.v = v;
  }
  leer() { return (this.platzhalter ??= this.device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE })); }

  /** Das Teilchenfeld, das gezeichnet wird (Puffer mit vec4f je Teilchen, xyz = Ort). Neue Bindungen, wenn sich der Puffer ändert. */
  setzeTeilchen(puffer) {
    if (this.ortPuffer === puffer) return;
    this.ortPuffer = puffer;
    const u = { binding: 0, resource: { buffer: this.uni } }, e = [u, { binding: 1, resource: { buffer: puffer } }];
    this.gTiefe = this.device.createBindGroup({ layout: this.tiefeP.getBindGroupLayout(0), entries: e });
    this.gDicke = this.device.createBindGroup({ layout: this.dickeP.getBindGroupLayout(0), entries: e });
  }

  /**
   * Zeichnet das Wasser in ziel (rgba16float, Größe b×h, wird gelöscht).
   * s: { anzahl, auge, rechts, oben, vor, tanY, aspekt, nahe, ferne, rTiefe, rDicke, sonne, sonneStaerke, sonneFarbe, dichte, farbe, kugeln, filterBreite, bereich, himmelHell, ambient, iter }
   */
  zeichne(enc, ziel, s) {
    const f = this.uf, q = this.device.queue;
    f.set([...s.auge, s.tanY, ...s.rechts, s.aspekt, ...s.oben, s.nahe, ...s.vor, s.ferne, this.b, this.h, s.rTiefe, s.rDicke,
      ...s.sonne, s.sonneStaerke, ...s.sonneFarbe, s.dichte, ...s.farbe, s.kugeln ? 1 : 0, s.filterBreite ?? 0.6, s.bereich ?? 0.8, s.himmelHell ?? 1, s.ambient ?? 0.1], 0);
    q.writeBuffer(this.uni, 0, f);
    const v = this.v;
    let p = enc.beginRenderPass({ label: `${this.name}: Tiefe`, colorAttachments: [{ view: v.roh, clearValue: [FERN, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: v.z, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' } });
    p.setPipeline(this.tiefeP); p.setBindGroup(0, this.gTiefe); p.draw(6, s.anzahl); p.end();
    p = enc.beginRenderPass({ label: `${this.name}: Dicke`, colorAttachments: [{ view: v.dicke, clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }] });
    p.setPipeline(this.dickeP); p.setBindGroup(0, this.gDicke); p.draw(6, s.anzahl); p.end();
    if (!s.kugeln) {
      const c = enc.beginComputePass({ label: `${this.name}: Glätten` }), gx = Math.ceil(this.b / 8), gy = Math.ceil(this.h / 8);
      for (let i = 0; i < (s.iter ?? 2); i++) {
        c.setPipeline(this.glattP[0]); c.setBindGroup(0, i ? this.gX1 : this.gX0); c.dispatchWorkgroups(gx, gy);
        c.setPipeline(this.glattP[1]); c.setBindGroup(0, this.gY); c.dispatchWorkgroups(gx, gy);
      }
      c.end();
    }
    p = enc.beginRenderPass({ label: `${this.name}: Bild`, colorAttachments: [{ view: ziel, clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }] });
    p.setPipeline(this.bildP); p.setBindGroup(0, s.kugeln ? this.gBildRoh : this.gBild); p.draw(3); p.end();
  }

  frei(alles = true) {
    if (this.tex) for (const t of Object.values(this.tex)) t.destroy();
    this.tex = null;
    if (alles) { this.uni.destroy(); this.platzhalter?.destroy(); }
  }
}
