// Licht: Durchlässigkeit zur Sonne für jede Zelle eines Gasvolumens (halbe Auflösung).
// T_L(x) = exp(−∫ σ_t ds) entlang x + s·l, plus harte Abschattung durch feste Körper (Abstandsfeld) und
// eine Schattenkugel (Planet). Einmal je Bild gerechnet, dann beim Darstellen nur noch nachgeschlagen.
#include "../physik/koerper/koerper_feld.wgsl"
#include "volumen_bild_gemeinsam.wgsl"

@group(0) @binding(0) var<uniform> V: Volumen;
@group(0) @binding(1) var<uniform> B: VolumenBild;
@group(0) @binding(2) var skal: texture_3d<f32>;
@group(0) @binding(3) var lin: sampler;
@group(0) @binding(4) var<uniform> K: Koerper;
@group(0) @binding(5) var feld: texture_3d<f32>;
@group(0) @binding(6) var licht_aus: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn licht(@builtin(global_invocation_id) id: vec3u) {
  let nl = textureDimensions(licht_aus);
  if (any(id >= nl)) { return; }
  let n = vec3f(V.n.xyz);
  let zelle = (vec3f(id) + 0.5) / vec3f(nl) * n;
  let x = zelle_zu_welt(V, zelle);
  let l = B.sonne.xyz;
  let ab = quader_schnitt(V, x, l);
  let ds = 1.5 * V.mitte.w;
  var tau = 0.0;
  var t = 0.5 * ds;
  for (var k = 0; k < 256; k++) {
    if (t > ab.y) { break; }
    let p = x + t * l;
    let u = welt_zu_zelle(V, p) / n;
    tau += sigma_t(B, textureSampleLevel(skal, lin, u, 0.0), u, n) * ds;
    t += ds;
  }
  var T = exp(-tau);
  // fester Körper im Weg (kurze Kugelverfolgung)
  if (koerper_verfolgen(K, feld, lin, x + l * V.mitte.w, l, 4.0 * V.ax.w) >= 0.0) { T = 0.0; }
  // Planet als Schattenkugel
  let oc = x - B.schatten.xyz;
  let b = dot(oc, l);
  let disk = b * b - (dot(oc, oc) - B.schatten.w * B.schatten.w);
  if (disk > 0.0 && -b + sqrt(disk) > 0.0 && B.schatten.w > 0.0) { T = 0.0; }
  textureStore(licht_aus, vec3i(id), vec4f(T, 0.0, 0.0, 0.0));
}
