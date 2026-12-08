// Reizbus: die EINE Schnittstelle für Wechselwirkung zwischen VFX. Kein Effekt kennt einen anderen.
// Jeder laufende Effekt meldet je Bild eine kurze Liste „Reize“ in Weltkoordinaten; jeder Empfänger bekommt nur die, die seine Box berühren.
// Aufwand: CPU, Reize × Empfänger. Ohne zweiten Effekt ist die Liste leer und kostet nichts.
//
//   Reiz = { a:[x,y,z], b?:[x,y,z],   Kugel (nur a) oder Kapsel a–b (Meter)
//            r,                       Radius (Meter)
//            T?: Kelvin,              Hitze (oder Kälte unter 290 K); 0/fehlt = keine Temperaturwirkung
//            wind?: [vx,vy,vz],       Strömung in m/s
//            druck?: m/s,             radiale Strömung von a weg (Druckwelle)
//            nass?: 0..1,             Wasser: kühlt und löscht
//            fest?: bool,             fester Körper (Hindernis)
//            art: Text }              Anzeigename
// Ein Effekt ohne Bus (in einem anderen Projekt) bekommt einfach die leere Liste.
export const T_UMGEBUNG = 290;

const grenzen = (z) => {
  const b = z.b ?? z.a;
  return [0, 1, 2].map((i) => [Math.min(z.a[i], b[i]) - z.r, Math.max(z.a[i], b[i]) + z.r]);
};

/** Abstand eines Punkts zur Oberfläche eines Reizes (negativ = innen) */
export function abstand(p, z) {
  const a = z.a, b = z.b ?? a, ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t, p[2] - a[2] - ab[2] * t) - z.r;
}

/** Reize aller anderen Instanzen, die die Box (Mitte, halbe Kanten) berühren; die nächsten zuerst, höchstens `max`. */
export function reizeFuer(alle, id, mitte, halb, max = 8) {
  const treffer = [];
  for (const z of alle) {
    if (z.von === id) continue;
    const g = grenzen(z);
    if (g.some(([lo, hi], i) => hi < mitte[i] - halb[i] || lo > mitte[i] + halb[i])) continue;
    treffer.push([abstand(mitte, z), z]);
  }
  return treffer.sort((x, y) => x[0] - y[0]).slice(0, max).map((x) => x[1]);
}

/** Wind eines Reizes an einem Punkt (m/s): gerichtet plus radiale Druckwelle */
export function windBei(p, z) {
  const w = z.wind ? [...z.wind] : [0, 0, 0];
  if (z.druck) {
    const d = [p[0] - z.a[0], p[1] - z.a[1], p[2] - z.a[2]], l = Math.hypot(...d) || 1;
    for (let i = 0; i < 3; i++) w[i] += d[i] / l * z.druck;
  }
  return w;
}

/** Kurzbeschreibung für die Oberfläche: „Hitze ← Feuer 1 · Druck ← Explosion 2“ */
export function beschreibe(liste) {
  const s = new Set();
  for (const z of liste) {
    const w = [];
    if (z.T > T_UMGEBUNG + 20) w.push('Hitze'); else if (z.T && z.T < T_UMGEBUNG - 5) w.push('Kälte');
    if (z.nass) w.push('Wasser');
    if (z.druck) w.push('Druck'); else if (z.wind && Math.hypot(...z.wind) > 0.1) w.push('Wind');
    if (z.fest) w.push('Hindernis');
    if (w.length) s.add(`${w.join('+')} ← ${z.art}`);
  }
  return [...s].join(' · ');
}
