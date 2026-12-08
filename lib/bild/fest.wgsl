// Waffen der Karte (Todesstern, Handlaser) als Abstandsfelder: je Gegenstand ein Vollbild-Durchgang mit gemeinsamem Tiefenpuffer.
// (Die schneidbaren Körper sind Netze, siehe netz.wgsl.)
// Ausgabe: Farbe (linear, HDR), Abstand entlang des Sichtstrahls (daran enden Strahl, Rauch und verdeckte Effekte) und Tiefe.
#include "../kern/kamera.wgsl"
#include "../kern/streu.wgsl"
#include "../objekte/todesstern.wgsl"

struct Fest {
  sonne: vec4f,    // Richtung zur Sonne, Stärke
  farbton: vec4f,  // Farbton des Materials rgb, w = Glut-Skala (cd/m² → Szene)
  himmel: vec4f,   // Licht von oben rgb, Stärke
};

@group(0) @binding(0) var<uniform> C: Kamera;
@group(0) @binding(1) var<uniform> Z: Fest;
@group(0) @binding(6) var<uniform> TS: Todesstern;

struct Aus { @location(0) farbe: vec4f, @location(1) abstand: vec4f, @builtin(frag_depth) tiefe: f32 };

fn aus(farbe: vec3f, t: f32) -> Aus {
  var o: Aus;
  o.farbe = vec4f(farbe, 1.0);
  o.abstand = vec4f(t, 0.0, 0.0, 0.0);
  o.tiefe = t / (t + 1.0);
  return o;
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

// ---- Handlaser: Quader und Zylinder (Quilez, „3D distance functions“: sdRoundBox, sdCappedCylinder). TS.mitte.w = 1 beim Feuern,
// TS-Achsen: x rechts, y oben, z Lauf ----
fn quaderr(p: vec3f, b: vec3f, r: f32) -> f32 { let q = abs(p) - b + r; return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
fn rohr(p: vec3f, r: f32, h: f32) -> f32 { let d = abs(vec2f(length(p.xy), p.z)) - vec2f(r, h); return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0))); }
fn pistole_sdf(p: vec3f) -> vec2f {   // Abstand, Stoff (0 Metall, 1 Griff, 2 Leuchtring)
  let schlitten = quaderr(p - vec3f(0.0, 0.012, 0.0), vec3f(0.024, 0.031, 0.13), 0.008);
  let lauf = rohr(p - vec3f(0.0, 0.016, 0.145), 0.017, 0.022);
  let kimme = quaderr(p - vec3f(0.0, 0.048, -0.1), vec3f(0.01, 0.007, 0.012), 0.002);
  let g = p - vec3f(0.0, -0.055, -0.075);
  let gr = vec3f(g.x, 0.951 * g.y + 0.309 * g.z, -0.309 * g.y + 0.951 * g.z);
  let griff = quaderr(gr, vec3f(0.021, 0.07, 0.03), 0.01);
  let buegel = max(quaderr(p - vec3f(0.0, -0.038, -0.018), vec3f(0.006, 0.026, 0.035), 0.008), -quaderr(p - vec3f(0.0, -0.032, -0.018), vec3f(0.02, 0.018, 0.027), 0.006));
  var d = vec2f(min(min(schlitten, lauf), min(kimme, buegel)), 0.0);
  if (griff < d.x) { d = vec2f(griff, 1.0); }
  let z = p.z - 0.055;
  let ring = rohr(vec3f(p.x, p.y - 0.012, z - 0.022 * clamp(round(z / 0.022), -1.0, 1.0)), 0.036, 0.0035);
  if (ring < d.x) { d = vec2f(ring, 2.0); }
  return d;
}
@fragment fn pistole(i: VollbildAus) -> Aus {
  let ro = C.pos.xyz;
  let rd = blick(C, i.uv);
  let oc = ro - TS.mitte.xyz;
  let b = dot(oc, rd);
  let disk = b * b - (dot(oc, oc) - 0.24 * 0.24);
  if (disk < 0.0) { discard; }
  var s = max(-b - sqrt(disk), 0.0);
  let ende = -b + sqrt(disk);
  var d = vec2f(1.0, 0.0);
  var lok = vec3f(0.0);
  for (var k = 0; k < 80; k++) {
    let dd = ro + s * rd - TS.mitte.xyz;
    lok = vec3f(dot(dd, TS.ax.xyz), dot(dd, TS.ay.xyz), dot(dd, TS.az.xyz));
    d = pistole_sdf(lok);
    if (d.x < 0.0004) { break; }
    s += d.x;
    if (s > ende) { break; }
  }
  if (d.x >= 0.0004) { discard; }
  let e = 0.0006;
  let nl = normalize(vec3f(pistole_sdf(lok + vec3f(e, 0.0, 0.0)).x - pistole_sdf(lok - vec3f(e, 0.0, 0.0)).x,
                           pistole_sdf(lok + vec3f(0.0, e, 0.0)).x - pistole_sdf(lok - vec3f(0.0, e, 0.0)).x,
                           pistole_sdf(lok + vec3f(0.0, 0.0, e)).x - pistole_sdf(lok - vec3f(0.0, 0.0, e)).x));
  let n = normalize(TS.ax.xyz * nl.x + TS.ay.xyz * nl.y + TS.az.xyz * nl.z);
  var alb = vec3f(0.09, 0.095, 0.11);
  if (d.y > 0.5) { alb = vec3f(0.035, 0.03, 0.028); }
  var c = alb * (Z.sonne.w * max(dot(n, Z.sonne.xyz), 0.0) + Z.himmel.w * Z.sonne.w * Z.himmel.rgb * (0.4 + 0.6 * max(n.y, 0.0)));
  let h = normalize(Z.sonne.xyz - rd);
  c += select(1.0, 0.1, d.y > 0.5) * (pow(max(dot(n, h), 0.0), 60.0) * 0.8 + 0.12 * pow(1.0 - max(dot(n, -rd), 0.0), 4.0)) * Z.himmel.rgb;
  if (d.y > 1.5) { c = vec3f(0.1, 1.0, 0.35) * mix(0.7, 7.0, TS.mitte.w); }
  return aus(c, s);
}
