// Licht: optische Eigenschaften eines Gasvolumens (gemeinsam für Schatten- und Bildrechnung).
// Teilnehmende Medien (Strahlungstransport-Gleichung, Chandrasekhar 1950):
//   dL/ds = −σ_t L + σ_a B(T) + σ_s ∫ p(ω·ω') L_ein dω'
// σ_t = σ_K·Kondensat + σ_S·Staub (Extinktion), σ_s = σ_t · Albedo (Streuung), σ_a = σ_t − σ_s (Absorption).
// Kirchhoff: was absorbiert, strahlt bei T auch aus → heißer Ruß/Staub ist „Feuer“, kalter ist „Rauch“.
struct VolumenBild {
  sonne: vec4f,     // Richtung zur Sonne, Stärke
  kond: vec4f,      // Albedo Kondensat rgb, σ_K [1/Welt je Dichte]
  staub: vec4f,     // Albedo Staub rgb, σ_S
  emis: vec4f,      // σ Dampf-Emission, σ Gas-Emission, Planck-Skala, g (Henyey-Greenstein)
  rand: vec4f,      // Randausblendung [Zellen], Umgebungslicht, Tyndall (Strahl im Rauch), Treffpunkt-Licht
  schatten: vec4f,  // Schattenkugel Mitte, Radius (0 = keine)
};

// Weiches Ausblenden zum Gitterrand (u = normierte Gitterkoordinate, n = Zellen je Achse)
fn rand_maske(B: VolumenBild, u: vec3f, n: vec3f) -> f32 {
  let d = min(u, 1.0 - u) * n;
  let m = clamp(min(min(d.x, d.y), d.z) / max(B.rand.x, 1e-3), 0.0, 1.0);
  // zusätzlich kugelförmig ausblenden: die Würfelkanten des Gitters bleiben so nie als Kasten sichtbar
  let kugel = 1.0 - smoothstep(0.26, 0.5, length(u - vec3f(0.5)));
  return m * m * (3.0 - 2.0 * m) * kugel;
}

fn sigma_t(B: VolumenBild, s: vec4f, u: vec3f, n: vec3f) -> f32 {
  return (B.kond.w * s.r + B.staub.w * s.a) * rand_maske(B, u, n);
}

// Henyey-Greenstein-Phasenfunktion
fn phase_hg(c: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}
