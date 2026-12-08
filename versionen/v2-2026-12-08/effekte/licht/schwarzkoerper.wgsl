// Licht: Schwarzkörperstrahlung → lineares sRGB in absoluter Leuchtdichte (cd/m²).
// Planck: B(λ,T) = 2hc² / λ⁵ · 1 / (exp(hc/(λkT)) − 1)
// Augenempfindlichkeit: CIE-1931-Normspektralwerte als Mehrkeulen-Gaußfit nach
//   Wyman, Sloan, Shirley (2013), „Simple Analytic Approximations to the CIE XYZ Color Matching Functions“, JCGT 2(2).
// XYZ = 683 lm/W · ∫ B(λ,T) · (x̄, ȳ, z̄) dλ,  dann XYZ → lineares sRGB (IEC 61966-2-1, D65).
// Ergebnis: Draper-Punkt (~800 K erstes Rotglühen), Gelb bei ~2500 K, Weiß bei ~6500 K – ohne handgemachte Farbrampe.
// Die Tabelle (T = 0 … T_MAX) wird einmal berechnet; planck_rgb() liest linear interpoliert.

const T_MAX: f32 = 16000.0;

#include "spektral.wgsl"

// Spektrale Strahldichte [W / (m² · sr · m)]
fn planck(l_m: f32, T: f32) -> f32 {
  let c1 = 1.191042972e-16;  // 2hc²
  let c2 = 1.438776877e-2;   // hc/k [m·K]
  let l5 = l_m * l_m * l_m * l_m * l_m;
  return c1 / (l5 * (exp(min(c2 / (l_m * T), 80.0)) - 1.0));
}

@group(0) @binding(0) var tabelle_aus: texture_storage_1d<rgba32float, write>;

@compute @workgroup_size(64)
fn tabelle(@builtin(global_invocation_id) id: vec3u) {
  let n = textureDimensions(tabelle_aus);
  if (id.x >= n) { return; }
  let T = max(T_MAX * f32(id.x) / f32(n - 1u), 1.0);
  var xyz = vec3f(0.0);
  let schritt = 5.0;
  for (var l = 360.0; l <= 830.0; l += schritt) {
    xyz += planck(l * 1e-9, T) * cie_xyz(l);
  }
  xyz *= 683.0 * schritt * 1e-9;
  // Gamut-Rand: negative Anteile (gesättigtes Rot unter ~1500 K) auf 0, Leuchtdichte Y bleibt im Alpha
  textureStore(tabelle_aus, id.x, vec4f(max(xyz_zu_srgb(xyz), vec3f(0.0)), xyz.y));
}
