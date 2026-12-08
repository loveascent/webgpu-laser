// Körpernetz zeichnen (Netz aus lib/physik/koerper/netz.wgsl) – und dasselbe Netz in die Schattenkarte.
// Normale und Temperatur kommen je Bildpunkt aus dem Abstandsfeld (glatt, auch bei grobem Netz), die Maserung klebt an der Ruhelage.
// Licht: Lambert + GGX-Spiegelanteil (Walter u. a. 2007; Schlick-Näherung für F und G), Himmelslicht mit Verdeckung aus dem
// Abstandsfeld (Quilez, „ambient occlusion from SDF“), Sonnenschatten aus der Schattenkarte, Eigenleuchten ε·B(T) (Planck-Tabelle).
#include "../kern/kamera.wgsl"
#include "../physik/koerper/koerper_bild.wgsl"
#include "schatten.wgsl"

struct Stoff {
  sonne: vec4f,     // Richtung zur Sonne, Stärke
  farbton: vec4f,   // Farbton des Materials rgb, w = Glut-Skala
  himmel: vec4f,    // Zenitfarbe, w = Materialart (0 Gestein, 1 Beton)
  grund: vec4f,     // Horizontfarbe
};

@group(0) @binding(0) var<uniform> C: Kamera;
@group(0) @binding(1) var<uniform> M: Stoff;
@group(0) @binding(2) var<uniform> K: Koerper;
@group(0) @binding(3) var feld: texture_3d<f32>;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var planck: texture_1d<f32>;
@group(0) @binding(6) var<storage, read> V: array<vec4f>;
@group(0) @binding(7) var schattenKarte: texture_depth_2d;
@group(0) @binding(8) var vergleich: sampler_comparison;
@group(0) @binding(9) var<uniform> S: Schatten;

struct Ecke { @builtin(position) pos: vec4f, @location(0) x0: vec3f, @location(1) x: vec3f };

fn ecke_welt(vi: u32) -> Ecke {
  var o: Ecke;
  o.x0 = V[vi].xyz;
  let t = K.teil[0];
  let d = o.x0 - t.c0.xyz;
  o.x = t.c.xyz + t.m0.xyz * d.x + t.m1.xyz * d.y + t.m2.xyz * d.z;
  return o;
}

@vertex fn ecke(@builtin(vertex_index) vi: u32) -> Ecke {
  var o = ecke_welt(vi);
  let d = o.x - C.pos.xyz;
  let z = dot(d, C.vor.xyz);
  let a = C.aufl.x / C.aufl.y;
  o.pos = vec4f(dot(d, C.rechts.xyz) / (C.pos.w * a), dot(d, C.oben.xyz) / C.pos.w, (z - 0.05) * 1.0005, z);
  return o;
}

@vertex fn ecke_schatten(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  return vec4f(schatten_ort(S, ecke_welt(vi).x), 1.0);
}

fn probe(x0: vec3f) -> vec4f {
  return textureSampleLevel(feld, lin, welt_zu_zelle(K.vol, x0) / vec3f(K.vol.n.xyz), 0.0);
}

struct Aus { @location(0) farbe: vec4f, @location(1) abstand: vec4f, @builtin(frag_depth) tiefe: f32 };

@fragment fn flaeche(i: Ecke) -> Aus {
  let h = K.vol.mitte.w;
  let e = 0.8 * h;
  let grad = vec3f(probe(i.x0 + vec3f(e, 0.0, 0.0)).r - probe(i.x0 - vec3f(e, 0.0, 0.0)).r,
                   probe(i.x0 + vec3f(0.0, e, 0.0)).r - probe(i.x0 - vec3f(0.0, e, 0.0)).r,
                   probe(i.x0 + vec3f(0.0, 0.0, e)).r - probe(i.x0 - vec3f(0.0, 0.0, e)).r);
  let n0 = normalize(grad + vec3f(0.0, 1e-7, 0.0));
  let t0 = K.teil[0];
  let n = normalize(t0.m0.xyz * n0.x + t0.m1.xyz * n0.y + t0.m2.xyz * n0.z);
  let f = probe(i.x0 - n0 * 0.6 * h);            // knapp unter der Fläche: Temperatur und Schmelzgrad
  let rd = normalize(i.x - C.pos.xyz);
  let schmelz = clamp(f.a, 0.0, 1.0);

  // Maserung
  let p = i.x0;
  var alb: vec3f;
  var rau = 0.82;
  if (M.himmel.w < 0.5) {
    alb = gestein_albedo(p, K.mat3.w) * M.farbton.rgb;
  } else {
    // Beton: Zementleim mit Wolken, Zuschlagkörner und Poren. Jede Schicht liegt gedreht zur vorigen (Drehmatrix aus Quilez’
    // fbm), sonst zeigt das Wertrauschen sein Würfelraster; was feiner als ein Bildpunkt ist, wird ausgeblendet (kein Flimmern).
    let dreh = mat3x3f(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
    let p1 = dreh * p; let p2 = dreh * p1; let p3 = dreh * p2;
    let punkt = length(i.x - C.pos.xyz) * 2.0 * C.pos.w / C.aufl.y;      // Meter je Bildpunkt
    let wolke = gs_rausch(p1 * 1.7) * 0.6 + gs_rausch(p2 * 5.3 + 11.0) * 0.4;
    let korn = gs_rausch(p1 * 23.0 + 5.0) * 0.62 + gs_rausch(p2 * 39.0 + 2.0) * 0.38;
    let fein = mix(0.5, gs_rausch(p3 * 71.0), 1.0 - smoothstep(0.25, 0.7, punkt * 71.0));
    let pore = gs_rausch(p2 * 41.0 + 23.0) * 0.62 + gs_rausch(p3 * 67.0 + 4.0) * 0.38;
    var c = vec3f(0.34, 0.33, 0.31) * (0.72 + 0.56 * wolke) * (0.88 + 0.24 * fein);
    c = mix(c, vec3f(0.5, 0.46, 0.4), smoothstep(0.58, 0.7, korn) * 0.55);
    c = mix(c, vec3f(0.13, 0.125, 0.12), smoothstep(0.66, 0.78, pore) * 0.7 * (1.0 - smoothstep(0.3, 0.8, punkt * 41.0)));
    alb = c * M.farbton.rgb;
  }
  // Schnittfläche: angeschmolzen und verrußt, aber das Korn bleibt sichtbar; glasige Schlieren
  let schliere = smoothstep(0.35, 0.75, gs_rausch(p * 6.5 + 41.0) * 0.65 + gs_rausch(p * 19.0 + 7.0) * 0.35);
  alb = mix(alb, alb * vec3f(0.5, 0.42, 0.36) + vec3f(0.012), schmelz * 0.85);
  alb = mix(alb, vec3f(0.05, 0.04, 0.035), schmelz * schliere * 0.55);
  rau = mix(rau, 0.62 - 0.36 * schliere, schmelz);

  let l = M.sonne.xyz;
  let v = -rd;
  let hv = normalize(l + v);
  let ndl = max(dot(n, l), 0.0);
  let ndv = max(dot(n, v), 1e-3);
  let ndh = max(dot(n, hv), 0.0);
  let a2 = rau * rau * rau * rau;
  let dn = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * dn * dn);
  let k = rau * rau * 0.5;
  let G = 1.0 / (4.0 * (ndl * (1.0 - k) + k) * (ndv * (1.0 - k) + k));
  let F = 0.04 + 0.96 * pow(1.0 - max(dot(v, hv), 0.0), 5.0);
  let licht = schatten_licht(S, schattenKarte, vergleich, i.x, n);

  // Verdeckung des Himmelslichts aus dem Abstandsfeld (Fugen, Löcher, Schnittrillen)
  var zu = 0.0; var gew = 0.5;
  for (var s = 1; s <= 4; s++) {
    let weit = f32(s) * 2.2 * h;
    zu += gew * clamp((weit - probe(i.x0 + n0 * weit).r) / weit, 0.0, 1.0);
    gew *= 0.55;
  }
  let ao = clamp(1.0 - 1.25 * zu, 0.12, 1.0);

  let E = M.sonne.w * ndl * licht;
  var farbe = (alb * (1.0 - F) + vec3f(D * G * F * 3.14159265)) * E;
  let oben = n.y * 0.5 + 0.5;
  let umgebung = mix(M.grund.rgb * 0.10 + vec3f(0.02), M.himmel.rgb * 0.30 + M.grund.rgb * 0.16, oben);
  farbe += alb * umgebung * ao;
  farbe += schmelz * (0.04 + 0.5 * pow(1.0 - ndv, 5.0)) * mix(M.grund.rgb, M.himmel.rgb, clamp(reflect(rd, n).y, 0.0, 1.0)) * 0.25 * ao;
  farbe += 0.9 * planck_rgb(planck, f.g) * M.farbton.w;

  var o: Aus;
  let t = length(i.x - C.pos.xyz);
  o.farbe = vec4f(farbe, 1.0);
  o.abstand = vec4f(t, 0.0, 0.0, 0.0);
  o.tiefe = t / (t + 1.0);
  return o;
}