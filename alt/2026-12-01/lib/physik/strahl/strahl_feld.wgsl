// Strahl: Energiefeld eines gebündelten Strahls – unabhängig davon, wer ihn aussendet (Todesstern, Laser, Turm …).
// Gauß-Strahl (Siegman, „Lasers“, Kap. 17):
//   w(z) = w₀ √(1 + ((z − z_T)/z_R)²),   I(r, z) = 2P / (π w²) · exp(−2 r² / w²)
// Abschwächung im Medium (Beer-Lambert), exponentielle Atmosphäre κ(h) = κ₀ e^(−h/H):
//   τ(h) = ∫ κ ds = κ(h) · H / μ   (μ = Kosinus Strahl ↔ Lotrichtung, ebene Schichtung)
//   I(h) = I_frei · e^(−τ),   deponierte Leistung je Volumen q = κ(h) · I(h)
//   → Maximum bei τ = 1: die Chapman-Schicht (Chapman 1931). Dort heizt der Strahl am stärksten.
// Hinter dem Treffpunkt auf festem Grund: e^(−s/δ) mit Eindringtiefe δ.

struct Strahl {
  quelle: vec4f,    // Ursprung (Welt), w = aktiv
  richtung: vec4f,  // Einheitsvektor, w = Leistung P
  form: vec4f,      // w₀ [Welt], z_R [Welt], z_T Taillenabstand [Welt], Zeit [s]
  medium: vec4f,    // Planetenmitte, w = κ₀ am Bezugsradius [1/Welt]
  medium2: vec4f,   // Bezugsradius R, Skalenhöhe H, Obergrenze R_oben, vorhanden (0/1)
  farbe: vec4f,     // Darstellungsfarbe rgb, Helligkeit
};

// Vom Treffer-Rechner geschrieben (GPU), von allen Verbrauchern gelesen – kein Rücklesen zur CPU nötig.
struct Treffer {
  pos: vec4f,      // Treffpunkt (Welt), w = t entlang der Achse
  normale: vec4f,  // Oberflächennormale, w = Art (0 nichts, 1 fester Körper, 2 Medium)
  info: vec4f,     // t Eintritt ins Medium, t bei τ = 1, Abtragrate am Treffpunkt, -
};

fn strahl_radius(S: Strahl, z: f32) -> f32 {
  let u = (z - S.form.z) / S.form.y;
  return S.form.x * sqrt(1.0 + u * u);
}

fn medium_kappa(S: Strahl, x: vec3f) -> f32 {
  if (S.medium2.w < 0.5) { return 0.0; }
  let r = length(x - S.medium.xyz);
  if (r > S.medium2.z) { return 0.0; }
  return S.medium.w * exp(-(r - S.medium2.x) / S.medium2.y);
}

fn medium_tau(S: Strahl, x: vec3f) -> f32 {
  let k = medium_kappa(S, x);
  if (k <= 0.0) { return 0.0; }
  let mu = max(abs(dot(S.richtung.xyz, normalize(x - S.medium.xyz))), 0.08);
  return k * S.medium2.y / mu;
}

// (Intensität ohne Festkörper-Abschattung, z entlang der Achse, r Abstand zur Achse, Medium-Transmission)
fn strahl_feld(S: Strahl, x: vec3f) -> vec4f {
  if (S.quelle.w < 0.5) { return vec4f(0.0); }
  let d = x - S.quelle.xyz;
  let z = dot(d, S.richtung.xyz);
  if (z < 0.0) { return vec4f(0.0, z, 1e9, 0.0); }
  let r = length(d - z * S.richtung.xyz);
  let w = strahl_radius(S, z);
  let tr = exp(-medium_tau(S, x));
  let I = 2.0 * S.richtung.w / (3.14159265 * w * w) * exp(-2.0 * r * r / (w * w));
  return vec4f(I * tr, z, r, tr);
}

// Intensität mit Abschattung durch den Treffpunkt auf festem Grund (Eindringtiefe δ)
fn strahl_intensitaet(S: Strahl, T: Treffer, x: vec3f, delta: f32) -> f32 {
  let f = strahl_feld(S, x);
  if (T.normale.w > 0.5 && T.normale.w < 1.5) {
    let s = f.y - T.pos.w;
    if (s > 0.0) { return f.x * exp(-s / max(delta, 1e-6)); }
  }
  return f.x;
}
