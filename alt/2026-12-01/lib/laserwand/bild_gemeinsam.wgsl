// Bild-Parameter der Laser-Wand-Szene (Schatten- und Bildshader).
// Rauch als teilnehmendes Medium: σ_t = σ_K·Kondensat + σ_S·Staub, Albedo je Art, Kirchhoff-Emission σ_a·B(T).
struct Bild {
  sonne: vec4f,   // Richtung zur Sonne, Stärke
  kond: vec4f,    // Albedo Kondensat (Rauch), σ_K
  staub: vec4f,   // Albedo Staub, σ_S
  emis: vec4f,    // σ Dampf-Glühen, Planck-Skala (S_CD · Glut), g (Henyey-Greenstein), Himmelslicht
  div: vec4f,     // Randausblendung [Zellen], Schrittweite [Zellen], eingebettet (0/1), Belichtung
};

// Weich ausblenden an den offenen Gitterrändern (links/rechts, oben, vorn); Wand und Boden sind feste Ränder.
fn rand_maske(B: Bild, u: vec3f, n: vec3f) -> f32 {
  let d = vec3f(min(u.x, 1.0 - u.x), 1.0 - u.y, 1.0 - u.z) * n;
  let k = clamp(min(min(d.x, d.y), d.z) / max(B.div.x, 1e-3), 0.0, 1.0);
  return k * k * (3.0 - 2.0 * k);
}

fn phase_hg(c: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}
