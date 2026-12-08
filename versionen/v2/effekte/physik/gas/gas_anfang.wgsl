// Gas-Löser: Anfangszustand. Ruhende, geschichtete Atmosphäre T_a(z); optional eine Wolkendecke
// zwischen z_unten und z_oben (Kondensat), darüber/darunter Dampf an der Sättigungsgrenze.
#include "gas_gemeinsam.wgsl"

struct Anfang {
  wolke: vec4f,   // z_unten [Zellen], z_oben [Zellen], Dichte, Dampf-Anteil der Sättigung
};
@group(0) @binding(0) var<uniform> P: GasP;
@group(0) @binding(1) var<uniform> A: Anfang;
@group(0) @binding(2) var skal_aus: texture_storage_3d<rgba16float, write>;
@group(0) @binding(3) var vel_aus: texture_storage_3d<rgba16float, write>;

fn hash(p: vec3u) -> f32 {
  var h = (p.x * 73856093u) ^ (p.y * 19349663u) ^ (p.z * 83492791u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32(h & 0xffffu) / 65535.0;
}

@compute @workgroup_size(4, 4, 4)
fn anfang(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let ob = oben_bei(P, vec3f(id) + 0.5);
  let T = T_umgebung(P, ob.w);
  let rand = smoothstep(A.wolke.x - 2.0, A.wolke.x + 2.0, ob.w) * (1.0 - smoothstep(A.wolke.y - 3.0, A.wolke.y + 3.0, ob.w));
  let wolke = A.wolke.z * rand * (0.75 + 0.5 * hash(id));
  let dampf = A.wolke.w * q_saettigung(P, T);
  textureStore(skal_aus, vec3i(id), vec4f(wolke, T, dampf, 0.0));
  textureStore(vel_aus, vec3i(id), vec4f(0.0));
}
