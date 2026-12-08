// Gas-Löser, Schritt 3: Volumenkräfte.
// Auftrieb (ideales Gas, veränderliche Dichte): a = g · [ (1 − T_a(z)/T) − α (Kondensat + Staub) ] · oben
//   → heißes Gas steigt, Partikellast zieht nach unten, in stabiler Schichtung (Γ_umg < Γ_ad) breitet
//     sich die Fahne in der Höhe neutralen Auftriebs pilzförmig aus.
// Wirbelverstärkung (Fedkiw, Stam, Jensen 2001, „Visual Simulation of Smoke“):
//   ω = ∇ × u,  N = ∇|ω| / |∇|ω||,  f = ε h (N × ω)  – gibt die am Gitter verlorene Kleinwirbel-Energie zurück.
#include "gas_gemeinsam.wgsl"

@group(0) @binding(0) var<uniform> P: GasP;
@group(0) @binding(1) var vel: texture_3d<f32>;
@group(0) @binding(2) var skal: texture_3d<f32>;
@group(0) @binding(3) var wirbel_ein: texture_3d<f32>;
@group(0) @binding(4) var rand: texture_3d<f32>;
@group(0) @binding(5) var wirbel_aus: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var vel_aus: texture_storage_3d<rgba16float, write>;

fn ld(t: texture_3d<f32>, c: vec3i) -> vec4f {
  return textureLoad(t, clamp(c, vec3i(0), vec3i(P.n.xyz) - 1), 0);
}

@compute @workgroup_size(4, 4, 4)
fn rotation(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let c = vec3i(id);
  let xp = ld(vel, c + vec3i(1, 0, 0)).xyz; let xm = ld(vel, c - vec3i(1, 0, 0)).xyz;
  let yp = ld(vel, c + vec3i(0, 1, 0)).xyz; let ym = ld(vel, c - vec3i(0, 1, 0)).xyz;
  let zp = ld(vel, c + vec3i(0, 0, 1)).xyz; let zm = ld(vel, c - vec3i(0, 0, 1)).xyz;
  let w = 0.5 * vec3f((yp.z - ym.z) - (zp.y - zm.y), (zp.x - zm.x) - (xp.z - xm.z), (xp.y - xm.y) - (yp.x - ym.x));
  textureStore(wirbel_aus, c, vec4f(w, length(w)));
}

@compute @workgroup_size(4, 4, 4)
fn kraefte(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let c = vec3i(id);
  let dt = P.zeit.x;
  if (textureLoad(rand, c, 0).r < 0.0) { textureStore(vel_aus, c, vec4f(0.0)); return; }
  var u = textureLoad(vel, c, 0).xyz;
  let s = textureLoad(skal, c, 0);
  let ob = oben_bei(P, vec3f(id) + 0.5);
  let Ta = T_umgebung(P, ob.w);

  // Auftrieb mit veränderlicher Dichte (ideales Gas, ρ ∝ 1/T): a = g (ρ_a − ρ)/ρ_a = g (1 − T_a/T).
  // Für kleine ΔT gleich Boussinesq (T − T_a)/T_a, für Feuergase aber nach oben durch g begrenzt –
  // Boussinesq allein gäbe bei 4500 K in 290 K Luft das 15-Fache von g.
  let b = (s.g - Ta) / max(s.g, 1.0) - P.umgebung.w * (s.r + s.a);
  u += dt * g_bei(P, ob.w) * clamp(b, -4.0, 1.0) * ob.xyz;

  // Wirbelverstärkung
  let om = textureLoad(wirbel_ein, c, 0);
  let gr = 0.5 * vec3f(ld(wirbel_ein, c + vec3i(1, 0, 0)).w - ld(wirbel_ein, c - vec3i(1, 0, 0)).w,
                       ld(wirbel_ein, c + vec3i(0, 1, 0)).w - ld(wirbel_ein, c - vec3i(0, 1, 0)).w,
                       ld(wirbel_ein, c + vec3i(0, 0, 1)).w - ld(wirbel_ein, c - vec3i(0, 0, 1)).w);
  let N = gr / max(length(gr), 1e-5);
  u += dt * P.wirbel.x * cross(N, om.xyz);

  textureStore(vel_aus, c, vec4f(sauber3(u, 6e4), 0.0));
}
