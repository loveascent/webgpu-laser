// Maus → Punkt und Geschwindigkeit im Raum eines Effekts. Der Zeigerstrahl der Karte (raum.zeiger.strahl: o, d) trifft entweder die Kugel um `mitte`
// (dann der Punkt knapp unter der Oberfläche) oder, wenn er sie verfehlt, den Punkt in Tiefe der Mitte. Geschwindigkeit = Punkt-Bewegung je Sekunde.
export class Zeigerpunkt {
  constructor() { this.alt = null; this.v = [0, 0, 0]; this.punkt = null; }
  /** Rückgabe { punkt, v } in Weltmetern oder null (kein Strahl) */
  bestimme(strahl, mitte, kugelRadius, dt) {
    if (!strahl) { this.alt = null; return null; }
    const o = strahl.o, l = Math.hypot(...strahl.d) || 1, d = strahl.d.map((x) => x / l);
    const m = [0, 1, 2].map((i) => mitte[i] - o[i]);
    const tc = m[0] * d[0] + m[1] * d[1] + m[2] * d[2];
    let t = tc;
    if (kugelRadius > 0) {
      const dist2 = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] - tc * tc;   // Abstand Mitte–Strahl zum Quadrat
      if (dist2 < kugelRadius * kugelRadius) t = tc - Math.sqrt(kugelRadius * kugelRadius - dist2) + 0.25 * kugelRadius;   // vordere Oberfläche, etwas hinein
    }
    const punkt = [0, 1, 2].map((i) => o[i] + d[i] * t);
    this.v = this.alt && dt > 0 ? punkt.map((x, i) => (x - this.alt[i]) / dt) : [0, 0, 0];
    this.alt = punkt; this.punkt = punkt;
    return { punkt, v: this.v };
  }
}
