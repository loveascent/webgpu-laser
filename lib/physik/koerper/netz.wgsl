// Körper als Netz: Surface Nets (Gibson 1998, „Constrained elastic surface nets“; Lysenko 2012, „Smooth voxel terrain“) auf der GPU.
// Je Würfel aus 8 Abstandswerten mit Vorzeichenwechsel ein Knoten = Mittel der Nulldurchgänge auf seinen Kanten; je Gitterkante mit
// Vorzeichenwechsel ein Viereck aus den Knoten der 4 Würfel um diese Kante. Das Netz entsteht nur, wenn sich das Material geändert
// hat; danach wird es unverändert gezeichnet (Lage und Drehung kommen aus dem Körper-Uniform, die Temperatur aus der Textur).
#include "koerper_feld.wgsl"

@group(0) @binding(0) var<uniform> K: Koerper;
@group(0) @binding(3) var zein: texture_3d<f32>;
@group(0) @binding(4) var<storage, read_write> V: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> A: array<atomic<u32>, 4>;   // Zeichenauftrag: Ecken, Instanzen, erste Ecke, erste Instanz

fn phi(c: vec3i) -> f32 {
  if (any(c < vec3i(0)) || any(c >= vec3i(K.vol.n.xyz))) { return K.vol.mitte.w; }   // außerhalb: leer
  return textureLoad(zein, c, 0).r;
}

// Knoten des Würfels mit kleinster Ecke c, in Ruhelage
fn knoten(c: vec3i) -> vec3f {
  var w: array<f32, 8>;
  for (var i = 0; i < 8; i++) { w[i] = phi(c + vec3i(i & 1, (i >> 1) & 1, (i >> 2) & 1)); }
  var summe = vec3f(0.0); var n = 0.0;
  for (var a = 0; a < 3; a++) {
    let bit = 1 << u32(a);
    for (var i = 0; i < 8; i++) {
      if ((i & bit) != 0) { continue; }
      let x = w[i]; let y = w[i | bit];
      if ((x < 0.0) == (y < 0.0)) { continue; }
      var e = vec3f(f32(i & 1), f32((i >> 1) & 1), f32((i >> 2) & 1));
      e[a] += x / (x - y);
      summe += e; n += 1.0;
    }
  }
  return zelle_zu_welt(K.vol, vec3f(c) + summe / max(n, 1.0) + 0.5);
}

@compute @workgroup_size(4, 4, 4)
fn netz(@builtin(global_invocation_id) id: vec3u) {
  if (any(id > K.vol.n.xyz)) { return; }
  let p = vec3i(id) - 1;
  let innen = phi(p) < 0.0;
  for (var a = 0; a < 3; a++) {
    var ea = vec3i(0); ea[a] = 1;
    if (innen == (phi(p + ea) < 0.0)) { continue; }
    var eb = vec3i(0); eb[(a + 1) % 3] = 1;
    var ec = vec3i(0); ec[(a + 2) % 3] = 1;
    let v00 = knoten(p - eb - ec); let v10 = knoten(p - ec); let v11 = knoten(p); let v01 = knoten(p - eb);
    let o = atomicAdd(&A[0], 6u);
    if (o + 6u > arrayLength(&V)) { continue; }
    // innen unten → Außennormale +a → gegen den Uhrzeigersinn von +a aus gesehen
    V[o] = vec4f(v00, 1.0); V[o + 3u] = vec4f(v00, 1.0);
    if (innen) {
      V[o + 1u] = vec4f(v10, 1.0); V[o + 2u] = vec4f(v11, 1.0); V[o + 4u] = vec4f(v11, 1.0); V[o + 5u] = vec4f(v01, 1.0);
    } else {
      V[o + 1u] = vec4f(v11, 1.0); V[o + 2u] = vec4f(v10, 1.0); V[o + 4u] = vec4f(v01, 1.0); V[o + 5u] = vec4f(v11, 1.0);
    }
  }
}

// Zahl der Ecken auf die Puffergröße begrenzen und die Auftragsfelder setzen
@compute @workgroup_size(1)
fn deckel() {
  let n = min(atomicLoad(&A[0]), (arrayLength(&V) / 6u) * 6u);
  atomicStore(&A[0], n);
  atomicStore(&A[1], 1u);
}