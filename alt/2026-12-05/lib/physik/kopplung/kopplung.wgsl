// Kopplung: übersetzt Strahl + Körper in Randbedingungen und Quellraten eines Gasvolumens.
// Nur hier treffen die Module aufeinander – Gas-Löser, Körper und Strahl bleiben einzeln verwendbar.
//  • Wand:      rand = (φ / h_gas, T_Wand)
//  • Abtrag:    abgetragenes Volumen je Zeit (Rate · Fläche) wird Dampf + Staub mit T_v; der Dampf verlässt
//               die Fläche entlang der Normalen (Knudsen-Schicht, ~ Schallgeschwindigkeit) mit Rückstoßanteil
//               gegen den Strahl.
//  • Medium:    q = κ(h) · I · e^(−τ)  (Chapman-Heizung) → Wärmerate in K/s
//  • Rauch im Strahl absorbiert ebenfalls: q = k_R · (Kondensat + Staub) · I
#include "../strahl/strahl_feld.wgsl"
#include "../koerper/koerper_feld.wgsl"

struct Kopplung {
  abtrag: vec4f,  // Dampf je Abtrag, Staub je Abtrag, Strahlgeschwindigkeit [Welt/s], Rückstoßanteil
  heiz: vec4f,    // Medium-Heizung [K·Welt³/Energie], Rauch-Heizung, Dampftemperatur [K], Ansprechrate [1/s]
  grenze: vec4f,  // größte Heizrate im Medium [K/s], -, -, -
};

@group(0) @binding(0) var<uniform> V: Volumen;
@group(0) @binding(1) var<uniform> S: Strahl;
@group(0) @binding(2) var<storage, read> Tr: Treffer;
@group(0) @binding(3) var<uniform> K: Koerper;
@group(0) @binding(4) var feld: texture_3d<f32>;
@group(0) @binding(5) var lin: sampler;
@group(0) @binding(6) var<uniform> C: Kopplung;
@group(0) @binding(7) var skal: texture_3d<f32>;
@group(0) @binding(8) var rand_aus: texture_storage_3d<rgba16float, write>;
@group(0) @binding(9) var quell_s: texture_storage_3d<rgba32float, write>;
@group(0) @binding(10) var quell_v: texture_storage_3d<rgba32float, write>;

@compute @workgroup_size(4, 4, 4)
fn koppeln(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= V.n.xyz)) { return; }
  let c = vec3i(id);
  let h = V.mitte.w;
  let x = zelle_zu_welt(V, vec3f(id) + 0.5);
  let s = textureLoad(skal, c, 0);
  var qs = vec4f(0.0);
  var qv = vec3f(0.0);

  // Wand
  let kf = koerper_probe(K, feld, lin, x);
  // Boden der Karte (y = 0) ist ebenfalls Wand: Rauch bleibt darüber
  let boden = x.y;
  textureStore(rand_aus, c, vec4f(clamp(min(kf.r, boden) / h, -64.0, 64.0), select(kf.g, K.mat2.y, boden < kf.r), 0.0, 0.0));

  // Abtrag → Dampf + Staub + Strahl
  if (kf.b > 0.0 && kf.r > -0.5 * h && kf.r < 2.5 * h) {
    let menge = kf.b / h;   // abgetragener Volumenanteil je Zelle und Sekunde
    let nrm = koerper_normale(K, feld, lin, x);
    let dir = normalize(nrm - C.abtrag.w * S.richtung.xyz);
    let anspr = clamp(menge * C.heiz.w, 0.0, 1.0);
    qs.b += C.abtrag.x * menge;
    qs.a += C.abtrag.y * menge;
    qs.g += (C.heiz.z - s.g) * anspr * 30.0;
    qv += richtung_zu_zelle(V, dir) * (C.abtrag.z / h) * anspr * 30.0;
  }

  // Strahlheizung im Medium und am Rauch
  let I = strahl_intensitaet(S, Tr, x, K.mat2.x);
  if (I > 0.0) {
    qs.g += min(C.heiz.x * medium_kappa(S, x) * I + C.heiz.y * (s.r + s.a) * I, C.grenze.x);
  }

  textureStore(quell_s, c, qs);
  textureStore(quell_v, c, vec4f(qv, 0.0));
}
