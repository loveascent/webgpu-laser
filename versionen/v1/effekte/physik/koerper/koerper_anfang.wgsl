// Körper: Anfangsform. Die Objektdatei (z. B. objekte/mond.wgsl) liefert fn form_sdf(p, groesse) -> f32,
// p relativ zur Gittermitte in Welteinheiten. Diese Datei wird hinter die Objektdatei gehängt.
#include "koerper_feld.wgsl"

@group(0) @binding(0) var<uniform> K: Koerper;
@group(0) @binding(4) var zaus: texture_storage_3d<rgba32float, write>;
@group(0) @binding(5) var anzeige: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn form(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= K.vol.n.xyz)) { return; }
  let x0 = zelle_zu_welt(K.vol, vec3f(id) + 0.5);
  let phi = form_sdf(x0 - K.vol.mitte.xyz, K.mat3.w);
  let o = vec4f(phi, K.mat2.y, 0.0, 0.0);
  textureStore(zaus, vec3i(id), o);
  textureStore(anzeige, vec3i(id), o);
}
