// Strahlschnitt: der Laser überstreicht zwischen zwei Bildern eine Fläche (Strahl vorher → Strahl jetzt). Alles, was näher als r an
// dieser Fläche liegt, wird aus dem Abstandsfeld herausgenommen: φ ← max(φ, r − d) (Differenz zweier Abstandsfelder,
// Quilez „3D distance functions“: opSubtraction). Die Fläche sind zwei Dreiecke in der Ruhelage des Körpers; der Abstand zum
// Dreieck ist udTriangle (ebd.). So gibt es auch bei schnellem Ziehen keine Lücken, und ein ruhender Strahl (entartetes Dreieck)
// bohrt ein rundes Loch. Die Schnittflächen werden heiß und glasig; das Abkühlen rechnet koerper.wgsl.
#include "koerper_feld.wgsl"

struct Schnitt {
  p0: vec4f, p1: vec4f,   // Strahl vorher: Anfang, Ende
  q0: vec4f, q1: vec4f,   // Strahl jetzt: Anfang, Ende
  par: vec4f,             // Schnittradius r [m], Temperatur der Schnittfläche [K], dt [s], -
  frei: vec4f,
};

@group(0) @binding(0) var<uniform> K: Koerper;
@group(0) @binding(3) var zein: texture_3d<f32>;
@group(0) @binding(4) var zaus: texture_storage_3d<rgba32float, write>;
@group(0) @binding(5) var anzeige: texture_storage_3d<rgba16float, write>;
@group(0) @binding(8) var<uniform> S: Schnitt;

fn quadrat(v: vec3f) -> f32 { return dot(v, v); }
fn kante(ba: vec3f, pa: vec3f) -> f32 { return quadrat(ba * clamp(dot(ba, pa) / max(quadrat(ba), 1e-12), 0.0, 1.0) - pa); }
// Quilez, udTriangle (auch für entartete Dreiecke: dann zählt der nächste Kantenabstand)
fn dreieck(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> f32 {
  let ba = b - a; let pa = p - a; let cb = c - b; let pb = p - b; let ac = a - c; let pc = p - c;
  let n = cross(ba, ac);
  let innen = sign(dot(cross(ba, n), pa)) + sign(dot(cross(cb, n), pb)) + sign(dot(cross(ac, n), pc)) >= 2.0 && quadrat(n) > 1e-12;
  var q = min(min(kante(ba, pa), kante(cb, pb)), kante(ac, pc));
  if (innen) { q = dot(n, pa) * dot(n, pa) / quadrat(n); }
  return sqrt(q);
}

@compute @workgroup_size(4, 4, 4)
fn schnitt(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= K.vol.n.xyz)) { return; }
  var z = textureLoad(zein, vec3i(id), 0);
  let h = K.vol.mitte.w;
  let r = S.par.x;
  let x = zelle_zu_welt(K.vol, vec3f(id) + 0.5);   // Ruhelage
  let d = min(dreieck(x, S.p0.xyz, S.p1.xyz, S.q1.xyz), dreieck(x, S.p0.xyz, S.q1.xyz, S.q0.xyz));
  if (d < r + 3.0 * h) {
    let neu = max(z.r, r - d);
    if (z.r < 0.0 && neu >= 0.0) { z.b = max(z.b, min(h / max(S.par.z, 1e-3), 1.0)); }   // frisch verdampft: Quelle für Rauch
    z.r = neu;
    if (neu < h) {
      let nah = 1.0 - smoothstep(r, r + 2.5 * h, d);
      z.g = max(z.g, mix(K.mat2.y, S.par.y, nah));
      z.a = max(z.a, nah);
    }
  }
  textureStore(zaus, vec3i(id), z);
  textureStore(anzeige, vec3i(id), z);
}