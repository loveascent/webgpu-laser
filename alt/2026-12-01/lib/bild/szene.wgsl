// Bild: Beispielszene (Todesstern, Gasplanet, Mond) als Vollbild-Strahlverfolgung. Schreibt HDR-Farbe und
// Abstand entlang des Sichtstrahls (für Rauch, Strahl, Funken). Nur die Szene ist beispielhaft – die Körper-
// Darstellung kommt aus physik/koerper/koerper_bild.wgsl, die Glut aus licht/.
#include "../kern/kamera.wgsl"
#include "../physik/koerper/koerper_bild.wgsl"
#include "../physik/strahl/strahl_feld.wgsl"
#include "../objekte/todesstern.wgsl"
#include "../objekte/gasplanet.wgsl"
#include "../kern/streu.wgsl"

struct Szene {
  sonne: vec4f,      // Richtung zur Sonne, Stärke
  planet: vec4f,     // Mitte, Radius
  achse: vec4f,      // Drehachse, Drehwinkel
  atmo: vec4f,       // Randleuchten-Farbe rgb, Stärke
  ts: Todesstern,
  gluehen: vec4f,    // Planck-Skala (cd/m² → Szene), Treffpunkt-Licht, kopflos (1 = nur Mond und Todesstern, Alpha = Deckung), -
  ps: vec4f,         // Planetenschein: Farbe rgb, Stärke (relativ zum Sonnenlicht)
};

@group(0) @binding(0) var<uniform> C: Kamera;
@group(0) @binding(1) var<uniform> Z: Szene;
@group(0) @binding(2) var<uniform> K: Koerper;
@group(0) @binding(3) var feld: texture_3d<f32>;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var planck: texture_1d<f32>;
@group(0) @binding(6) var<uniform> S: Strahl;
@group(0) @binding(7) var<storage, read> Tr: Treffer;

struct Aus { @location(0) farbe: vec4f, @location(1) tiefe: vec4f };

fn kugel(ro: vec3f, rd: vec3f, c: vec3f, r: f32) -> vec2f {
  let oc = ro - c;
  let b = dot(oc, rd);
  let d = b * b - (dot(oc, oc) - r * r);
  if (d < 0.0) { return vec2f(-1.0); }
  let s = sqrt(d);
  return vec2f(-b - s, -b + s);
}

fn sterne(rd: vec3f) -> vec3f {
  var c = vec3f(0.0);
  for (var s = 0; s < 2; s++) {
    let sk = select(180.0, 420.0, s == 1);
    let g = rd * sk;
    let z = floor(g);
    let hz = streu_zelle(z);
    let h = streu_01(hz);
    if (h > 0.985) {
      let p = vec3f(streu_01(streu_u32(hz + 1u)), streu_01(streu_u32(hz + 2u)), streu_01(streu_u32(hz + 3u)));
      let d = length(fract(g) - p);
      let T = mix(3000.0, 12000.0, fract(h * 97.0));
      c += planck_rgb(planck, T) * 2e-10 * exp(-d * d * 60.0) * (h - 0.985) * 60.0;
    }
  }
  // schwaches Milchstraßen-Band
  let band = exp(-pow(dot(rd, normalize(vec3f(0.2, 1.0, -0.4))) * 4.0, 2.0));
  c += vec3f(0.6, 0.65, 0.8) * 0.0015 * band * (0.5 + gp_fbm(rd * 8.0));
  return c;
}

// Licht des Treffpunkts (glühendes Plasma, Punktlicht mit 1/r²)
fn treffer_licht(x: vec3f, n: vec3f) -> vec3f {
  if (Tr.normale.w < 0.5 || S.quelle.w < 0.5) { return vec3f(0.0); }
  let d = Tr.pos.xyz + Tr.normale.xyz * 0.03 - x;
  let r2 = max(dot(d, d), 1e-3);
  return S.farbe.rgb * Z.gluehen.y * max(dot(n, d * inverseSqrt(r2)), 0.0) / r2;
}

@fragment fn bild(i: VollbildAus) -> Aus {
  let ro = C.pos.xyz;
  let rd = blick(C, i.uv);
  var t = 1e6;
  let kopflos = Z.gluehen.z > 0.5;   // eingebettet in die Welt: kein Himmel, kein Planet, nur Mond und Todesstern; Alpha = Deckung
  var deckung = 0.0;
  var farbe = vec3f(0.0);
  if (!kopflos) {
    farbe = sterne(rd);
    // Sonnenscheibe
    farbe += vec3f(1.0, 0.95, 0.85) * 400.0 * smoothstep(0.9998, 0.99995, dot(rd, Z.sonne.xyz));
  }

  // Gasplanet
  let tp = select(vec2f(-1.0), kugel(ro, rd, Z.planet.xyz, Z.planet.w), !kopflos);
  if (kopflos) {
    // nichts: die Welt zeichnet ihre eigenen Körper
  } else if (tp.x > 0.0) {
    t = tp.x;
    let x = ro + t * rd;
    let n = normalize(x - Z.planet.xyz);
    // ins Planetensystem drehen (Achse y, Winkel achse.w)
    let ca = cos(Z.achse.w); let sa = sin(Z.achse.w);
    let nl = vec3f(ca * n.x - sa * n.z, n.y, sa * n.x + ca * n.z);
    let alb = gasplanet_albedo(nl, C.aufl.z);
    let mu = max(dot(n, -rd), 0.0);
    let ndl = dot(n, Z.sonne.xyz);
    // Lambert mit Randverdunklung (Minnaert, k = 0.75) und weichem Terminator
    let diff = pow(max(ndl, 0.0), 0.75) * pow(max(mu, 0.05), -0.25) * smoothstep(-0.05, 0.15, ndl);
    farbe = alb * Z.sonne.w * diff * 0.9 + alb * 0.004;
    farbe += alb * treffer_licht(x, n);
    // Randleuchten der Atmosphäre: ~ 1/μ (Weglänge) auf der Tagseite
    farbe += Z.atmo.rgb * Z.atmo.w * pow(1.0 - mu, 3.0) * smoothstep(-0.2, 0.3, ndl);
  } else {
    // Atmosphärensaum neben der Scheibe
    let oc = ro - Z.planet.xyz;
    let b = dot(oc, rd);
    let dmin = sqrt(max(dot(oc, oc) - b * b, 0.0));
    if (b < 0.0) {
      let h = (dmin - Z.planet.w) / (0.04 * Z.planet.w);
      let xs = ro - b * rd;
      let ndl = dot(normalize(xs - Z.planet.xyz), Z.sonne.xyz);
      farbe += Z.atmo.rgb * Z.atmo.w * exp(-max(h, 0.0) * 1.5) * smoothstep(-0.3, 0.3, ndl);
    }
  }

  // Todesstern
  let tt = kugel(ro, rd, Z.ts.mitte.xyz, Z.ts.mitte.w * 1.01);
  if (tt.y > 0.0 && tt.x < t) {
    var s = max(tt.x, 0.0);
    for (var k = 0; k < 96; k++) {
      let d = todesstern_sdf(Z.ts, ro + s * rd);
      if (d < 1e-4 * Z.ts.mitte.w) {
        if (s < t) {
          t = s;
          deckung = 1.0;
          let x = ro + s * rd;
          let e = 2e-4 * Z.ts.mitte.w;
          let n = normalize(vec3f(
            todesstern_sdf(Z.ts, x + vec3f(e, 0.0, 0.0)) - todesstern_sdf(Z.ts, x - vec3f(e, 0.0, 0.0)),
            todesstern_sdf(Z.ts, x + vec3f(0.0, e, 0.0)) - todesstern_sdf(Z.ts, x - vec3f(0.0, e, 0.0)),
            todesstern_sdf(Z.ts, x + vec3f(0.0, 0.0, e)) - todesstern_sdf(Z.ts, x - vec3f(0.0, 0.0, e))));
          let pl = ts_lokal(Z.ts, x);
          let alb = vec3f(0.42, 0.43, 0.45) * ts_paneel(pl);
          let ndl = max(dot(n, Z.sonne.xyz), 0.0);
          // Planetenlicht als schwaches Fülllicht (Albedo des Gasplaneten)
          let zuP = normalize(Z.planet.xyz - x);
          farbe = alb * (Z.sonne.w * ndl + 0.02 * max(dot(n, zuP), 0.0) + 0.006);
          // Lichter der Stadtflächen auf der Nachtseite
          let g = floor(pl * 160.0);
          let fl = streu_01(streu_zelle(g));
          farbe += vec3f(1.0, 0.85, 0.6) * 0.04 * step(0.985, fl) * smoothstep(0.1, -0.2, dot(n, Z.sonne.xyz));
        }
        break;
      }
      s += d;
      if (s > tt.y || s > t) { break; }
    }
  }

  // Fester Körper (Mond)
  let tm = koerper_verfolgen(K, feld, lin, ro, rd, t);
  if (tm >= 0.0) {
    let x = ro + tm * rd;
    // Z.gluehen.w = 1 („nur Spuren“, eingebettet in einen echten Planeten, dessen Gelände der Körper nachbildet): der Körper deckt nur, wo er
    // geschmolzen (Schlacke bleibt) oder heiß ist; sonst zeigt sich der Planet selbst. Standard 0: unverändert deckend.
    var dk = 1.0;
    if (Z.gluehen.w > 0.5) {
      let fs = koerper_probe(K, feld, lin, x - koerper_normale(K, feld, lin, x) * 0.7 * K.vol.mitte.w);
      dk = max(smoothstep(0.02, 0.3, fs.a), smoothstep(K.mat2.y + 100.0, K.mat2.y + 600.0, fs.g));
    }
    if (dk > 0.001) {
      t = tm;
      deckung = dk;
      farbe = koerper_farbe(K, feld, lin, planck, x, rd, Z.sonne, Z.gluehen.x, select(vec3f(1.0), Z.atmo.rgb, kopflos), vec4f(normalize(Z.planet.xyz - x), Z.ps.w), Z.ps.rgb);
      farbe += vec3f(0.4, 0.38, 0.35) * treffer_licht(x, koerper_normale(K, feld, lin, x));
      farbe *= dk;   // vormultipliert (Ergebnis = Welt · (1 − Deckung) + Farbe)
    }
  }

  var o: Aus;
  o.farbe = vec4f(farbe, select(1.0, deckung, kopflos));
  o.tiefe = vec4f(t, 0.0, 0.0, 0.0);
  return o;
}
