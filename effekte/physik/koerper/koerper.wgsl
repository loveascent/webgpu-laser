// Körper: Wärme und Abtrag in einem festen Körper (Ruhegitter, Abstandsfeld φ).
// Energiebilanz je Zelle:  ρc ∂T/∂t = ∇·(k∇T) + q_Strahl − εσ(T⁴ − T_u⁴)·A/V
//   q_Strahl = a · I · e^(−s/δ) / δ        (Absorption in einer Schicht der Dicke δ, s = Tiefe)
// Abtrag (Verdampfen): Energie oberhalb T_v geht in die Verdampfungswärme L:
//   Δφ = h · c (T − T_v) / L,  T ← T_v       → die Oberfläche wandert nach innen (Pegelmengen-Methode,
//   Osher & Sethian 1988); kein Skript für den Schnitt – er folgt aus der Energie.
// Danach Lipschitz-Bedingung |∇φ| ≤ 1 im Inneren erzwingen (φ_i ≥ max φ_Nachbar − h), damit φ ein Abstandsfeld
// bleibt und die Kugelverfolgung sicher ist.
#include "koerper_feld.wgsl"
#include "../strahl/strahl_feld.wgsl"

@group(0) @binding(0) var<uniform> K: Koerper;
@group(0) @binding(1) var<uniform> S: Strahl;
@group(0) @binding(2) var<storage, read> Tr: Treffer;
@group(0) @binding(3) var zein: texture_3d<f32>;
@group(0) @binding(4) var zaus: texture_storage_3d<rgba32float, write>;
@group(0) @binding(5) var anzeige: texture_storage_3d<rgba16float, write>;

fn ld(c: vec3i) -> vec4f { return textureLoad(zein, clamp(c, vec3i(0), vec3i(K.vol.n.xyz) - 1), 0); }

// Welche Teil-Lage gilt für diese Ruhelage-Position?
fn teil_von(x0: vec3f) -> Teil {
  let t0 = K.teil[0];
  if (t0.c0.w == 0.0) { return t0; }
  let s = sign(dot(K.ebene.xyz, x0) - K.ebene.w);
  if (s == sign(t0.c0.w)) { return t0; }
  return K.teil[1];
}
fn welt_von(t: Teil, x0: vec3f) -> vec3f {
  let d = x0 - t.c0.xyz;
  return t.c.xyz + t.m0.xyz * d.x + t.m1.xyz * d.y + t.m2.xyz * d.z;
}

@compute @workgroup_size(4, 4, 4)
fn schritt(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= K.vol.n.xyz)) { return; }
  let c = vec3i(id);
  let h = K.vol.mitte.w;
  let dt = K.mat3.y;
  let Tu = K.mat2.y;
  var z = textureLoad(zein, c, 0);   // φ, T, Abtragrate, Schmelzgrad
  var phi = z.r; var T = z.g; var rate = z.b * exp(-dt * 6.0); var schmelz = z.a;

  var tmax = Tu; var phimax = -1e9; var lap = 0.0; var ratemax = 0.0;
  for (var k = 0; k < 6; k++) {
    var d = vec3i(0); d[k / 2] = select(-1, 1, (k & 1) == 1);
    let n = ld(c + d);
    phimax = max(phimax, n.r);
    ratemax = max(ratemax, n.b);
    if (n.r < 0.5 * h) { tmax = max(tmax, n.g); }
    if (n.r < 0.0) { lap += n.g - T; }
  }

  if (phi < 0.5 * h) {
    // Strahlheizung (Strahl in Welt, Zelle in Ruhelage → Weltlage des eigenen Teils)
    let x0 = zelle_zu_welt(K.vol, vec3f(id) + 0.5);
    let x = welt_von(teil_von(x0), x0);
    // Eindringtiefe: physikalisch δ, im Gitter mindestens 1,5 Zellen (sonst liegt keine Zelle innerhalb weniger δ unter der Fläche und das
    // Bohren hinge davon ab, ob zufällig eine Zellmitte dort liegt – grobe Gitter bohrten dadurch viel langsamer).
    // Normierung (1 − e^(−h/ε))/h: die Summe über die Zellen entlang der Normalen ergibt genau den Strahlfluss (Energieerhaltung).
    let delta = max(K.mat2.x, 1.5 * h);
    let f = strahl_feld(S, x);
    var tiefe = max(-phi, 0.0);
    if (Tr.normale.w > 0.5 && Tr.normale.w < 1.5) { tiefe = max(tiefe, f.y - Tr.pos.w); }
    let q = f.x * exp(-tiefe / delta) * (1.0 - exp(-h / delta)) / h;
    T += K.mat3.x * q * dt;

    // Wärmeleitung (explizit, stabil für D·dt/h² ≤ 1/6)
    if (phi < 0.0) { T += min(K.mat.z * dt / (h * h), 0.16) * lap; }

    // Abstrahlung der obersten Schicht – nach dem Bruch auch die frische Schnittfläche (sie liegt in der Bruchebene)
    let schnitt = K.teil[0].c0.w != 0.0 && abs(dot(K.ebene.xyz, x0) - K.ebene.w) < 1.2 * h;
    // frische Schnittfläche glüht nach dem Bruch (heißes Innere), klingt über einige Sekunden ab
    if (schnitt && K.mat4.y > 0.0) { T = max(T, 2600.0 * exp(-0.45 * max(K.mat3.z - K.mat4.y, 0.0))); }
    if (phi > -h || schnitt) {
      let T4 = T * T * T * T - Tu * Tu * Tu * Tu;
      T = max(T - K.mat.w * 1e-9 * T4 * dt / max(K.mat4.x, 1e-6), min(T, Tu));
    }

    // Schmelzen hinterlässt Schlacke (bleibt sichtbar), Verdampfen trägt ab
    schmelz = max(schmelz, smoothstep(K.mat2.z - 150.0, K.mat2.z + 150.0, T));
    if (T > K.mat.x) {
      let dphi = h * (T - K.mat.x) * K.mat.y;
      phi += dphi;
      rate = max(rate, dphi / dt);
      T = K.mat.x;
    }
  } else {
    // Außen: Temperatur der nahen Wand fortsetzen (für Darstellung und Gas-Kopplung), sonst Umgebung
    T = select(Tu, tmax, phi < 1.5 * h);
    rate = max(rate, 0.85 * ratemax * step(phi, 2.5 * h));
  }

  // Lipschitz im Inneren: Fläche, die zurückweicht, zieht das innere Abstandsfeld mit
  if (phi < 0.0) { phi = max(phi, phimax - h); }

  let o = vec4f(phi, T, rate, schmelz);
  textureStore(zaus, c, o);
  textureStore(anzeige, c, o);
}

// ---- Bruch erkennen: feste Zellen in der Schnittschicht zählen, Masse und Schwerpunkt je Seite -----------------
struct Zaehler {
  schicht: atomic<u32>,
  plus: array<atomic<u32>, 4>,   // Anzahl, Σx, Σy, Σz (Zellindizes)
  minus: array<atomic<u32>, 4>,
};
@group(0) @binding(6) var<storage, read_write> Z: Zaehler;

@compute @workgroup_size(4, 4, 4)
fn zaehlen(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= K.vol.n.xyz)) { return; }
  let phi = textureLoad(zein, vec3i(id), 0).r;
  if (phi >= 0.0) { return; }
  let x0 = zelle_zu_welt(K.vol, vec3f(id) + 0.5);
  let a = dot(K.ebene.xyz, x0) - K.ebene.w;
  if (abs(a) < 1.5 * K.vol.mitte.w) { atomicAdd(&Z.schicht, 1u); }
  if (a >= 0.0) {
    atomicAdd(&Z.plus[0], 1u); atomicAdd(&Z.plus[1], id.x); atomicAdd(&Z.plus[2], id.y); atomicAdd(&Z.plus[3], id.z);
  } else {
    atomicAdd(&Z.minus[0], 1u); atomicAdd(&Z.minus[1], id.x); atomicAdd(&Z.minus[2], id.y); atomicAdd(&Z.minus[3], id.z);
  }
}
