// Laser + Wand: gemeinsame Daten und Strahlphysik für alle Shader dieser Szene.
// Gauß-Strahl (Siegman, „Lasers“, Kap. 17), Strahlqualität M² (ISO 11146):
//   z_R = π w₀² / (M² λ),   w(z) = w₀ √(1 + ((z − z_T)/z_R)²),   θ = M² λ / (π w₀)
//   I(r, z) = 2P / (π w(z)²) · exp(−2 r² / w(z)²)
// Wand z = −d(x, y) (Tiefe d wird abgetragen), Normale n ∝ (∂d/∂x, ∂d/∂y, 1).
// Aufgenommene Flächenleistung: q = A · I · max(n·(−s), 0)   (s = Strahlrichtung; schräger Einfall verteilt
// die Leistung auf eine größere Ellipse → von selbst flacher, breiter Schnitt an Flanken).

#include "../licht/spektral.wgsl"

// Photometrischer Maßstab der Szene: 1 Bildeinheit = 1/S_CD cd/m². Sonne 100 000 lx auf Lambert-Fläche
// → E/π ≈ 31 800 cd/m² ≈ 0.9 Einheiten. Laser: Strahldichte [W/(m²·sr)] · 683 lm/W · V(λ).
const S_CD: f32 = 2.8e-5;
const K_LUX: f32 = 683.0 * S_CD;

struct Laser {
  quelle: vec4f,    // Ursprung, w = an (0/1)
  richtung: vec4f,  // Einheitsvektor, w = Leistung P
  form: vec4f,      // w₀, z_R, z_T (Abstand Taille), Zeit
  farbe: vec4f,     // frei, w = Wellenlänge λ [nm] (Farbe: laser_rgb)
  luft: vec4f,      // σ_Luft Dunst [1/m], Rückstreuanteil (1 − A), Strahlende t (Wand), -
};

struct Wand {
  feld: vec4f,      // x_min, y_min, Kantenlänge, Texel je Achse
  mat: vec4f,       // T_verdampfen [K], Abtrag c/L [Welt/K], Wärmeleitung D [Welt²/s], Strahlungskühlung
  mat2: vec4f,      // Absorptionsgrad A, T_umgebung [K], Heizung 1/(ρ c δ), dt [s]
  mat3: vec4f,      // T_schmelz [K], max. Tiefe [Welt], Boden y, -
};

fn strahl_w(L: Laser, z: f32) -> f32 {
  let u = (z - L.form.z) / L.form.y;
  return L.form.x * sqrt(1.0 + u * u);
}

// (I, z entlang Achse, r Abstand zur Achse)
fn strahl_I(L: Laser, x: vec3f) -> vec3f {
  if (L.quelle.w < 0.5) { return vec3f(0.0, -1.0, 1e9); }
  let d = x - L.quelle.xyz;
  let z = dot(d, L.richtung.xyz);
  if (z < 0.0 || z > L.luft.z + 0.02) { return vec3f(0.0, z, 1e9); }
  let r = length(d - z * L.richtung.xyz);
  let w = strahl_w(L, z);
  return vec3f(2.0 * L.richtung.w / (3.14159265 * w * w) * exp(-2.0 * r * r / (w * w)), z, r);
}

fn wand_uv(W: Wand, x: vec2f) -> vec2f { return (x - W.feld.xy) / W.feld.z; }
fn wand_welt(W: Wand, uv: vec2f) -> vec2f { return W.feld.xy + uv * W.feld.z; }

// Farbe des Lasers aus seiner Wellenlänge; Leuchtdichte = ȳ(λ) (Augenempfindlichkeit V(λ)) je Leistungseinheit
fn laser_rgb(L: Laser) -> vec3f { return linie_rgb(L.farbe.w); }
