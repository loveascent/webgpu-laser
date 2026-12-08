// Objekt: Gasplanet-Aussehen (Beispiel-Ziel). Zonale Bänder u(φ) wie bei Jupiter, mit verwirbeltem Rauschen
// (Domain Warping nach Quilez) gegen die Bandkanten. Für das Original-Aussehen kann später die Fluid-Gas-Planet-
// Textur eingesetzt werden; die Effekte hängen nicht davon ab.

fn gp_hash(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453); }
fn gp_rausch(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  var s = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1));
    let w = mix(1.0 - u, u, o);
    s += gp_hash(i + o) * w.x * w.y * w.z;
  }
  return s;
}
fn gp_fbm(p: vec3f) -> f32 {
  var s = 0.0; var a = 0.5; var q = p;
  for (var i = 0; i < 5; i++) { s += a * gp_rausch(q); q = q * 2.03 + 7.1; a *= 0.5; }
  return s;
}

// n: Oberflächennormale im Planetensystem (y = Drehachse), t: Zeit
fn gasplanet_albedo(n: vec3f, t: f32) -> vec3f {
  let w1 = vec3f(gp_fbm(n * 3.0 + vec3f(0.0, 0.0, t * 0.01)), gp_fbm(n * 3.0 + 5.2), gp_fbm(n * 3.0 + 9.7));
  let q = n + 0.12 * (w1 - 0.5);
  let breite = q.y * 9.0 + 0.6 * gp_fbm(q * 6.0);
  let band = 0.5 + 0.5 * sin(breite * 3.14159);
  let hell = vec3f(0.93, 0.86, 0.74);
  let dunkel = vec3f(0.66, 0.45, 0.30);
  var c = mix(dunkel, hell, smoothstep(0.25, 0.75, band));
  c *= 0.85 + 0.3 * gp_fbm(q * 18.0);
  return c;
}
