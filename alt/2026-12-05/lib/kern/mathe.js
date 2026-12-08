// Kern: Vektoren, Quaternionen, Basen. Reine Funktionen auf Arrays, keine Szene-Annahmen.
export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  mix: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

// Rechtshändige Orthonormalbasis [x, y, z] zu einer gegebenen Einheitsachse z: Kreuzprodukt mit der Welt-Hochachse;
// zeigt z fast entlang ±Hochachse, weicht die Rechnung auf die x-Achse aus.
export function basis(z) {
  const hilf = Math.abs(z[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0];
  const x = v3.norm(v3.cross(hilf, z));
  return [x, v3.cross(z, x), z];
}

// Quaternion [x,y,z,w]
export const q = {
  ident: () => [0, 0, 0, 1],
  achse: (n, w) => { const s = Math.sin(w / 2); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(w / 2)]; },
  mul: (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]],
  norm: (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); },
  // Spalten der Drehmatrix (Körper → Welt)
  matrix: ([x, y, z, w]) => [
    [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)],
    [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)],
    [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]],
  // dq/dt = ½ ω ⊗ q  (ω in Weltkoordinaten)
  integrieren: (a, w, dt) => q.norm(q.mul([w[0] * dt / 2, w[1] * dt / 2, w[2] * dt / 2, 1], a)),
};
