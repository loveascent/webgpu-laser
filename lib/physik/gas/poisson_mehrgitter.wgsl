// Allgemeiner Poisson-Löser ∇²p = b auf einem zellzentrierten 3D-Gitter, geometrisches Mehrgitter (V-Zyklus).
// Quelle: Briggs, Henson, McCormick, „A Multigrid Tutorial“ (2. Aufl., SIAM 2000), Kap. 3–4;
//         Randbehandlung mit Abstandsfeld wie in Bridson, „Fluid Simulation for Computer Graphics“ (2. Aufl.), Kap. 5.
// Ränder: Festkörper (Abstandsfeld < 0) = Neumann (Nachbar fällt aus der Summe), Gitterrand = Dirichlet p = 0
//         (offener Rand, Gas darf hinaus). Dadurch ist das System auf jeder Stufe definit.
// Gedämpfte Gleichung (∇² − κ) p = b: eine kleine Kompressibilität κ = 1/Λ² macht auch abgeschlossene Taschen lösbar.
// Ohne κ hat ein ringsum von Festkörper umschlossenes Gasgebiet mit Quelle (z. B. der Schnittspalt) keine Lösung (reines
// Neumann-Problem, Kompatibilitätsbedingung verletzt) und der Druck wuchs ohne Grenze, bis die Geschwindigkeit NaN wurde.
// Glätter: Rot-Schwarz-Gauß-Seidel in place. Restriktion: Mittel der 8 Kinder. Prolongation: trilinear.

struct Stufe {
  n: vec4u,  // nx, ny, nz (dieser Stufe), Farbe (0/1) für Rot-Schwarz
  h: vec4f,  // h dieser Stufe in Feinzellen (2^l), Feinzellen je Zelle (2^l), Iterationsgewicht ω, κ (1/Feinzelle²)
};

@group(0) @binding(0) var<uniform> S: Stufe;
@group(0) @binding(1) var rand: texture_3d<f32>;                              // Abstandsfeld (feinstes Gitter)
@group(0) @binding(2) var p: texture_storage_3d<r32float, read_write>;        // Lösung dieser Stufe
@group(0) @binding(3) var b: texture_3d<f32>;                                 // rechte Seite dieser Stufe
@group(0) @binding(4) var aus: texture_storage_3d<r32float, write>;
@group(0) @binding(5) var grob: texture_3d<f32>;                              // Lösung der gröberen Stufe

fn fest(c: vec3i) -> bool {
  let f = vec3i((vec3f(c) + 0.5) * S.h.y);
  return textureLoad(rand, f, 0).r < 0.0;
}
fn drin(c: vec3i) -> bool { return all(c >= vec3i(0)) && all(c < vec3i(S.n.xyz)); }

// Summe der Nachbarwerte und Anzahl der nicht-festen Nachbarn (Gitterrand zählt mit Wert 0)
fn nachbarn(c: vec3i) -> vec2f {
  var sum = 0.0; var anz = 0.0;
  for (var k = 0; k < 6; k++) {
    var d = vec3i(0);
    d[k / 2] = select(-1, 1, (k & 1) == 1);
    let q = c + d;
    if (!drin(q)) { anz += 1.0; continue; }
    if (fest(q)) { continue; }
    sum += textureLoad(p, q).r;
    anz += 1.0;
  }
  return vec2f(sum, anz);
}

@compute @workgroup_size(4, 4, 4)
fn glaetten(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= S.n.xyz)) { return; }
  let c = vec3i(id);
  if (((id.x + id.y + id.z) & 1u) != S.n.w) { return; }
  if (fest(c)) { textureStore(p, c, vec4f(0.0)); return; }
  let nb = nachbarn(c);
  let h2 = S.h.x * S.h.x;
  let gs = (nb.x - h2 * textureLoad(b, c, 0).r) / max(nb.y + h2 * S.h.w, 1.0e-3);
  let alt = textureLoad(p, c).r;
  textureStore(p, c, vec4f(mix(alt, gs, S.h.z)));
}

@compute @workgroup_size(4, 4, 4)
fn residuum(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= S.n.xyz)) { return; }
  let c = vec3i(id);
  if (fest(c)) { textureStore(aus, c, vec4f(0.0)); return; }
  let nb = nachbarn(c);
  let lap = (nb.x - (nb.y + S.h.x * S.h.x * S.h.w) * textureLoad(p, c).r) / (S.h.x * S.h.x);
  textureStore(aus, c, vec4f(textureLoad(b, c, 0).r - lap));
}

// Aufruf auf der GROBEN Stufe: b = Residuum der feinen Stufe, aus = rechte Seite grob, p = Lösung grob (wird genullt)
@compute @workgroup_size(4, 4, 4)
fn restriktion(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= S.n.xyz)) { return; }
  let c = vec3i(id);
  let nf = vec3i(textureDimensions(b));
  var sum = 0.0;
  for (var k = 0; k < 8; k++) {
    let f = min(2 * c + vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1), nf - 1);
    sum += textureLoad(b, f, 0).r;
  }
  textureStore(aus, c, vec4f(sum * 0.125));
  textureStore(p, c, vec4f(0.0));
}

// Aufruf auf der FEINEN Stufe: p += trilinear interpolierte Grob-Korrektur
@compute @workgroup_size(4, 4, 4)
fn prolongation(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= S.n.xyz)) { return; }
  let c = vec3i(id);
  if (fest(c)) { return; }
  let ng = vec3i(textureDimensions(grob));
  let x = (vec3f(c) + 0.5) * 0.5 - 0.5;
  let b0 = vec3i(floor(x));
  let t = x - floor(x);
  var e = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    let q = b0 + o;
    let w = mix(1.0 - t, t, vec3f(o));
    var v = 0.0;
    if (all(q >= vec3i(0)) && all(q < ng)) { v = textureLoad(grob, q, 0).r; }
    e += w.x * w.y * w.z * v;
  }
  textureStore(p, c, vec4f(textureLoad(p, c).r + e));
}
