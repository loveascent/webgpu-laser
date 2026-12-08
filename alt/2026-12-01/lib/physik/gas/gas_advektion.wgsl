// Gas-Löser, Schritt 2: Advektion ∂φ/∂t + (u·∇)φ = 0 für Geschwindigkeit und Skalare gemeinsam.
// Verfahren: MacCormack nach Selle, Fedkiw, Kim, Liu, Rossignac (2008), „An Unconditionally Stable
// MacCormack Method“: φ̂ = A(φⁿ), φ̃ = A⁻¹(φ̂), φⁿ⁺¹ = φ̂ + ½(φⁿ − φ̃), begrenzt auf die Werte der
// 8 Nachbarn am Rückverfolgungspunkt (sonst Rückfall auf semi-Lagrange). Rückverfolgung mit RK2.
#include "gas_gemeinsam.wgsl"

@group(0) @binding(0) var<uniform> P: GasP;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var vel: texture_3d<f32>;       // uⁿ (Transportgeschwindigkeit)
@group(0) @binding(3) var skal_alt: texture_3d<f32>;  // φⁿ Skalare
@group(0) @binding(4) var vel_alt: texture_3d<f32>;   // φⁿ Geschwindigkeit
@group(0) @binding(5) var skal_hut: texture_3d<f32>;  // φ̂ (nur Korrektur)
@group(0) @binding(6) var vel_hut: texture_3d<f32>;
@group(0) @binding(7) var rand: texture_3d<f32>;
@group(0) @binding(8) var skal_aus: texture_storage_3d<rgba16float, write>;
@group(0) @binding(9) var vel_aus: texture_storage_3d<rgba16float, write>;

fn uvw(p: vec3f) -> vec3f { return p / vec3f(P.n.xyz); }
fn u_bei(p: vec3f) -> vec3f { return textureSampleLevel(vel, lin, uvw(p), 0.0).xyz; }

// RK2-Bahn ohne Begrenzung: x(t − dt) bzw. x(t + dt) bei Vorzeichen s
fn bahn_frei(p: vec3f, s: f32) -> vec3f {
  let dt = P.zeit.x * s;
  let mitte = p - 0.5 * dt * u_bei(p);
  return p - dt * u_bei(mitte);
}
fn bahn(p: vec3f, s: f32) -> vec3f { return clamp(bahn_frei(p, s), vec3f(0.5), vec3f(P.n.xyz) - 0.5); }

// Offener Rand: Was von außerhalb hereinströmt, ist ruhende Umgebungsluft (kein Rauch, T = T_a(z)).
// Ohne das liest die Advektion immer wieder die Randzellen ein und Rauch staut sich am Gitterrand zu einem Block.
fn draussen(q: vec3f) -> bool { return any(q < vec3f(0.0)) || any(q > vec3f(P.n.xyz)); }
fn umgebung_bei(q: vec3f) -> vec4f { return vec4f(0.0, T_umgebung(P, oben_bei(P, q).w), 0.0, 0.0); }

@compute @workgroup_size(4, 4, 4)
fn vorwaerts(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let c = vec3i(id);
  let p = vec3f(id) + 0.5;
  let q = bahn_frei(p, 1.0);
  let x = uvw(clamp(q, vec3f(0.5), vec3f(P.n.xyz) - 0.5));
  textureStore(skal_aus, c, sauber4(select(textureSampleLevel(skal_alt, lin, x, 0.0), umgebung_bei(q), draussen(q)), 6e4));
  textureStore(vel_aus, c, sauber4(textureSampleLevel(vel_alt, lin, x, 0.0), 6e4));
}

@compute @workgroup_size(4, 4, 4)
fn korrektur(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let c = vec3i(id);
  if (textureLoad(rand, c, 0).r < 0.0) {
    textureStore(skal_aus, c, textureLoad(skal_alt, c, 0));
    textureStore(vel_aus, c, vec4f(0.0));
    return;
  }
  let p = vec3f(id) + 0.5;
  let sh = textureLoad(skal_hut, c, 0);
  let vh = textureLoad(vel_hut, c, 0);
  // φ̃: φ̂ vorwärts zurück an den Ausgangspunkt getragen
  let xf = uvw(bahn(p, -1.0));
  let st = textureSampleLevel(skal_hut, lin, xf, 0.0);
  let vt = textureSampleLevel(vel_hut, lin, xf, 0.0);
  var s = sh + 0.5 * (textureLoad(skal_alt, c, 0) - st);
  var v = vh + 0.5 * (textureLoad(vel_alt, c, 0) - vt);

  // Begrenzer: Extremwerte der 8 Zellen um den Rückverfolgungspunkt
  let b = bahn(p, 1.0) - 0.5;
  let b0 = vec3i(floor(b));
  var smin = vec4f(1e9); var smax = vec4f(-1e9);
  var vmin = vec4f(1e9); var vmax = vec4f(-1e9);
  for (var k = 0; k < 8; k++) {
    let q = clamp(b0 + vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1), vec3i(0), vec3i(P.n.xyz) - 1);
    let a = textureLoad(skal_alt, q, 0);
    let w = textureLoad(vel_alt, q, 0);
    smin = min(smin, a); smax = max(smax, a);
    vmin = min(vmin, w); vmax = max(vmax, w);
  }
  s = select(s, sh, (s < smin) | (s > smax));
  v = select(v, vh, (v < vmin) | (v > vmax));
  if (draussen(bahn_frei(p, 1.0))) { s = sh; }   // Zustrom von außen: keine Korrektur, φ̂ ist schon Umgebung
  textureStore(skal_aus, c, sauber4(max(s, vec4f(0.0, 3.0, 0.0, 0.0)), 6e4));
  textureStore(vel_aus, c, vec4f(sauber3(v.xyz, 6e4), 0.0));
}
