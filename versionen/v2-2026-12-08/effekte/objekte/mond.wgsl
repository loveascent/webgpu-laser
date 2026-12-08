// Objekt: Gesteinsmond als Abstandsfeld. Kugel + Einschlagkrater (Profil nach Melosh, „Impact Cratering“,
// einfache Krater: Schüssel mit Tiefe ≈ 0.2 D und Randwall, der nach außen ~ (r/R)⁻³ abfällt) + feines Rauschen.
// Nur Beispiel-Form: jede andere Objektdatei mit fn form_sdf(p, groesse) funktioniert genauso.

fn mond_hash3(i: f32) -> vec3f {
  let p = vec3f(i * 12.9898, i * 78.233, i * 37.719);
  return fract(sin(p) * 43758.5453) * 2.0 - 1.0;
}

fn mond_rausch(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  var s = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1));
    let q = i + o;
    let h = fract(sin(dot(q, vec3f(127.1, 311.7, 74.7))) * 43758.5453);
    let w = mix(1.0 - u, u, o);
    s += h * w.x * w.y * w.z;
  }
  return s;
}

fn form_sdf(p: vec3f, R: f32) -> f32 {
  let r = length(p);
  let n = p / max(r, 1e-6);
  var hoehe = 0.0;
  for (var i = 0; i < 28; i++) {
    let m = normalize(mond_hash3(f32(i) + 1.0) + vec3f(1e-4));
    let groesse = R * mix(0.08, 0.32, pow(fract(f32(i) * 0.618034), 2.2));
    let d = acos(clamp(dot(n, m), -1.0, 1.0)) * R / groesse;   // Abstand in Kraterradien
    // innen: Schüssel −0.22(1 − d²) mit zum Rand ansteigendem Wall 0.06 d⁴; außen: Auswurfdecke 0.06 d⁻³ (stetig bei d = 1)
    let innen = -0.22 * (1.0 - d * d) + 0.06 * d * d * d * d;
    let aussen = 0.06 / (d * d * d);
    hoehe += groesse * select(aussen, innen, d < 1.0);
  }
  hoehe += R * 0.012 * (mond_rausch(p * 6.0 / R) + 0.5 * mond_rausch(p * 13.0 / R) - 0.75);
  return (r - R - hoehe) * 0.85;
}
