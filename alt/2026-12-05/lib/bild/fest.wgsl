// Feste Gegenstände der Karte (schneidbare Körper, Todesstern): je Gegenstand ein Vollbild-Durchgang mit gemeinsamem Tiefenpuffer.
// Ausgabe: Farbe (linear, HDR), Abstand entlang des Sichtstrahls (daran enden Strahl, Rauch und verdeckte Effekte) und Tiefe.
#include "../kern/kamera.wgsl"
#include "../physik/koerper/koerper_bild.wgsl"
#include "../objekte/todesstern.wgsl"

struct Fest {
  sonne: vec4f,    // Richtung zur Sonne, Stärke
  farbton: vec4f,  // Farbton des Materials rgb, w = Glut-Skala (cd/m² → Szene)
  himmel: vec4f,   // Licht von oben rgb, Stärke
};

@group(0) @binding(0) var<uniform> C: Kamera;
@group(0) @binding(1) var<uniform> Z: Fest;
@group(0) @binding(2) var<uniform> K: Koerper;
@group(0) @binding(3) var feld: texture_3d<f32>;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var planck: texture_1d<f32>;
@group(0) @binding(6) var<uniform> TS: Todesstern;

struct Aus { @location(0) farbe: vec4f, @location(1) abstand: vec4f, @builtin(frag_depth) tiefe: f32 };

fn aus(farbe: vec3f, t: f32) -> Aus {
  var o: Aus;
  o.farbe = vec4f(farbe, 1.0);
  o.abstand = vec4f(t, 0.0, 0.0, 0.0);
  o.tiefe = t / (t + 1.0);
  return o;
}

@fragment fn koerper(i: VollbildAus) -> Aus {
  let ro = C.pos.xyz;
  let rd = blick(C, i.uv);
  let t = koerper_verfolgen(K, feld, lin, ro, rd, 1e4);
  if (t < 0.0) { discard; }
  let x = ro + t * rd;
  let c = koerper_farbe(K, feld, lin, planck, x, rd, Z.sonne, Z.farbton.w, Z.farbton.rgb, vec4f(0.0, 1.0, 0.0, Z.himmel.w), Z.himmel.rgb);
  return aus(c, t);
}

@fragment fn stern(i: VollbildAus) -> Aus {
  let ro = C.pos.xyz;
  let rd = blick(C, i.uv);
  let oc = ro - TS.mitte.xyz;
  let b = dot(oc, rd);
  let disk = b * b - (dot(oc, oc) - 1.02 * TS.mitte.w * TS.mitte.w);
  if (disk < 0.0) { discard; }
  var s = max(-b - sqrt(disk), 0.0);
  let ende = -b + sqrt(disk);
  var getroffen = false;
  for (var k = 0; k < 96; k++) {
    let d = todesstern_sdf(TS, ro + s * rd);
    if (d < 1e-4 * TS.mitte.w) { getroffen = true; break; }
    s += d;
    if (s > ende) { break; }
  }
  if (!getroffen) { discard; }
  let x = ro + s * rd;
  let e = 2e-4 * TS.mitte.w;
  let n = normalize(vec3f(
    todesstern_sdf(TS, x + vec3f(e, 0.0, 0.0)) - todesstern_sdf(TS, x - vec3f(e, 0.0, 0.0)),
    todesstern_sdf(TS, x + vec3f(0.0, e, 0.0)) - todesstern_sdf(TS, x - vec3f(0.0, e, 0.0)),
    todesstern_sdf(TS, x + vec3f(0.0, 0.0, e)) - todesstern_sdf(TS, x - vec3f(0.0, 0.0, e))));
  let pl = ts_lokal(TS, x);
  let alb = vec3f(0.42, 0.43, 0.45) * ts_paneel(pl);
  var c = alb * (Z.sonne.w * max(dot(n, Z.sonne.xyz), 0.0) + Z.himmel.w * Z.sonne.w * Z.himmel.rgb * (0.15 + 0.85 * max(n.y, 0.0)));
  let fl = streu_01(streu_zelle(floor(pl * 160.0)));
  c += vec3f(1.0, 0.85, 0.6) * 0.04 * step(0.985, fl);
  return aus(c, s);
}
