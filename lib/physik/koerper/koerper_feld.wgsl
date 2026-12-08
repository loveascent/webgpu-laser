// Körper: Abfragen eines festen Körpers aus beliebigen Shadern (Strahl, Kopplung, Funken, Darstellung).
// Der Körper lebt in seinem Ruhegitter (Volumen in Ausgangslage). Nach einem Bruch besteht er aus bis zu
// zwei starren Teilen; jedes Teil ist das Ruhegitter ∩ Halbraum, bewegt mit eigener Lage (Schwerpunkt + Drehung).
//   Welt → Ruhelage:  x₀ = c₀ + M (x − c)        (M = Drehung Welt → Ruhelage)
// Feld: r = Abstand φ [Welt] (> 0 außen), g = Temperatur [K], b = Abtragrate [Welt/s], a = Schmelzgrad.
#include "../../kern/raum.wgsl"

struct Teil {
  c: vec4f,    // Schwerpunkt in der Welt, w = aktiv (0/1)
  c0: vec4f,   // Schwerpunkt in Ruhelage, w = Seite (+1/−1) bezüglich der Bruchebene, 0 = ganzer Körper
  m0: vec4f,   // Zeilen von M
  m1: vec4f,
  m2: vec4f,
};
struct Koerper {
  vol: Volumen,
  teil: array<Teil, 2>,
  ebene: vec4f,  // Bruchebene in Ruhelage: n·x₀ = d
  mat: vec4f,    // T_verdampfen [K], Abtrag c/L [1/K], Wärmeleitung D [Welt²/s], Strahlungskühlung
  mat2: vec4f,   // Absorptionslänge δ [Welt], T_umgebung [K], Schmelztemperatur [K], vorhanden (0/1)
  mat3: vec4f,   // Absorptionsgrad/(ρc) [K·Welt³/Energie], dt [s], Zeit [s], Radius
  mat4: vec4f,   // Dicke der abstrahlenden Haut [Welt], -, -, -
};

fn teil_ruhelage(t: Teil, x: vec3f) -> vec3f {
  let d = x - t.c.xyz;
  return t.c0.xyz + vec3f(dot(t.m0.xyz, d), dot(t.m1.xyz, d), dot(t.m2.xyz, d));
}

// Feldwert eines Teils an Weltposition x
fn teil_probe(K: Koerper, t: Teil, tex: texture_3d<f32>, smp: sampler, x: vec3f) -> vec4f {
  let x0 = teil_ruhelage(t, x);
  let z = welt_zu_zelle(K.vol, x0);
  let n = vec3f(K.vol.n.xyz);
  let zk = clamp(z, vec3f(0.5), n - 0.5);
  var f = textureSampleLevel(tex, smp, zk / n, 0.0);
  f.r += length(z - zk) * K.vol.mitte.w;   // außerhalb des Gitters: Abstand zum Rand dazu
  if (t.c0.w != 0.0) {
    let dp = t.c0.w * (dot(K.ebene.xyz, x0) - K.ebene.w);
    f.r = max(f.r, -dp);
  }
  return f;
}

// Vereinigung aller aktiven Teile: (φ, T, Abtragrate, Schmelzgrad) des nächsten Teils
fn koerper_probe(K: Koerper, tex: texture_3d<f32>, smp: sampler, x: vec3f) -> vec4f {
  var best = vec4f(1e6, K.mat2.y, 0.0, 0.0);
  if (K.mat2.w < 0.5) { return best; }
  for (var i = 0; i < 2; i++) {
    let t = K.teil[i];
    if (t.c.w < 0.5) { continue; }
    let f = teil_probe(K, t, tex, smp, x);
    if (f.r < best.r) { best = f; }
  }
  return best;
}

fn koerper_normale(K: Koerper, tex: texture_3d<f32>, smp: sampler, x: vec3f) -> vec3f {
  let e = K.vol.mitte.w;
  let dx = koerper_probe(K, tex, smp, x + vec3f(e, 0.0, 0.0)).r - koerper_probe(K, tex, smp, x - vec3f(e, 0.0, 0.0)).r;
  let dy = koerper_probe(K, tex, smp, x + vec3f(0.0, e, 0.0)).r - koerper_probe(K, tex, smp, x - vec3f(0.0, e, 0.0)).r;
  let dz = koerper_probe(K, tex, smp, x + vec3f(0.0, 0.0, e)).r - koerper_probe(K, tex, smp, x - vec3f(0.0, 0.0, e)).r;
  return normalize(vec3f(dx, dy, dz) + vec3f(0.0, 1e-7, 0.0));
}

// Kugelverfolgung (Hart 1996, „Sphere Tracing“) entlang ro + t·rd, liefert t des Treffers oder −1
fn koerper_verfolgen(K: Koerper, tex: texture_3d<f32>, smp: sampler, ro: vec3f, rd: vec3f, tmax: f32) -> f32 {
  if (K.mat2.w < 0.5) { return -1.0; }
  // nur innerhalb der Hüllkugel des Ruhegitters (je Teil)
  let rh = length(vec3f(K.vol.ax.w, K.vol.ay.w, K.vol.az.w));
  var t0 = 1e9; var t1 = -1e9;
  for (var i = 0; i < 2; i++) {
    let tl = K.teil[i];
    if (tl.c.w < 0.5) { continue; }
    let oc = ro - tl.c.xyz;
    let r = rh + length(tl.c0.xyz - K.vol.mitte.xyz);
    let b = dot(oc, rd);
    let disk = b * b - (dot(oc, oc) - r * r);
    if (disk < 0.0) { continue; }
    let s = sqrt(disk);
    t0 = min(t0, -b - s); t1 = max(t1, -b + s);
  }
  if (t1 < 0.0 || t0 > tmax) { return -1.0; }
  var t = max(t0, 0.0);
  // Trefferschwelle nahe φ = 0: dieselbe Grenze wie „fest“ in Trennprüfung und Zielstrahl – sonst werden leere Zellen sichtbar
  let eps = 0.05 * K.vol.mitte.w;
  var tv = t; var dv = 0.0;
  for (var k = 0; k < 200; k++) {
    let d = koerper_probe(K, tex, smp, ro + t * rd).r;
    if (d < eps) {
      // Nulldurchgang zwischen den letzten beiden Proben linear nachführen (keine Stufen durch die Mindestschrittweite)
      if (d < 0.0 && dv > 0.0) { return tv + (t - tv) * dv / (dv - d); }
      return t;
    }
    tv = t; dv = d;
    t += max(d * 0.9, 0.25 * K.vol.mitte.w);
    if (t > min(t1, tmax)) { break; }
  }
  return -1.0;
}
