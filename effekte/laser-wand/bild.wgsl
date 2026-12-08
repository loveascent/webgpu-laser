// Bild der Wand-Szene: Wand (Höhenfeld mit Schnitt), Boden, Strahl in Dunst, Rauch/Feuer, Tonkurve.
// Einheitliche Photometrie (siehe laser.wgsl): alles in cd/m² × S_CD.
//  • Strahl in Luft – exaktes Linienintegral des Gaußprofils quer zum Sichtstrahl:
//      ∫ I dt = 2P/(π w²) · e^(−2 d²/w²) · w √(π/2) / sin α,   L = σ_Luft/(4π) · ∫ I dt · 683 · V(λ)
//  • Treffpunkt als Lambert-Strahler der rückgestreuten Leistung (1 − A)·P:  E(r) = (1 − A) P cos θ / (π r²)
//  • Rauch: Strahlungstransport, Sonne mit Schattengitter, Mehrfachstreu-Oktaven (Wrenninge et al. 2013),
//    Laser-Einfachstreuung (Tyndall) σ_s · I/(4π), Kirchhoff-Emission σ_a · B(T) → heißer Rauch = Feuer.
//  • Glut der Wand: ε · B(T) aus der Planck-Tabelle.
//  • Sensor: Überlauf eines Farbkanals läuft in die anderen über (Sättigung → weißer Kern), dann ACES.
#include "../kern/kamera.wgsl"
#include "../kern/raum.wgsl"
#include "../licht/planck_lesen.wgsl"
#include "laser.wgsl"
#include "bild_gemeinsam.wgsl"
#include "../bild/schatten.wgsl"

@group(0) @binding(0) var<uniform> C: Kamera;
@group(0) @binding(1) var<uniform> L: Laser;
@group(0) @binding(2) var<uniform> W: Wand;
@group(0) @binding(3) var wand: texture_2d<f32>;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var<uniform> V: Volumen;
@group(0) @binding(6) var<uniform> B: Bild;
@group(0) @binding(7) var skal: texture_3d<f32>;
@group(0) @binding(8) var licht: texture_3d<f32>;
@group(0) @binding(9) var planck: texture_1d<f32>;
// v3 08.12. (Laser-Repo): Würfel-Netz (Farbe + Abstand aus dem Netz-Durchgang, bild/netz.wgsl) und Sonnen-Schattenkarte der Würfel
@group(0) @binding(10) var netzFarbe: texture_2d<f32>;
@group(0) @binding(11) var netzAbstand: texture_2d<f32>;
@group(0) @binding(12) var schattenKarte: texture_depth_2d;
@group(0) @binding(13) var vergleich: sampler_comparison;
@group(0) @binding(14) var<uniform> SU: Schatten;

fn hash2(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
fn rausch(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1.0, 0.0)), u.x), mix(hash2(i + vec2f(0.0, 1.0)), hash2(i + 1.0), u.x), u.y);
}
fn fbm(p: vec2f) -> f32 {
  var s = 0.0; var a = 0.5; var q = p;
  for (var i = 0; i < 5; i++) { s += a * rausch(q); q = q * 2.07 + 3.1; a *= 0.5; }
  return s;
}
fn wand_probe(xy: vec2f) -> vec4f { return textureSampleLevel(wand, lin, wand_uv(W, xy), 0.0); }

// Durchlässigkeit zur Sonne: im Gitter nachschlagen, außerhalb den Sonnenstrahl durch das Gitter verfolgen
// (sonst endet der Rauchschatten auf Wand und Boden scharf am Gitterrand).
// v2 08.12.: Haken der Laser-Bühne als Bitmaske in B.div.z (im Original 0 = alles an): 1 Himmel aus, 2 Boden aus, 4 Rauch aus,
// 8 Rauchschatten aus, 16 Filmkurve v2 (01.12.). Ohne gesetzte Bits rechnet der Shader genau wie v1 (06.10.).
// v3 08.12.: 64 = HDR ausgeben (Filmkurve und Leuchten danach, bild/leuchten.js), 128 = Würfel (Netz + Schattenkarte).
fn schalter() -> u32 { return u32(B.div.z + 0.5); }
fn rauch_schatten(x: vec3f) -> f32 {
  if ((schalter() & 8u) != 0u) { return 1.0; }
  let n = vec3f(V.n.xyz);
  let u = welt_zu_zelle(V, x) / n;
  if (all(u >= vec3f(0.0)) && all(u <= vec3f(1.0))) { return textureSampleLevel(licht, lin, u, 0.0).r; }
  let ab = quader_schnitt(V, x, B.sonne.xyz);
  if (ab.y <= max(ab.x, 0.0)) { return 1.0; }
  let t0 = max(ab.x, 0.0);
  let ds = (ab.y - t0) / 24.0;
  var tau = 0.0;
  for (var k = 0; k < 24; k++) {
    let q = welt_zu_zelle(V, x + (t0 + (f32(k) + 0.5) * ds) * B.sonne.xyz) / n;
    let s = textureSampleLevel(skal, lin, q, 0.0);
    tau += (B.kond.w * s.r + B.staub.w * s.a) * rand_maske(B, q, n) * ds;
  }
  return exp(-tau);
}

fn wuerfel_schatten(x: vec3f, n: vec3f) -> f32 {
  if ((schalter() & 128u) == 0u) { return 1.0; }
  return schatten_licht(SU, schattenKarte, vergleich, x, n);
}

fn trefferpunkt() -> vec3f { return L.quelle.xyz + L.richtung.xyz * L.luft.z; }

// Beleuchtungsstärke [W/m²] des Treffpunkts an x (Lambert-Strahler, Normale der Wand +z), ohne Empfänger-Kosinus
fn treffer_E(x: vec3f) -> vec4f {
  if (L.quelle.w < 0.5) { return vec4f(0.0); }
  let d = x - (trefferpunkt() + vec3f(0.0, 0.0, 0.01));
  let r2 = max(dot(d, d), 4e-4);
  let l = d * inverseSqrt(r2);
  return vec4f(-l, L.luft.y * L.richtung.w * max(l.z, 0.0) / (3.14159265 * r2));
}

fn himmel(rd: vec3f) -> vec3f {
  if ((schalter() & 1u) != 0u) { return vec3f(0.0); }
  let h = max(rd.y, 0.0);
  var c = mix(vec3f(0.55, 0.62, 0.72), vec3f(0.18, 0.32, 0.58), pow(h, 0.5)) * B.sonne.w * 0.25;
  c += vec3f(1.0, 0.92, 0.8) * 60.0 * smoothstep(0.9995, 0.9999, dot(rd, B.sonne.xyz));
  return c;
}

fn aces(x: vec3f) -> vec3f {  // Narkowicz 2015
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}
// Filmkurve v2 (01.12., wörtlich aus webgpu-vfx alt/2026-12-01/lib/laserwand/bild.wgsl): erweiterte Reinhard-Kurve, Weißpunkt 4 (Reinhard et al. 2002)
fn reinhard_w4(x: vec3f) -> vec3f {
  return clamp(x * (vec3f(1.0) + x / 16.0) / (vec3f(1.0) + x), vec3f(0.0), vec3f(1.0));
}

@fragment fn bild(i: VollbildAus) -> @location(0) vec4f {
  let ro = C.pos.xyz;
  let rd = blick(C, i.uv);
  var tS = 1e6;
  var farbe = himmel(rd);
  let jitter = hash2(i.pos.xy + fract(C.aufl.z * 7.0) * 100.0);
  let lf = laser_rgb(L) * K_LUX;   // Szenen-Leuchtdichte je W/(m²·sr)

  // Wand als Höhenfeld z = −d(x, y): lineare Suche im Abtrag-Band, dann Bisektion
  if (rd.z < 0.0 && ro.z > 0.0) {
    let ta = -ro.z / rd.z;
    let tb = (-W.mat3.y - ro.z) / rd.z;
    var ta_ = ta; var hit = -1.0;
    for (var k = 1; k <= 40; k++) {
      let t = mix(ta, tb, f32(k) / 40.0);
      let x = ro + t * rd;
      if (x.z <= -wand_probe(x.xy).r) {
        var a = ta_; var b = t;
        for (var j = 0; j < 6; j++) {
          let m = 0.5 * (a + b);
          let xm = ro + m * rd;
          if (xm.z <= -wand_probe(xm.xy).r) { b = m; } else { a = m; }
        }
        hit = b; break;
      }
      ta_ = t;
    }
    if (hit > 0.0) {
      let x = ro + hit * rd;
      if (x.y > W.mat3.z) {
        tS = hit;
        let e = W.feld.z / W.feld.w;
        let dx = wand_probe(x.xy + vec2f(e, 0.0)).r - wand_probe(x.xy - vec2f(e, 0.0)).r;
        let dy = wand_probe(x.xy + vec2f(0.0, e)).r - wand_probe(x.xy - vec2f(0.0, e)).r;
        let n = normalize(vec3f(dx, dy, 2.0 * e));
        let w = wand_probe(x.xy);
        var alb = vec3f(0.46, 0.38, 0.29) * (0.75 + 0.45 * fbm(x.xy * 6.0)) * (0.9 + 0.2 * rausch(x.xy * 60.0));
        alb = mix(alb, vec3f(0.05, 0.045, 0.04), w.a * 0.9);
        let ndl = max(dot(n, B.sonne.xyz), 0.0);
        farbe = alb * (B.sonne.w * ndl * rauch_schatten(x + n * 0.02) * wuerfel_schatten(x, n) + B.emis.w * (0.5 + 0.5 * n.z));
        let hv = normalize(B.sonne.xyz - rd);
        farbe += w.a * (0.04 + 0.96 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0)) * pow(max(dot(n, hv), 0.0), 60.0) * B.sonne.w;
        let tE = treffer_E(x);
        farbe += alb / 3.14159265 * tE.w * max(dot(n, tE.xyz), 0.0) * lf;
        farbe += 0.9 * planck_rgb(planck, w.g) * B.emis.y;
      }
    }
  }
  // Boden y = y_B vor der Wand
  if (rd.y < 0.0 && (schalter() & 2u) == 0u) {
    let t = (W.mat3.z - ro.y) / rd.y;
    let x = ro + t * rd;
    if (t > 0.0 && t < tS && x.z > -wand_probe(x.xy).r) {
      tS = t;
      let alb = vec3f(0.42, 0.35, 0.26) * (0.7 + 0.5 * fbm(x.xz * 4.0));
      let tE = treffer_E(x);
      farbe = alb * (B.sonne.w * max(B.sonne.y, 0.0) * rauch_schatten(x + vec3f(0.0, 0.02, 0.0)) * wuerfel_schatten(x, vec3f(0.0, 1.0, 0.0)) + B.emis.w)
            + alb / 3.14159265 * tE.w * max(tE.y, 0.0) * lf;
      farbe = mix(farbe, himmel(rd), 1.0 - exp(-t * 0.02));
    }
  }

  // v3: Würfel und Stücke (schon beleuchtet, mit Glut der Schnittflächen) liegen vor Wand und Boden, wenn näher
  if ((schalter() & 128u) != 0u) {
    let tN = textureLoad(netzAbstand, vec2i(i.pos.xy), 0).r;
    if (tN < tS) { tS = tN; farbe = textureLoad(netzFarbe, vec2i(i.pos.xy), 0).rgb; }
  }

  // Strahl im Dunst (analytisches Gauß-Linienintegral)
  if (L.quelle.w > 0.5) {
    let q = L.quelle.xyz; let b = L.richtung.xyz;
    let w0 = q - ro;
    let bd = dot(b, rd);
    let den = max(1.0 - bd * bd, 1e-6);
    let s = clamp((bd * dot(w0, rd) - dot(w0, b)) / den, 0.0, L.luft.z);
    let pb = q + s * b;
    let t = max(dot(pb - ro, rd), 0.0);
    if (t < tS + 0.01) {
      let d = length(ro + t * rd - pb);
      let w = strahl_w(L, s);
      let integ = 2.0 * L.richtung.w / (3.14159265 * w * w) * exp(-2.0 * d * d / (w * w)) * w * 1.2533 / max(sqrt(den), 0.02);
      farbe += lf * L.luft.x * 0.0795775 * integ;
    }
  }

  // Rauch / Feuer
  let ab = quader_schnitt(V, ro, rd);
  let t0 = max(ab.x, 0.0);
  let t1 = min(ab.y, tS);
  if (t1 > t0 && (schalter() & 4u) == 0u) {
    let n = vec3f(V.n.xyz);
    let ds = B.div.y * V.mitte.w;
    var t = t0 + ds * jitter;
    var T = 1.0;
    var Lv = vec3f(0.0);
    let cth = dot(rd, B.sonne.xyz);
    for (var k = 0; k < 600; k++) {
      if (t > t1 || T < 0.004) { break; }
      let x = ro + t * rd;
      let u = welt_zu_zelle(V, x) / n;
      let s = textureSampleLevel(skal, lin, u, 0.0);
      let m = rand_maske(B, u, n);
      let sk = B.kond.w * s.r * m;
      let ss = B.staub.w * s.a * m;
      let st = sk + ss;
      let emD = B.emis.x * s.b * m;
      if (st > 1e-4 || emD > 1e-4) {
        let alb = (sk * B.kond.rgb + ss * B.staub.rgb) / max(st, 1e-6);
        let TL = textureSampleLevel(licht, lin, u, 0.0).r;
        // Oktaven: Σ aⁱ p(cⁱg) T_L^(bⁱ), a = b = c = ½  (p normiert auf 4π → Sonnenterm wie bei Flächen)
        let ms = TL * phase_hg(cth, B.emis.z) + 0.5 * sqrt(TL) * phase_hg(cth, 0.5 * B.emis.z)
               + 0.25 * sqrt(sqrt(TL)) * phase_hg(cth, 0.25 * B.emis.z);
        var ein = vec3f(B.sonne.w * ms * 12.566) + vec3f(0.6, 0.65, 0.75) * B.emis.w;
        ein += lf * 0.0795775 * (strahl_I(L, x).x + treffer_E(x).w);
        let BT = planck_rgb(planck, s.g) * B.emis.y;
        let quelle = st * alb * ein + st * (vec3f(1.0) - alb) * BT + emD * BT;
        let a = exp(-st * ds);
        Lv += T * select(quelle * ds, quelle * (1.0 - a) / max(st, 1e-6), st > 1e-4);
        T *= a;
      }
      t += ds;
    }
    farbe = farbe * T + Lv;
  }

  var c = farbe * B.div.w;
  if ((schalter() & 64u) != 0u) { return vec4f(c, 1.0); }   // v3: HDR, Filmkurve folgt in bild/leuchten.js
  c += vec3f(dot(max(c - vec3f(1.0), vec3f(0.0)), vec3f(0.5)));   // Kanal-Überlauf → weißer Kern
  c = select(aces(c), reinhard_w4(c), (schalter() & 16u) != 0u);
  return vec4f(pow(c, vec3f(1.0 / 2.2)) + (jitter - 0.5) / 255.0, 1.0);
}
