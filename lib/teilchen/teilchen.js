// Funken und Staub der Karte (teilchen.wgsl): ein gemeinsames System, das nur rechnet, solange etwas lebt.
import { wgslLaden } from '../kern/gpu.js';

const STAUB = 3072, FUNKEN = 6144, GESAMT = STAUB + FUNKEN, MAX_QUELLEN = 48, LEBEN_MAX = 5200;

export function erstelleTeilchen(geraet, kette) {
  const d = geraet.device;
  const U = (size, usage = GPUBufferUsage.UNIFORM) => d.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
  const speicher = U(GESAMT * 48, GPUBufferUsage.STORAGE), uLauf = U(64), uQuellen = U(MAX_QUELLEN * 48);
  let pl = null, bgLauf, bgStaub, bgFunken, abstandAlt = null, wartend = [], bis = 0, zeit = 1;
  const kopf = [0, 0];     // nächster Platz je Sorte

  wgslLaden(new URL('./teilchen.wgsl', import.meta.url).href).then(async (code) => {
    const m = d.createShaderModule({ label: 'Teilchen', code });
    for (const x of (await m.getCompilationInfo()).messages) if (x.type === 'error') { geraet.fehler.push(`teilchen.wgsl Z.${x.lineNum}: ${x.message}`); console.error(x.lineNum, x.message); }
    // eigenes Modul ohne Schreibzugriff fürs Zeichnen ist nicht nötig: die Einstiege benutzen getrennte Bindungen
    const lauf = d.createComputePipeline({ label: 'Teilchen: Lauf', layout: 'auto', compute: { module: m, entryPoint: 'lauf' } });
    const zeichner = (name, blend) => d.createRenderPipeline({ label: 'Teilchen: ' + name, layout: 'auto', vertex: { module: m, entryPoint: name + '_ecke' },
      fragment: { module: m, entryPoint: name + '_farbe', targets: [{ format: 'rgba16float', blend: { color: blend, alpha: blend } }] } });
    const staub = zeichner('staub', { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }), funke = zeichner('funke', { srcFactor: 'one', dstFactor: 'one' });
    bgLauf = d.createBindGroup({ layout: lauf.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uLauf } }, { binding: 1, resource: { buffer: uQuellen } }, { binding: 2, resource: { buffer: speicher } }] });
    pl = { lauf, staub, funke };
  });

  function bindungen() {
    const a = kette.abstandAnsicht;
    if (a === abstandAlt) return;
    abstandAlt = a;
    const gemeinsam = [{ binding: 3, resource: { buffer: kette.kameraPuffer } }, { binding: 4, resource: { buffer: speicher } }, { binding: 5, resource: a }];
    bgStaub = d.createBindGroup({ layout: pl.staub.getBindGroupLayout(0), entries: [...gemeinsam, { binding: 6, resource: { buffer: uLauf } }] });
    bgFunken = d.createBindGroup({ layout: pl.funke.getBindGroupLayout(0), entries: gemeinsam });
  }

  return {
    /** q = { art: 'staub' | 'funken', ort, richtung, tempo, anzahl, radius, groesse } */
    quelle(q) {
      if (wartend.length >= MAX_QUELLEN || !(q.anzahl >= 1)) return;
      wartend.push(q); bis = performance.now() + LEBEN_MAX;
    },
    lebt: () => performance.now() < bis || wartend.length > 0,
    leeren() { d.queue.writeBuffer(speicher, 0, new Float32Array(GESAMT * 12)); wartend = []; bis = 0; },
    setzeLicht(l) { this.licht = l; },
    /** rechnen und ins gemeinsame Bild zeichnen (nach den festen Körpern und Strahlen) */
    bild(enc, dt, g, licht) {
      if (!pl || (performance.now() >= bis && !wartend.length)) return;
      zeit += 0.0137 + dt;
      const f = new Float32Array(MAX_QUELLEN * 12);
      wartend.forEach((q, i) => {
        const s = q.art === 'funken' ? 1 : 0, platz = s ? FUNKEN : STAUB, n = Math.min(Math.floor(q.anzahl), platz >> 2);
        const r = q.richtung ?? [0, 1, 0], l = Math.hypot(...r) || 1, g = q.groesse ?? (s ? 0.006 : 0.12);
        // Flammen laufen im Staubspeicher; das negative Vorzeichen der Größe markiert sie im Shader
        f.set([...q.ort, q.radius ?? 0.02, r[0] / l, r[1] / l, r[2] / l, q.tempo ?? 1, s, kopf[s], n, q.art === 'flamme' ? -g : g], i * 12);
        kopf[s] = (kopf[s] + n) % platz;
      });
      d.queue.writeBuffer(uQuellen, 0, f);
      d.queue.writeBuffer(uLauf, 0, new Float32Array([dt, zeit, g, wartend.length, ...licht.richtung, 1.6 * licht.staerke, ...licht.horizont, 0, STAUB, GESAMT, 0, 0]));
      wartend = [];
      const c = enc.beginComputePass({ label: 'Teilchen' });
      c.setPipeline(pl.lauf); c.setBindGroup(0, bgLauf); c.dispatchWorkgroups(Math.ceil(GESAMT / 64)); c.end();
      bindungen();
      const p = enc.beginRenderPass({ label: 'Teilchen', colorAttachments: [{ view: kette.hdrAnsicht, loadOp: 'load', storeOp: 'store' }] });
      p.setPipeline(pl.staub); p.setBindGroup(0, bgStaub); p.draw(6, STAUB);
      p.setPipeline(pl.funke); p.setBindGroup(0, bgFunken); p.draw(6, FUNKEN, 0, STAUB);
      p.end();
    },
  };
}