// 4×4-Matrizen (spaltenweise, Tiefe 0..1 wie WebGPU) und die Kamera einer Instanz in Ball-Einheiten (Radius 1, Mitte im Ursprung).
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const kreuz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export function persp(fovy, aspect, n, f) {
  const t = 1 / Math.tan(fovy / 2);
  return new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, f / (n - f), -1, 0, 0, n * f / (n - f), 0]);
}
export function lookAt(e, c, up) {
  const z = norm(sub(e, c)), x = norm(kreuz(up, z)), y = kreuz(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]);
}
export function mul4(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
/** Inverse einer spaltenweise abgelegten 4×4-Matrix: Gauß-Jordan auf [M | I] mit Zeilentausch (größter Betrag als Pivot). */
export function inv4(m) {
  const zeilen = [0, 1, 2, 3].map((z) => [m[z], m[4 + z], m[8 + z], m[12 + z], +(z === 0), +(z === 1), +(z === 2), +(z === 3)]);
  for (let s = 0; s < 4; s++) {
    let p = s;
    for (let z = s + 1; z < 4; z++) if (Math.abs(zeilen[z][s]) > Math.abs(zeilen[p][s])) p = z;
    [zeilen[s], zeilen[p]] = [zeilen[p], zeilen[s]];
    const pivot = zeilen[s], k = 1 / pivot[s];
    for (let j = 0; j < 8; j++) pivot[j] *= k;
    for (let z = 0; z < 4; z++) {
      if (z === s) continue;
      const faktor = zeilen[z][s];
      for (let j = 0; j < 8; j++) zeilen[z][j] -= faktor * pivot[j];
    }
  }
  const o = new Float32Array(16);
  for (let z = 0; z < 4; z++) for (let s = 0; s < 4; s++) o[s * 4 + z] = zeilen[z][4 + s];
  return o;
}
/** c = Mitte relativ zur Kamera (m), R = Radius (m), fov im Bogenmaß */
export function instanzKamera(c, R, vor, oben, fov, aspekt) {
  const auge = [-c[0] / R, -c[1] / R, -c[2] / R];
  const dist = Math.hypot(...auge);
  const nah = Math.max(0.0008, (dist - 1.6) * 0.5), fern = dist + 8;
  const vp = mul4(persp(fov, aspekt, nah, fern), lookAt(auge, [auge[0] + vor[0], auge[1] + vor[1], auge[2] + vor[2]], oben));
  return { auge, vp };
}
