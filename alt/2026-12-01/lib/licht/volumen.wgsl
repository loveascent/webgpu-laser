// Licht: Gasvolumen zeichnen (Feuer + Rauch) – Strahlverfolgung durch das Gitter über das Szenenbild.
// Pro Schritt ds:  T *= e^(−σ_t ds);  L += T · Quelle · (1 − e^(−σ_t ds)) / σ_t
// Quelle = σ_s/σ_t · [Sonne · T_L · Mehrfachstreuung + Treffpunkt-Licht + Umgebung] + Emission/σ_t
// Mehrfachstreuung: Oktaven nach Wrenninge, Kulla, Lundqvist (2013), „Oz: The Great and Volumetric“:
//   Σ_i aⁱ · p(cosθ, cⁱg) · T_L^(bⁱ),  a = b = c = 0.5
// Emission (Kirchhoff): σ_a · B(T) für Ruß/Staub/Kondensat, plus Dampf-Glühen σ_D · Dampf · B(T).
#include "../kern/kamera.wgsl"
#include "../kern/raum.wgsl"
#include "volumen_bild_gemeinsam.wgsl"
#include "planck_lesen.wgsl"
#include "../physik/strahl/strahl_feld.wgsl"
#include "../kern/streu.wgsl"

@group(0) @binding(0) var<uniform> C: Kamera;
@group(0) @binding(1) var<uniform> V: Volumen;
@group(0) @binding(2) var<uniform> B: VolumenBild;
@group(0) @binding(3) var skal: texture_3d<f32>;
@group(0) @binding(4) var licht: texture_3d<f32>;
@group(0) @binding(5) var lin: sampler;
@group(0) @binding(7) var tiefe: texture_2d<f32>;
@group(0) @binding(8) var planck: texture_1d<f32>;
@group(0) @binding(9) var<uniform> S: Strahl;
@group(0) @binding(10) var<storage, read> Tr: Treffer;

fn hash2(p: vec2f) -> f32 { return streu_01(streu_3u(vec3u(bitcast<vec2u>(p), 0u))); }   // Startversatz je Pixel

// Ausgabe: (L, T) = Streulicht + Durchlässigkeit des Volumens, und die Szenentiefe, mit der gerechnet wurde (für das kantenerhaltende
// Hochrechnen in bild/zeigen.wgsl). Das Volumen darf in kleinerer Auflösung als die Szene gerechnet werden.
struct VolAus { @location(0) lt: vec4f, @location(1) z: vec4f };

@fragment fn volumen(i: VollbildAus) -> VolAus {
  // Szenenpixel in der Mitte dieses (größeren) Volumenpixels; von den vier Szenenpixeln darunter die nächste Tiefe nehmen
  let fs = vec2i(textureDimensions(tiefe));
  let px = clamp(vec2i(i.uv * vec2f(fs)), vec2i(0), fs - 1);
  var z = textureLoad(tiefe, px, 0).r;
  z = min(z, textureLoad(tiefe, clamp(px + vec2i(1, 0), vec2i(0), fs - 1), 0).r);
  z = min(z, textureLoad(tiefe, clamp(px + vec2i(0, 1), vec2i(0), fs - 1), 0).r);
  z = min(z, textureLoad(tiefe, clamp(px + vec2i(1, 1), vec2i(0), fs - 1), 0).r);
  var o: VolAus;
  o.z = vec4f(z, 0.0, 0.0, 0.0);
  let ro = C.pos.xyz;
  let rd = blick(C, i.uv);
  let ab = quader_schnitt(V, ro, rd);
  let t0 = max(ab.x, 0.0);
  let t1 = min(ab.y, z);
  if (t1 <= t0) { o.lt = vec4f(0.0, 0.0, 0.0, 1.0); return o; }

  let n = vec3f(V.n.xyz);
  let ds = 0.8 * V.mitte.w;
  let schritte = min(i32((t1 - t0) / ds) + 1, 400);
  var t = t0 + ds * hash2(i.pos.xy + fract(C.aufl.z) * 100.0);
  var Tr_ = 1.0;
  var L = vec3f(0.0);
  let cth = dot(rd, B.sonne.xyz);
  var ms = 0.0;
  for (var o = 0; o < 3; o++) {
    let f = pow(0.5, f32(o));
    ms += f * phase_hg(cth, B.emis.w * f);
  }
  let trefferAn = Tr.normale.w > 0.5 && S.quelle.w > 0.5;

  for (var k = 0; k < schritte; k++) {
    if (t > t1 || Tr_ < 0.003) { break; }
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
      var tl = 0.0;
      for (var o = 0; o < 3; o++) { tl += pow(0.5, f32(o)) * pow(TL, pow(0.5, f32(o))); }
      var ein = vec3f(B.sonne.w * ms * tl / 1.75) + vec3f(B.rand.y);
      if (trefferAn) {
        let d = Tr.pos.xyz + Tr.normale.xyz * 0.03 - x;
        ein += S.farbe.rgb * B.rand.w / max(dot(d, d), 4e-3);
        ein += S.farbe.rgb * B.rand.z * strahl_intensitaet(S, Tr, x, 0.01) * 1e-4;
      }
      let BT = planck_rgb(planck, s.g) * B.emis.z;
      let absorb = st * (vec3f(1.0) - alb);
      let quelle = st * alb * ein + absorb * BT + emD * BT;
      let a = exp(-st * ds);
      // analytische Integration über den Schritt (Hillaire 2015, energieerhaltend)
      L += Tr_ * select(quelle * ds, quelle * (1.0 - a) / st, st > 1e-4);
      Tr_ *= a;
    }
    t += ds;
  }
  o.lt = vec4f(L, Tr_);
  return o;
}
