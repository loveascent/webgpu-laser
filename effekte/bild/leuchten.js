// Leuchten (Bloom) v1 · 08.12.2026 und Ausgabe auf den Bildschirm.
// LEUCHTEN ist wörtlich aus der VFX-Karte übernommen (webgpu-vfx core/bildkette.js, Stand 06.12.): Verkleinerungskette mit 13 Proben
// und Vergrößerung mit 3×3-Zelt (Jimenez 2014, „Next Generation Post Processing in Call of Duty: Advanced Warfare“), nur was heller
// als die Schwelle ist (weiches Knie). AUSGABE macht danach genau das, was bild.wgsl der Urfassung am Ende tat: Kanal-Überlauf →
// weißer Kern, Filmkurve (v1 ACES-Näherung Narkowicz 2015 bzw. v2 Reinhard Weißpunkt 4), Gamma 2.2, Zittern gegen Stufen.
// Ohne Leuchten (Stärke 0) ist das Bild deshalb gleich dem der Urfassung.
const LEUCHTEN = /* wgsl */`
@group(0) @binding(0) var quelle: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.5, 1.0);
}
fn h(uv: vec2f, t: vec2f, x: f32, y: f32) -> vec3f { return textureSampleLevel(quelle, samp, uv + t * vec2f(x, y), 0.0).rgb; }
fn klein(fp: vec2f) -> vec3f {
  let t = 1.0 / vec2f(textureDimensions(quelle));
  let uv = fp * 2.0 * t;
  var c = h(uv, t, 0.0, 0.0) * 0.125;
  c += (h(uv, t, -2.0, 2.0) + h(uv, t, 2.0, 2.0) + h(uv, t, -2.0, -2.0) + h(uv, t, 2.0, -2.0)) * 0.03125;
  c += (h(uv, t, 0.0, 2.0) + h(uv, t, -2.0, 0.0) + h(uv, t, 2.0, 0.0) + h(uv, t, 0.0, -2.0)) * 0.0625;
  c += (h(uv, t, -1.0, 1.0) + h(uv, t, 1.0, 1.0) + h(uv, t, -1.0, -1.0) + h(uv, t, 1.0, -1.0)) * 0.125;
  return c;
}
@fragment fn erste(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let c = min(klein(fp.xy), vec3f(30.0));
  let b = max(c.r, max(c.g, c.b));
  let knie = clamp(b - 2.2 + 0.7, 0.0, 1.4);
  let anteil = max(knie * knie / 2.8, b - 2.2) / max(b, 1e-4);
  return vec4f(c * max(anteil, 0.0), 1.0);
}
@fragment fn runter(@builtin(position) fp: vec4f) -> @location(0) vec4f { return vec4f(klein(fp.xy), 1.0); }
@fragment fn hoch(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(quelle));
  let uv = fp.xy * 0.5 * t;
  var c = h(uv, t, 0.0, 0.0) * 4.0;
  c += (h(uv, t, -1.0, 0.0) + h(uv, t, 1.0, 0.0) + h(uv, t, 0.0, -1.0) + h(uv, t, 0.0, 1.0)) * 2.0;
  c += h(uv, t, -1.0, -1.0) + h(uv, t, 1.0, -1.0) + h(uv, t, -1.0, 1.0) + h(uv, t, 1.0, 1.0);
  return vec4f(c / 16.0, 1.0);
}`;

// Ausgabe: Zeilen 191–194 (Überlauf, Filmkurve, Gamma, Zittern) und aces/reinhard_w4 aus laser-wand/bild.wgsl der Urfassung
const AUSGABE = /* wgsl */`
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var leuchten: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> P: vec4f;   // Leuchtstärke, Filmkurve (0 = v1 ACES, 1 = v2 Reinhard), Zeit [s], -
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.5, 1.0);
}
fn hash2(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
fn aces(x: vec3f) -> vec3f {  // Narkowicz 2015
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
fn reinhard_w4(x: vec3f) -> vec3f {
  return clamp(x * (vec3f(1.0) + x / 16.0) / (vec3f(1.0) + x), vec3f(0.0), vec3f(1.0));
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  var c = textureLoad(hdr, vec2i(fp.xy), 0).rgb;
  if (P.x > 0.0) { c += textureSampleLevel(leuchten, samp, fp.xy / vec2f(textureDimensions(hdr)), 0.0).rgb * P.x; }
  c += vec3f(dot(max(c - vec3f(1.0), vec3f(0.0)), vec3f(0.5)));   // Kanal-Überlauf → weißer Kern
  c = select(aces(c), reinhard_w4(c), P.y > 0.5);
  let jitter = hash2(fp.xy + fract(P.z * 7.0) * 100.0);
  return vec4f(pow(c, vec3f(1.0 / 2.2)) + (jitter - 0.5) / 255.0, 1.0);
}`;

export function leuchtenErstellen(gpu) {
  const dev = gpu.device;
  const sampler = dev.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const lModul = dev.createShaderModule({ label: 'Leuchten', code: LEUCHTEN });
  const aModul = dev.createShaderModule({ label: 'Ausgabe', code: AUSGABE });
  const leuchtPipe = (ep, blend) => dev.createRenderPipeline({ label: 'Leuchten ' + ep, layout: 'auto', vertex: { module: lModul, entryPoint: 'vs' },
    fragment: { module: lModul, entryPoint: ep, targets: [{ format: 'rgba16float', ...(blend ? { blend } : {}) }] } });
  const lErste = leuchtPipe('erste'), lRunter = leuchtPipe('runter');
  const lHoch = leuchtPipe('hoch', { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } });
  const ausPipe = dev.createRenderPipeline({ label: 'Ausgabe', layout: 'auto', vertex: { module: aModul, entryPoint: 'vs' },
    fragment: { module: aModul, entryPoint: 'fs', targets: [{ format: gpu.format }] } });
  const uP = dev.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let B = 0, H = 0, hdr = null, hdrAnsicht = null, stufen = [], stufenAnsicht = [], lBG = [], hBG = [], ausBG = null;

  return {
    /** HDR-Ziel in Bildgröße (rgba16float); bei Größenänderung neu */
    groesse(b, h) {
      if (b === B && h === H && hdr) return;
      hdr?.destroy(); for (const t of stufen) t.destroy();
      B = b; H = h;
      hdr = dev.createTexture({ label: 'HDR', size: [b, h], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      hdrAnsicht = hdr.createView();
      stufen = [];
      for (let w = b >> 1, h2 = h >> 1; stufen.length < 6 && w >= 4 && h2 >= 4; w >>= 1, h2 >>= 1) {
        stufen.push(dev.createTexture({ label: 'Leuchten', size: [w, h2], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }));
      }
      stufenAnsicht = stufen.map((t) => t.createView());
      const bg = (pipe, view) => dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }, { binding: 1, resource: sampler }] });
      lBG = stufenAnsicht.map((_, i) => bg(i ? lRunter : lErste, i ? stufenAnsicht[i - 1] : hdrAnsicht));
      hBG = stufenAnsicht.map((v) => bg(lHoch, v));
      ausBG = dev.createBindGroup({ layout: ausPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: hdrAnsicht }, { binding: 1, resource: stufenAnsicht[0] ?? hdrAnsicht },
        { binding: 2, resource: sampler }, { binding: 3, resource: { buffer: uP } }] });
    },
    get hdrAnsicht() { return hdrAnsicht; },
    /** Leuchten (Stärke 0 = aus) und Filmkurve auf die Leinwand */
    ausgeben(enc, leinwand, { staerke = 0, film = 0, zeit = 0 } = {}) {
      dev.queue.writeBuffer(uP, 0, new Float32Array([0.16 * staerke, film, zeit, 0]));
      const gang = (view, pipe, bg, load) => { const g = enc.beginRenderPass({ label: 'Leuchten', colorAttachments: [{ view, loadOp: load, clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' }] });
        g.setPipeline(pipe); g.setBindGroup(0, bg); g.draw(3); g.end(); };
      if (staerke > 0) {
        stufenAnsicht.forEach((view, i) => gang(view, i ? lRunter : lErste, lBG[i], 'clear'));
        for (let i = stufenAnsicht.length - 1; i > 0; i--) gang(stufenAnsicht[i - 1], lHoch, hBG[i], 'load');
      }
      const p = enc.beginRenderPass({ label: 'Ausgabe', colorAttachments: [{ view: leinwand, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }] });
      p.setPipeline(ausPipe); p.setBindGroup(0, ausBG); p.draw(3); p.end();
    },
    beenden() { hdr?.destroy(); for (const t of stufen) t.destroy(); uP.destroy(); },
  };
}
