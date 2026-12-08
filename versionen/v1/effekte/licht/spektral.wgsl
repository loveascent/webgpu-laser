// Licht: Spektrum → Farbe. CIE-1931-Normspektralwerte als Mehrkeulen-Gaußfit nach
//   Wyman, Sloan, Shirley (2013), „Simple Analytic Approximations to the CIE XYZ Color Matching Functions“, JCGT 2(2).
// XYZ → lineares sRGB (IEC 61966-2-1, D65).

fn keule(l: f32, mu: f32, s1: f32, s2: f32) -> f32 {
  let s = select(s2, s1, l < mu);
  let t = (l - mu) / s;
  return exp(-0.5 * t * t);
}

fn cie_xyz(l: f32) -> vec3f {  // l in nm
  let x = 1.056 * keule(l, 599.8, 37.9, 31.0) + 0.362 * keule(l, 442.0, 16.0, 26.7) - 0.065 * keule(l, 501.1, 20.4, 26.2);
  let y = 0.821 * keule(l, 568.8, 46.9, 40.5) + 0.286 * keule(l, 530.9, 16.3, 31.1);
  let z = 1.217 * keule(l, 437.0, 11.8, 36.0) + 0.681 * keule(l, 459.0, 26.0, 13.8);
  return vec3f(x, y, z);
}

fn xyz_zu_srgb(c: vec3f) -> vec3f {
  return vec3f( 3.2406 * c.x - 1.5372 * c.y - 0.4986 * c.z,
               -0.9689 * c.x + 1.8758 * c.y + 0.0415 * c.z,
                0.0557 * c.x - 0.2040 * c.y + 1.0570 * c.z);
}

// Farbe einer Spektrallinie λ (monochromatischer Laser). Spektralfarben liegen außerhalb des sRGB-Gamuts:
// negative Anteile abschneiden (gesättigt bleiben), dann auf die Leuchtdichte ȳ(λ) zurückskalieren
// (Rec. 709-Gewichte), damit V(λ) – die Augenempfindlichkeit – erhalten bleibt.
fn linie_rgb(l: f32) -> vec3f {
  let xyz = cie_xyz(l);
  let rgb = max(xyz_zu_srgb(xyz), vec3f(0.0));
  let Y = dot(rgb, vec3f(0.2126, 0.7152, 0.0722));
  return rgb * xyz.y / max(Y, 1e-6);
}
