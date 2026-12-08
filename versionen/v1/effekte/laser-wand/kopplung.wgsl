// Kopplung Wand → Gas: feste Ränder (Wand mit Schnitt, Boden), Abtrag als Dampf + Staub mit T_v,
// Ausströmung entlang der Flächennormalen (Knudsen-Schicht) mit Rückstoßanteil gegen den Strahl,
// und Strahlheizung von Rauch im Strahlweg (Absorption ∝ Partikeldichte · I).
#include "laser.wgsl"
#include "../kern/raum.wgsl"

struct Kopplung {
  abtrag: vec4f,  // Dampf je Abtrag, Staub je Abtrag, Ausströmgeschwindigkeit [Welt/s], Rückstoßanteil
  heiz: vec4f,    // Rauch-Heizung, T_dampf [K], Ansprechrate, -
};

@group(0) @binding(0) var<uniform> V: Volumen;
@group(0) @binding(1) var<uniform> L: Laser;
@group(0) @binding(2) var<uniform> W: Wand;
@group(0) @binding(3) var wand: texture_2d<f32>;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var<uniform> C: Kopplung;
@group(0) @binding(6) var skal: texture_3d<f32>;
@group(0) @binding(7) var rand_aus: texture_storage_3d<rgba16float, write>;
@group(0) @binding(8) var quell_s: texture_storage_3d<rgba32float, write>;
@group(0) @binding(9) var quell_v: texture_storage_3d<rgba32float, write>;

@compute @workgroup_size(4, 4, 4)
fn koppeln(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= V.n.xyz)) { return; }
  let c = vec3i(id);
  let h = V.mitte.w;
  let x = zelle_zu_welt(V, vec3f(id) + 0.5);
  let uv = wand_uv(W, x.xy);
  let w = textureSampleLevel(wand, lin, uv, 0.0);
  let phiWand = x.z + w.r;
  let phiBoden = x.y - W.mat3.z;
  let phi = min(phiWand, phiBoden);
  let Twand = select(W.mat2.y, w.g, phiWand < phiBoden);
  textureStore(rand_aus, c, vec4f(clamp(phi / h, -64.0, 64.0), Twand, 0.0, 0.0));

  let s = textureLoad(skal, c, 0);
  var qs = vec4f(0.0);
  var qv = vec3f(0.0);
  if (w.b > 0.0 && phiWand > -0.5 * h && phiWand < 2.5 * h) {
    let e = 1.0 / f32(textureDimensions(wand).x);
    let dx = textureSampleLevel(wand, lin, uv + vec2f(e, 0.0), 0.0).r - textureSampleLevel(wand, lin, uv - vec2f(e, 0.0), 0.0).r;
    let dy = textureSampleLevel(wand, lin, uv + vec2f(0.0, e), 0.0).r - textureSampleLevel(wand, lin, uv - vec2f(0.0, e), 0.0).r;
    let nrm = normalize(vec3f(dx, dy, 2.0 * e * W.feld.z));
    let menge = w.b / h;
    let anspr = clamp(menge * C.heiz.z, 0.0, 1.0);
    let dir = normalize(nrm - C.abtrag.w * L.richtung.xyz);
    qs.b += C.abtrag.x * menge;
    qs.a += C.abtrag.y * menge;
    qs.g += (C.heiz.y - s.g) * anspr * 30.0;
    qv += richtung_zu_zelle(V, dir) * (C.abtrag.z / h) * anspr * 30.0;
  }
  let I = strahl_I(L, x).x;
  qs.g += C.heiz.x * (s.r + s.a) * I;
  textureStore(quell_s, c, qs);
  textureStore(quell_v, c, vec4f(qv, 0.0));
}
