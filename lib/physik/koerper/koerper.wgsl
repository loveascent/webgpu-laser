// Körper: Wärme und Abtrag in einem festen Körper (Ruhegitter, Abstandsfeld φ). Dazu Belegung und Abtrennen für den Bruch.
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

    // Abstrahlung der obersten Schicht
    if (phi > -h) {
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

// ---- Belegung für die Trennprüfung (bruch.js): ein Bit je fester Zelle, dazu Anzahl und höchste Oberflächentemperatur ------
struct Belegung {
  tmax: atomic<u32>,
  fest: atomic<u32>,
  bits: array<atomic<u32>>,
};
@group(0) @binding(6) var<storage, read_write> B: Belegung;

@compute @workgroup_size(4, 4, 4)
fn belegung(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= K.vol.n.xyz)) { return; }
  let z = textureLoad(zein, vec3i(id), 0);
  if (z.r >= 0.0) { return; }
  // nur die abstrahlende Randschicht (wie in schritt): tiefer liegende Wärme ist unsichtbar und hielte den Körper ewig wach
  if (z.r > -K.vol.mitte.w) { atomicMax(&B.tmax, u32(z.g)); }
  let i = id.x + K.vol.n.x * (id.y + K.vol.n.y * id.z);
  atomicOr(&B.bits[i >> 5u], 1u << (i & 31u));
  atomicAdd(&B.fest, 1u);
}

// ---- Abtrennen: nur das eigene Stück bleibt. Eigene Oberfläche = die festen Zellen der Maske samt ihren Nachbarzellen (deren φ
// bleibt). Alles weiter weg wird eindeutig leer (φ ≥ h) – sonst bliebe die Randschicht des anderen Stücks (0 ≤ φ) als Schale stehen.
@group(0) @binding(7) var<storage, read> Maske: array<u32>;

fn in_maske(c: vec3i) -> bool {
  if (any(c < vec3i(0)) || any(c >= vec3i(K.vol.n.xyz))) { return false; }
  let u = vec3u(c);
  let i = u.x + K.vol.n.x * (u.y + K.vol.n.y * u.z);
  return (Maske[i >> 5u] & (1u << (i & 31u))) != 0u;
}

@compute @workgroup_size(4, 4, 4)
fn abtrennen(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= K.vol.n.xyz)) { return; }
  let c = vec3i(id);
  var z = textureLoad(zein, c, 0);
  if (!in_maske(c)) {
    var nah = false;
    for (var k = 0; k < 27; k++) {
      if (in_maske(c + vec3i(k % 3, (k / 3) % 3, k / 9) - 1)) { nah = true; break; }
    }
    if (!nah) { z.r = max(z.r, K.vol.mitte.w); }
    else if (z.r < 0.0) { z.r = 0.5 * K.vol.mitte.w; }
  }
  textureStore(zaus, c, z);
  textureStore(anzeige, c, z);
}
