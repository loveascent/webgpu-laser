// Wand: Wärme und Abtrag auf der Oberfläche (2D-Feld über x, y).
// Energiebilanz je Flächenstück (Schichtdicke δ):
//   ∂T/∂t = q/(ρcδ) + D ∇²T − εσ(T⁴ − T_u⁴)/(ρcδ)
// Abtrag oberhalb T_v: Δd = (T − T_v) · c/L, T ← T_v  (Verdampfungswärme L frisst die überschüssige Energie)
// Ergebnis: Tiefe d, Temperatur T, Abtragrate ḋ, Schmelzgrad (Schlacke bleibt dunkel).
#include "laser.wgsl"

@group(0) @binding(0) var<uniform> W: Wand;
@group(0) @binding(1) var<uniform> L: Laser;
@group(0) @binding(2) var ein: texture_2d<f32>;
@group(0) @binding(3) var aus: texture_storage_2d<rgba32float, write>;
@group(0) @binding(4) var anzeige: texture_storage_2d<rgba16float, write>;

fn ld(c: vec2i) -> vec4f {
  let n = i32(W.feld.w);
  return textureLoad(ein, clamp(c, vec2i(0), vec2i(n - 1)), 0);
}

@compute @workgroup_size(8, 8)
fn schritt(@builtin(global_invocation_id) id: vec3u) {
  let n = u32(W.feld.w);
  if (id.x >= n || id.y >= n) { return; }
  let c = vec2i(id.xy);
  let h = W.feld.z / W.feld.w;
  let dt = W.mat2.w;
  let Tu = W.mat2.y;
  var s = ld(c);   // Tiefe, T, Rate, Schmelzgrad
  let xp = ld(c + vec2i(1, 0)); let xm = ld(c - vec2i(1, 0));
  let yp = ld(c + vec2i(0, 1)); let ym = ld(c - vec2i(0, 1));

  // Oberflächennormale aus dem Tiefengradienten
  let nrm = normalize(vec3f((xp.r - xm.r) / (2.0 * h), (yp.r - ym.r) / (2.0 * h), 1.0));
  let xy = wand_welt(W, (vec2f(id.xy) + 0.5) / W.feld.w);
  let I = strahl_I(L, vec3f(xy, -s.r)).x;
  let q = W.mat2.x * I * max(dot(nrm, -L.richtung.xyz), 0.0);

  var T = s.g + W.mat2.z * q * dt;
  T += min(W.mat.z * dt / (h * h), 0.24) * (xp.g + xm.g + yp.g + ym.g - 4.0 * s.g);
  let T4 = T * T * T * T - Tu * Tu * Tu * Tu;
  T = max(T - W.mat.w * 1e-9 * T4 * dt, min(T, Tu));

  var rate = s.b * exp(-dt * 8.0);
  var tiefe = s.r;
  if (T > W.mat.x) {
    let dd = min((T - W.mat.x) * W.mat.y, W.mat3.y - tiefe);
    tiefe += max(dd, 0.0);
    rate = max(rate, max(dd, 0.0) / dt);
    T = W.mat.x;
  }
  let schmelz = max(s.a, smoothstep(W.mat3.x - 150.0, W.mat3.x + 150.0, T));
  let o = vec4f(tiefe, T, rate, schmelz);
  textureStore(aus, c, o);
  textureStore(anzeige, c, o);
}

@compute @workgroup_size(8, 8)
fn leeren(@builtin(global_invocation_id) id: vec3u) {
  let n = u32(W.feld.w);
  if (id.x >= n || id.y >= n) { return; }
  let o = vec4f(0.0, W.mat2.y, 0.0, 0.0);
  textureStore(aus, vec2i(id.xy), o);
  textureStore(anzeige, vec2i(id.xy), o);
}
