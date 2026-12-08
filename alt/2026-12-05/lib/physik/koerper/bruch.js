// Bruch: zusammenhängende Materialstücke im Belegungsgitter finden. Ein Körper zerfällt genau dann, wenn sein Material nicht mehr
// zusammenhängt – es gibt keine vorgegebene Schnittebene und keine erzwungene Teilung.
// Verfahren: Cluster-Markierung auf dem Gitter (Hoshen & Kopelman 1976, „Percolation and cluster distribution“), hier als
// Breitensuche über die 6 Flächennachbarn.

/** Bit i der Maske: Zelle i = x + n·(y + n·z) ist fest */
export const istFest = (bits, i) => (bits[i >>> 5] >>> (i & 31)) & 1;

/** @returns Stücke, größtes zuerst: { anzahl, bits, summe:[x,y,z] (Zellindizes), min:[..], max:[..] } */
export function stuecke(bits, n) {
  const N = n * n * n, gesehen = new Uint8Array(N), schlange = new Int32Array(N), aus = [];
  const schritte = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
  for (let start = 0; start < N; start++) {
    if (gesehen[start] || !istFest(bits, start)) continue;
    const s = { anzahl: 0, bits: new Uint32Array(bits.length), summe: [0, 0, 0], min: [n, n, n], max: [-1, -1, -1] };
    let lesen = 0, ende = 0;
    schlange[ende++] = start; gesehen[start] = 1;
    while (lesen < ende) {
      const i = schlange[lesen++];
      const x = i % n, y = ((i / n) | 0) % n, z = (i / (n * n)) | 0;
      s.anzahl++; s.bits[i >>> 5] |= 1 << (i & 31);
      s.summe[0] += x; s.summe[1] += y; s.summe[2] += z;
      if (x < s.min[0]) s.min[0] = x; if (y < s.min[1]) s.min[1] = y; if (z < s.min[2]) s.min[2] = z;
      if (x > s.max[0]) s.max[0] = x; if (y > s.max[1]) s.max[1] = y; if (z > s.max[2]) s.max[2] = z;
      for (const [dx, dy, dz] of schritte) {
        const a = x + dx, b = y + dy, c = z + dz;
        if (a < 0 || b < 0 || c < 0 || a >= n || b >= n || c >= n) continue;
        const j = a + n * (b + n * c);
        if (!gesehen[j] && istFest(bits, j)) { gesehen[j] = 1; schlange[ende++] = j; }
      }
    }
    aus.push(s);
  }
  return aus.sort((a, b) => b.anzahl - a.anzahl);
}
