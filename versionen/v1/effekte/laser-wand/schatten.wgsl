// Schatten im Rauch: T_L(x) = exp(−∫ σ_t ds) Richtung Sonne, je Zelle (halbe Auflösung), einmal pro Bild.
#include "../kern/raum.wgsl"
#include "bild_gemeinsam.wgsl"

@group(0) @binding(0) var<uniform> V: Volumen;
@group(0) @binding(1) var<uniform> B: Bild;
@group(0) @binding(2) var skal: texture_3d<f32>;
@group(0) @binding(3) var lin: sampler;
@group(0) @binding(4) var licht_aus: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn schatten(@builtin(global_invocation_id) id: vec3u) {
  let nl = textureDimensions(licht_aus);
  if (any(id >= nl)) { return; }
  let n = vec3f(V.n.xyz);
  let x = zelle_zu_welt(V, (vec3f(id) + 0.5) / vec3f(nl) * n);
  let l = B.sonne.xyz;
  let ab = quader_schnitt(V, x, l);
  let ds = 1.5 * V.mitte.w;
  var tau = 0.0;
  var t = 0.5 * ds;
  for (var k = 0; k < 200; k++) {
    if (t > ab.y) { break; }
    let u = welt_zu_zelle(V, x + t * l) / n;
    let s = textureSampleLevel(skal, lin, u, 0.0);
    tau += (B.kond.w * s.r + B.staub.w * s.a) * rand_maske(B, u, n) * ds;
    t += ds;
  }
  textureStore(licht_aus, vec3i(id), vec4f(exp(-tau), 0.0, 0.0, 0.0));
}
