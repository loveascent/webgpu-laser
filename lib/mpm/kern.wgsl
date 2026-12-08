// Kern MLS-MPM für schwach kompressible Flüssigkeit (eigener Code, aus dem Verfahren geschrieben).
// Verfahren: Hu, Fang, Ge, Qu, Zhu, Pradhana, Jiang 2018, „A Moving Least Squares Material Point Method with Displacement Discontinuity and Two-Way
// Rigid Body Coupling“ (APIC-Transfer über die affine Matrix C, quadratische B-Spline-Gewichte, Spannungsterm in die Matrix der P2G-Streuung gefaltet);
// Zustandsgleichung nach Tait (Monaghan 1994, Gamma = 7) wie bei Stomakhin et al. 2013 für Wasser; Volumen aus der Gitterdichte (V = m / rho) statt
// eines mitgeführten Jacobi-J (driftfrei: das Teilchenvolumen bleibt an die Masse gebunden); Zähigkeit aus dem symmetrischen Anteil von C.
// Einheiten: eine Gitterzelle = 1, Ruhedichte = 1. Je Teilchen vier Felder (ort, tempo, affin x3), je Gitterknoten Festkomma-Summen (acc) und Ergebnis (gitter).

override NX: i32;
override NY: i32;
override NZ: i32;
const FIX: f32 = 65536.0;   // Festkomma-Faktor der Atomics (WGSL hat keine Gleitkomma-Atomics)

struct Uni {
  dt: f32, masse: f32, steif: f32, gamma: f32,                 // Teilschritt, Teilchenmasse, Tait-Steifigkeit rho0·c0²/gamma, Exponent
  visk: f32, vmax: f32, schwereBetrag: f32, schwereArt: u32,   // dyn. Zähigkeit, Tempolimit, |g|, 0 = Richtung schwere.xyz, 1 = zum Punkt schwere.xyz
  n: u32, zeit: f32, antrieb: f32, mausRate: f32,
  schwere: vec4f,    // xyz Richtung bzw. Punkt der Schwere, w Zugfestigkeit (größter Unterdruck)
  wandMin: vec4f,    // Gebietswände (Zellen): hier und dahinter darf nichts mehr hinaus
  wandMax: vec4f,
  wandV: vec4f,      // Geschwindigkeit der Wand auf der max-Seite (Kolben der Wellenmaschine)
  maus: vec4f,       // xyz Punkt, w Radius
  mausV: vec4f,      // xyz Geschwindigkeit des Punkts, w Stärke 0…1
  modi: array<vec4f, 16>,   // Antriebsfeld: je Mode (a.xyz Beschleunigung, w Kreisfrequenz), (k.xyz Wellenvektor, w Phase)
}

@group(0) @binding(0) var<uniform> u: Uni;
@group(0) @binding(1) var<storage, read_write> ort: array<vec4f>;      // xyz Ort (Zellen), w relative Dichte rho/rho0
@group(0) @binding(2) var<storage, read_write> tempo: array<vec4f>;    // xyz Geschwindigkeit (Zellen/s), w frei
@group(0) @binding(3) var<storage, read_write> affin: array<vec4f>;    // C, drei Spalten je Teilchen
@group(0) @binding(4) var<storage, read_write> acc: array<atomic<i32>>;   // je Knoten: Impuls xyz, Masse (Festkomma)
@group(0) @binding(5) var<storage, read_write> gitter: array<vec4f>;   // je Knoten: Geschwindigkeit xyz, Masse

fn festI(v: f32) -> i32 { return i32(floor(v * FIX + 0.5)); }

struct Gew { w0: vec3f, w1: vec3f, w2: vec3f, basis: vec3i, fx: vec3f }
fn gewichte(x: vec3f) -> Gew {
  var g: Gew;
  let b = floor(x - 0.5);
  g.basis = vec3i(b);
  g.fx = x - b;
  let a = 1.5 - g.fx;
  let c = g.fx - 1.0;
  let d = g.fx - 0.5;
  g.w0 = 0.5 * a * a;
  g.w1 = 0.75 - c * c;
  g.w2 = 0.5 * d * d;
  return g;
}
fn gw(g: Gew, i: i32, j: i32, k: i32) -> f32 {
  var a = g.w0.x; if (i == 1) { a = g.w1.x; } else if (i == 2) { a = g.w2.x; }
  var b = g.w0.y; if (j == 1) { b = g.w1.y; } else if (j == 2) { b = g.w2.y; }
  var c = g.w0.z; if (k == 1) { c = g.w1.z; } else if (k == 2) { c = g.w2.z; }
  return a * b * c;
}
fn knotenNr(g: Gew, i: i32, j: i32, k: i32) -> i32 { return ((g.basis.z + k) * NY + (g.basis.y + j)) * NX + (g.basis.x + i); }
fn imGitter(g: Gew) -> bool {
  return g.basis.x >= 0 && g.basis.y >= 0 && g.basis.z >= 0 && g.basis.x <= NX - 3 && g.basis.y <= NY - 3 && g.basis.z <= NZ - 3;
}

fn spalten(i: u32) -> mat3x3f { return mat3x3f(affin[i * 3u].xyz, affin[i * 3u + 1u].xyz, affin[i * 3u + 2u].xyz); }

@compute @workgroup_size(64)
fn p2g(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= u.n) { return; }
  let o = ort[i];
  let g = gewichte(o.xyz);
  if (!imGitter(g)) { return; }
  let v = tempo[i].xyz;
  let C = spalten(i);
  // Druck: Tait-Zustandsgleichung; Zug (rho < 1) nach unten begrenzt durch schwere.w = Zugfestigkeit (hält die Oberfläche zusammen, wie Oberflächenspannung); Volumen V = m / rho
  let rho = clamp(o.w, 0.0, 2.2);
  let p = max(u.steif * (pow(rho, u.gamma) - 1.0), -u.schwere.w);
  let V = u.masse / max(rho, 1.0);
  // Cauchy-Spannung sigma = -p I + 2 mu D mit D = (C + C^T)/2; Kraftterm der MLS-MPM: Q = -dt · 4 · V · sigma (Gitterweite 1)
  let D = (C + transpose(C)) * 0.5;
  let Q = (mat3x3f(vec3f(p, 0.0, 0.0), vec3f(0.0, p, 0.0), vec3f(0.0, 0.0, p)) - D * (2.0 * u.visk)) * (4.0 * u.dt * V);
  let A = Q + C * u.masse;
  let mv = v * u.masse;
  for (var k = 0; k < 3; k++) {
    for (var j = 0; j < 3; j++) {
      for (var a = 0; a < 3; a++) {
        let w = gw(g, a, j, k);
        let dpos = vec3f(f32(a), f32(j), f32(k)) - g.fx;
        let impuls = (mv + A * dpos) * w;
        let nr = knotenNr(g, a, j, k) * 4;
        atomicAdd(&acc[nr], festI(impuls.x));
        atomicAdd(&acc[nr + 1], festI(impuls.y));
        atomicAdd(&acc[nr + 2], festI(impuls.z));
        atomicAdd(&acc[nr + 3], festI(w * u.masse));
      }
    }
  }
}

// Beschleunigung durch die Schwere, ein Antriebsfeld aus ebenen Wellen (je Mode divergenzfrei, weil a ⟂ k) und die Maus
fn beschleunigung(xn: vec3f) -> vec3f {
  var a = vec3f(0.0);
  if (u.schwereArt == 0u) { a = u.schwere.xyz * u.schwereBetrag; }
  else {
    let d = u.schwere.xyz - xn;
    let r = length(d);
    a = d / max(r, 1e-4) * u.schwereBetrag * min(1.0, r / 3.0);
  }
  if (u.antrieb > 0.0) {
    for (var m = 0; m < 8; m++) {
      let A = u.modi[m * 2];
      let K = u.modi[m * 2 + 1];
      a += A.xyz * (u.antrieb * cos(dot(K.xyz, xn) - A.w * u.zeit + K.w));
    }
  }
  return a;
}

@compute @workgroup_size(64)
fn gitterschritt(@builtin(global_invocation_id) gid: vec3u) {
  let n = i32(gid.x);
  if (n >= NX * NY * NZ) { return; }
  let ix = n % NX;
  let iy = (n / NX) % NY;
  let iz = n / (NX * NY);
  let m = f32(atomicLoad(&acc[n * 4 + 3])) / FIX;
  let imp = vec3f(f32(atomicLoad(&acc[n * 4])), f32(atomicLoad(&acc[n * 4 + 1])), f32(atomicLoad(&acc[n * 4 + 2]))) / FIX;
  atomicStore(&acc[n * 4], 0);
  atomicStore(&acc[n * 4 + 1], 0);
  atomicStore(&acc[n * 4 + 2], 0);
  atomicStore(&acc[n * 4 + 3], 0);
  var v = vec3f(0.0);
  if (m > 1e-5) {
    let xn = vec3f(f32(ix), f32(iy), f32(iz));
    v = imp / m + beschleunigung(xn) * u.dt;
    // Maus: Knoten nahe dem Punkt werden zur Zeigergeschwindigkeit mitgenommen
    if (u.mausV.w > 0.0) {
      let d = length(xn - u.maus.xyz) / u.maus.w;
      if (d < 1.0) {
        let s = (1.0 - d) * (1.0 - d) * u.mausV.w;
        v += (u.mausV.xyz - v) * min(1.0, s * u.mausRate * u.dt);
      }
    }
    // Wände (rutschfrei in der Normalen): nichts darf hinaus, die max-Seite kann sich mit wandV bewegen
    if (xn.x <= u.wandMin.x) { v.x = max(v.x, 0.0); }
    if (xn.y <= u.wandMin.y) { v.y = max(v.y, 0.0); }
    if (xn.z <= u.wandMin.z) { v.z = max(v.z, 0.0); }
    if (xn.x >= u.wandMax.x) { v.x = min(v.x, u.wandV.x); }
    if (xn.y >= u.wandMax.y) { v.y = min(v.y, u.wandV.y); }
    if (xn.z >= u.wandMax.z) { v.z = min(v.z, u.wandV.z); }
  }
  gitter[n] = vec4f(v, m);
}

@compute @workgroup_size(64)
fn g2p(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= u.n) { return; }
  let o = ort[i];
  let g = gewichte(o.xyz);
  if (!imGitter(g)) { return; }
  var v = vec3f(0.0);
  var c0 = vec3f(0.0);
  var c1 = vec3f(0.0);
  var c2 = vec3f(0.0);
  var rho = 0.0;
  for (var k = 0; k < 3; k++) {
    for (var j = 0; j < 3; j++) {
      for (var a = 0; a < 3; a++) {
        let w = gw(g, a, j, k);
        let q = gitter[knotenNr(g, a, j, k)];
        let dpos = vec3f(f32(a), f32(j), f32(k)) - g.fx;
        let wv = q.xyz * w;
        v += wv;
        c0 += wv * dpos.x;
        c1 += wv * dpos.y;
        c2 += wv * dpos.z;
        rho += q.w * w;
      }
    }
  }
  v *= min(1.0, u.vmax / max(length(v), 1e-6));
  var x = o.xyz + v * u.dt;
  // Teilchen bleiben eine Zelle vor den Wänden; was in eine Wand läuft, verliert die Geschwindigkeit in die Wand
  let lo = u.wandMin.xyz + 1.0;
  let hi = u.wandMax.xyz - 1.0;
  if (x.x < lo.x) { x.x = lo.x; v.x = max(v.x, 0.0); }
  if (x.y < lo.y) { x.y = lo.y; v.y = max(v.y, 0.0); }
  if (x.z < lo.z) { x.z = lo.z; v.z = max(v.z, 0.0); }
  if (x.x > hi.x) { x.x = hi.x; v.x = min(v.x, u.wandV.x); }
  if (x.y > hi.y) { x.y = hi.y; v.y = min(v.y, u.wandV.y); }
  if (x.z > hi.z) { x.z = hi.z; v.z = min(v.z, u.wandV.z); }
  ort[i] = vec4f(x, rho);
  tempo[i] = vec4f(v, tempo[i].w);
  affin[i * 3u] = vec4f(c0 * 4.0, 0.0);
  affin[i * 3u + 1u] = vec4f(c1 * 4.0, 0.0);
  affin[i * 3u + 2u] = vec4f(c2 * 4.0, 0.0);
}
