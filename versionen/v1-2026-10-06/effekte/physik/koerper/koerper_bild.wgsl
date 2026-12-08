// Körper: Oberfläche zeichnen – für jeden Körper aus koerper_feld.wgsl gleich.
// Reflexion: Lambert + weiche Eigenschatten (Kugelverfolgung Richtung Licht, Quilez 2010 Penumbra-Schätzer).
// Eigenleuchten (Kirchhoff): L = ε · B(T)  mit B aus der Planck-Tabelle → die Narbe glüht physikalisch richtig
// nach: weiß-gelb beim Schneiden, dann orange, dunkelrot, aus (Abkühlung über Strahlung und Leitung).
// Schlacke (einmal geschmolzen) bleibt dunkel und glasig.
#include "koerper_feld.wgsl"
#include "../../licht/planck_lesen.wgsl"

struct KoerperTreffer { t: f32, x0: vec3f, n: vec3f, f: vec4f };

fn koerper_schatten(K: Koerper, tex: texture_3d<f32>, smp: sampler, x: vec3f, l: vec3f) -> f32 {
  var s = 1.0;
  var t = 2.0 * K.vol.mitte.w;
  for (var i = 0; i < 40; i++) {
    let d = koerper_probe(K, tex, smp, x + l * t).r;
    s = min(s, 10.0 * d / t);
    if (s < 0.01 || d > 2.0 * K.vol.ax.w) { break; }
    t += clamp(d, K.vol.mitte.w, 0.2 * K.vol.ax.w);
  }
  return clamp(s, 0.0, 1.0);
}

// Gesteinsfarbe aus der Ruhelage (bleibt am Material „kleben“, auch wenn sich die Teile bewegen).
// Weiches Wertrauschen in drei Oktaven (statt Zellblöcken): großflächige Maria-Tönung, mittlere Flecken, feines Korn.
fn gs_hash(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453); }
fn gs_rausch(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  var s = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1));
    let w = mix(1.0 - u, u, o);
    s += gs_hash(i + o) * w.x * w.y * w.z;
  }
  return s;
}
fn gestein_albedo(x0: vec3f, R: f32) -> vec3f {
  let p = x0 / R;
  let gross = gs_rausch(p * 2.2 + 3.1);
  let mittel = gs_rausch(p * 7.0);
  let fein = gs_rausch(p * 26.0);
  let ton = 0.62 + 0.55 * (gross - 0.5) + 0.28 * (mittel - 0.5) + 0.14 * (fein - 0.5);
  return mix(vec3f(0.44, 0.40, 0.35), vec3f(0.36, 0.34, 0.33), smoothstep(0.35, 0.7, gross)) * ton * 1.5;
}

fn koerper_farbe(K: Koerper, tex: texture_3d<f32>, smp: sampler, planck: texture_1d<f32>,
                 x: vec3f, rd: vec3f, sonne: vec4f, gluehen: f32, tint: vec3f, ps: vec4f, psFarbe: vec3f) -> vec3f {
  let n = koerper_normale(K, tex, smp, x);
  // Temperatur knapp unter der Oberfläche lesen (dort liegt das Material, nicht die Gasgrenze)
  let f = koerper_probe(K, tex, smp, x - n * 0.7 * K.vol.mitte.w);
  // Ruhelage für die Textur: Teil mit kleinstem Abstand
  var x0 = x;
  var best = 1e9;
  for (var i = 0; i < 2; i++) {
    if (K.teil[i].c.w < 0.5) { continue; }
    let d = teil_probe(K, K.teil[i], tex, smp, x).r;
    if (d < best) { best = d; x0 = teil_ruhelage(K.teil[i], x) - K.vol.mitte.xyz; }
  }
  var alb = gestein_albedo(x0, K.mat3.w) * tint;
  alb = mix(alb, vec3f(0.06, 0.05, 0.05), f.a * 0.85);
  let ndl = max(dot(n, sonne.xyz), 0.0);
  let sch = select(1.0, koerper_schatten(K, tex, smp, x + n * K.vol.mitte.w, sonne.xyz), ndl > 0.0);
  // Planetenschein: vom Planeten zurückgeworfenes Licht (Richtung ps.xyz, Stärke ps.w relativ zur Sonne), weich über die Halbkugel
  let psl = psFarbe * ps.w * sonne.w * (0.15 + 0.85 * max(dot(n, ps.xyz), 0.0));
  var c = alb * sonne.w * ndl * sch + alb * 0.015 + alb * psl;
  // glasige Schlacke: Spiegelanteil nach Schlick (n = 1.5 → F0 = 0.04)
  let hv = normalize(sonne.xyz - rd);
  let F = 0.04 + 0.96 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
  c += f.a * F * pow(max(dot(n, hv), 0.0), 80.0) * sonne.w * sch;
  // Eigenleuchten ε B(T), ε ≈ 0.9 für Gestein/Schmelze
  c += 0.9 * planck_rgb(planck, f.g) * gluehen;
  return c;
}
