// Bruch: zusammenhängende Materialstücke im Belegungsgitter finden. Ein Körper zerfällt genau dann, wenn sein Material nicht mehr
// zusammenhängt – es gibt keine vorgegebene Schnittebene und keine erzwungene Teilung.
// Verfahren: Cluster-Markierung auf dem Gitter (Hoshen & Kopelman 1976, „Percolation and cluster distribution“), hier als
// Breitensuche über die 6 Flächennachbarn.

/** Bit i der Maske: Zelle i = x + nx·(y + ny·z) ist fest */
export const istFest = (bits, i) => (bits[i >>> 5] >>> (i & 31)) & 1;

/** @returns Stücke, größtes zuerst: { anzahl, zellen: Int32Array, min:[..], max:[..] } (Zellindizes) */
export function stuecke(bits, [nx, ny, nz]) {
  const N = nx * ny * nz, gesehen = new Uint8Array(N), schlange = new Int32Array(N), aus = [];
  const nxy = nx * ny;
  let ende = 0;
  for (let w = 0; w * 32 < N; w++) {
    if (!bits[w]) continue;
    for (let start = w * 32; start < Math.min(N, w * 32 + 32); start++) {
      if (gesehen[start] || !istFest(bits, start)) continue;
      const anfang = ende, min = [nx, ny, nz], max = [-1, -1, -1];
      let lesen = ende;
      schlange[ende++] = start; gesehen[start] = 1;
      while (lesen < ende) {
        const i = schlange[lesen++];
        const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / nxy) | 0;
        if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
        if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
        const rein = (j) => { if (!gesehen[j] && istFest(bits, j)) { gesehen[j] = 1; schlange[ende++] = j; } };
        if (x > 0) rein(i - 1); if (x < nx - 1) rein(i + 1);
        if (y > 0) rein(i - nx); if (y < ny - 1) rein(i + nx);
        if (z > 0) rein(i - nxy); if (z < nz - 1) rein(i + nxy);
      }
      aus.push({ anzahl: ende - anfang, zellen: schlange.slice(anfang, ende), min, max });
    }
  }
  return aus.sort((a, b) => b.anzahl - a.anzahl);
}