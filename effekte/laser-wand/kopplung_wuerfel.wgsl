// Kopplung Wand + Würfel → Gas (v1 · 08.12.2026, Laser-Repo). Teil 1 ist die Urfassung kopplung.wgsl (06.10.) unverändert:
// feste Ränder (Wand mit Schnitt, Boden), Abtrag der Wand als Dampf + Staub, Strahlheizung von Rauch.
// Teil 2 (neu): der gerade geschnittene Würfel bzw. ein Stück davon. Frisch verdampftes Material (Feld b, schnitt.wgsl) wird
// Dampf + Staub mit T_dampf und strömt entlang der Flächennormale aus – dieselben Terme wie in der allgemeinen Kopplung
// (physik/kopplung/kopplung.wgsl der Urfassung), nur in diese Szene gelegt. Teil 3 (neu): Staubquellen beim Zerfall und Aufschlag
// der Brocken (Punktquellen mit weichem Rand). Brocken sind für das Gas keine Wand: der Rauch zieht durch sie hindurch.
#include "laser.wgsl"
#include "../kern/raum.wgsl"
#include "../physik/bruch/koerper_feld.wgsl"

struct Kopplung {
  abtrag: vec4f,  // Dampf je Abtrag, Staub je Abtrag, Ausströmgeschwindigkeit [Welt/s], Rückstoßanteil
  heiz: vec4f,    // Rauch-Heizung, T_dampf [K], Ansprechrate, -
};
struct Extra {
  an: vec4f,               // x = Würfel koppeln (0/1), y = Zahl der Punktquellen, z = Staubrate je Punktquelle, w = 1 − e^(−6 dt)
  quelle: array<vec4f, 8>, // Mitte xyz, Radius
  menge: array<vec4f, 2>,  // Menge je Punktquelle (8 Werte)
};

@group(0) @binding(0) var<uniform> V: Volumen;
@group(0) @binding(1) var<uniform> L: Laser;
@group(0) @binding(2) var<uniform> W: Wand;
@group(0) @binding(3) var wand: texture_2d<f32>;
@group(0) @binding(4) var lin: sampler;
@group(0) @binding(5) var<uniform> C: Kopplung;
@group(0) @binding(6) var skal: texture_3d<f32>;
@group(0) @binding(7) var rand_aus: texture_storage_3d<rgba16float, write>;
@group(0) @binding(8) var quell_s: texture_storage_3d<rgba32float, write>;
@group(0) @binding(9) var quell_v: texture_storage_3d<rgba32float, write>;
@group(0) @binding(10) var<uniform> K: Koerper;
@group(0) @binding(11) var feld: texture_3d<f32>;
@group(0) @binding(12) var<uniform> E: Extra;

@compute @workgroup_size(4, 4, 4)
fn koppeln(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= V.n.xyz)) { return; }
  let c = vec3i(id);
  let h = V.mitte.w;
  let x = zelle_zu_welt(V, vec3f(id) + 0.5);
  let uv = wand_uv(W, x.xy);
  let w = textureSampleLevel(wand, lin, uv, 0.0);
  let phiWand = x.z + w.r;
  let phiBoden = x.y - W.mat3.z;
  let phi = min(phiWand, phiBoden);
  let Twand = select(W.mat2.y, w.g, phiWand < phiBoden);
  textureStore(rand_aus, c, vec4f(clamp(phi / h, -64.0, 64.0), Twand, 0.0, 0.0));

  let s = textureLoad(skal, c, 0);
  var qs = vec4f(0.0);
  var qv = vec3f(0.0);
  if (w.b > 0.0 && phiWand > -0.5 * h && phiWand < 2.5 * h) {
    let e = 1.0 / f32(textureDimensions(wand).x);
    let dx = textureSampleLevel(wand, lin, uv + vec2f(e, 0.0), 0.0).r - textureSampleLevel(wand, lin, uv - vec2f(e, 0.0), 0.0).r;
    let dy = textureSampleLevel(wand, lin, uv + vec2f(0.0, e), 0.0).r - textureSampleLevel(wand, lin, uv - vec2f(0.0, e), 0.0).r;
    let nrm = normalize(vec3f(dx, dy, 2.0 * e * W.feld.z));
    let menge = w.b / h;
    let anspr = clamp(menge * C.heiz.z, 0.0, 1.0);
    let dir = normalize(nrm - C.abtrag.w * L.richtung.xyz);
    qs.b += C.abtrag.x * menge;
    qs.a += C.abtrag.y * menge;
    qs.g += (C.heiz.y - s.g) * anspr * 30.0;
    qv += richtung_zu_zelle(V, dir) * (C.abtrag.z / h) * anspr * 30.0;
  }

  // Teil 2: geschnittener Würfel (Feld b = Abtragrate [Welt/s] der frisch verdampften Zellen)
  if (E.an.x > 0.5) {
    let kf = koerper_probe(K, feld, lin, x);
    if (kf.b > 0.0 && kf.r > -0.5 * h && kf.r < 2.5 * h) {
      // Massenausgleich: schnitt.wgsl setzt in frisch verdampften Zellen b = h_k/dt, koerper.wgsl lässt b danach mit e^(−6t) abklingen.
      // Über alle Bilder summiert gäbe das h_k / (1 − e^(−6dt)) ≈ 10 h_k statt der einen abgetragenen Zellschicht h_k (geprüft 08.12.:
      // ohne Ausgleich wurde der ganze Rauchraum weißglühend). Mal (1 − e^(−6dt)) ist die Summe genau h_k – wie beim Wandabtrag.
      let menge = kf.b * E.an.w / h;
      let nrm = koerper_normale(K, feld, lin, x);
      let dir = normalize(nrm - C.abtrag.w * L.richtung.xyz);
      let anspr = clamp(menge * C.heiz.z, 0.0, 1.0);
      qs.b += C.abtrag.x * menge;
      qs.a += C.abtrag.y * menge;
      qs.g += (C.heiz.y - s.g) * anspr * 30.0;
      qv += richtung_zu_zelle(V, dir) * (C.abtrag.z / h) * anspr * 30.0;
    }
  }

  // Teil 3: Staub aus Zerfall und Aufschlag (weicher Rand: (1 − (d/r)²)²)
  for (var i = 0u; i < u32(E.an.y); i++) {
    let q = E.quelle[i];
    let d = length(x - q.xyz) / q.w;
    if (d < 1.0) {
      let k = (1.0 - d * d);
      qs.a += E.an.z * E.menge[i / 4u][i % 4u] * k * k;
    }
  }

  let I = strahl_I(L, x).x;
  qs.g += C.heiz.x * (s.r + s.a) * I;
  textureStore(quell_s, c, qs);
  textureStore(quell_v, c, vec4f(qv, 0.0));
}
