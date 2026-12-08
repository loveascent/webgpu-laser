// Strahl: Wo endet er? Erster fester Körper (Kugelverfolgung im Abstandsfeld) oder die Tiefe im Medium,
// an der die optische Tiefe τ = 8 erreicht ist (dann sind > 99.9 % absorbiert). Ein Faden, jedes Bild neu.
#include "strahl_feld.wgsl"
#include "../koerper/koerper_feld.wgsl"

@group(0) @binding(0) var<uniform> S: Strahl;
@group(0) @binding(1) var<uniform> K: Koerper;
@group(0) @binding(2) var feld: texture_3d<f32>;
@group(0) @binding(3) var lin: sampler;
@group(0) @binding(4) var<storage, read_write> T: Treffer;

const WEIT: f32 = 1e4;

@compute @workgroup_size(1)
fn treffer() {
  var out: Treffer;
  out.pos = vec4f(S.quelle.xyz + WEIT * S.richtung.xyz, WEIT);
  out.normale = vec4f(-S.richtung.xyz, 0.0);
  out.info = vec4f(-1.0, -1.0, 0.0, 0.0);
  if (S.quelle.w < 0.5) { T = out; return; }
  let ro = S.quelle.xyz;
  let rd = S.richtung.xyz;
  var tEnde = WEIT;

  // Medium: optische Tiefe numerisch integrieren (Mittelpunktregel) zwischen Ein- und Austritt der Hülle
  if (S.medium2.w > 0.5) {
    let oc = ro - S.medium.xyz;
    let b = dot(oc, rd);
    let disk = b * b - (dot(oc, oc) - S.medium2.z * S.medium2.z);
    if (disk > 0.0) {
      let t0 = max(-b - sqrt(disk), 0.0);
      let t1 = -b + sqrt(disk);
      out.info.x = t0;
      let ds = (t1 - t0) / 1024.0;
      var tau = 0.0;
      for (var i = 0; i < 1024; i++) {
        let t = t0 + (f32(i) + 0.5) * ds;
        tau += medium_kappa(S, ro + t * rd) * ds;
        if (tau > 1.0 && out.info.y < 0.0) { out.info.y = t; }
        if (tau > 8.0) { tEnde = t; break; }
      }
      if (tEnde < WEIT) {
        out.pos = vec4f(ro + tEnde * rd, tEnde);
        out.normale = vec4f(normalize(ro + tEnde * rd - S.medium.xyz), 2.0);
      }
    }
  }

  // Fester Körper davor?
  let tk = koerper_verfolgen(K, feld, lin, ro, rd, tEnde);
  if (tk >= 0.0) {
    let p = ro + tk * rd;
    let f = koerper_probe(K, feld, lin, p + 1.5 * K.vol.mitte.w * koerper_normale(K, feld, lin, p));
    out.pos = vec4f(p, tk);
    out.normale = vec4f(koerper_normale(K, feld, lin, p), 1.0);
    out.info.z = f.b;
  }
  T = out;
}
