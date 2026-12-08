// Starrkörper: Brocken kippen, rutschen, fallen und stoßen aneinander. Löser: Rapier (dimforge, Apache-2.0, nicht im Repo:
// rapier.js lädt ihn lokal oder von jsDelivr). Eine Welt für die Seite, feste Schrittweite 1/60 s.
// Laser-Repo 08.12.: Boden in Höhe `boden` und feste Quader (Betonwand) statt Kartenboden bei y = 0.
import { rapierLaden } from './rapier.js';
let bereit = null;
export function starrWelt({ boden = 0, quader = [] } = {}) {
  return (bereit ??= (async () => {
    try {
      return new StarrWelt(await rapierLaden(), boden, quader);
    } catch (e) { console.warn('Ohne Starrkörper (Rapier nicht geladen):', e.message); return null; }
  })());
}

const v = (a) => ({ x: a[0], y: a[1], z: a[2] });
export const liste = (p) => [p.x, p.y, p.z];

class StarrWelt {
  constructor(R, boden, quader) {
    this.R = R;
    this.welt = new R.World({ x: 0, y: -9.81, z: 0 });
    this.welt.timestep = 1 / 60;
    this.welt.numSolverIterations = 8;
    this.welt.createCollider(R.ColliderDesc.cuboid(60, 1, 60).setTranslation(0, boden - 1, 0).setFriction(0.7));
    for (const q of quader) this.welt.createCollider(R.ColliderDesc.cuboid(...q.halb).setTranslation(...q.mitte).setFriction(0.6));
    this.rest = 0; this.bild = -1;
  }
  /** Körper mit Lage (Bezugspunkt + Drehung); `teile` in Ruhelage, `c0` = Bezugspunkt in Ruhelage */
  neu({ c, c0, dreh, teile, schwebt }) {
    const d = this.R.RigidBodyDesc.dynamic().setTranslation(...c).setRotation({ x: dreh[0], y: dreh[1], z: dreh[2], w: dreh[3] })
      .setGravityScale(schwebt ? 0 : 1).setLinearDamping(schwebt ? 0.7 : 0.02).setAngularDamping(schwebt ? 0.8 : 0.08);
    const rb = this.welt.createRigidBody(d);
    this.formen(rb, c0, teile);
    return rb;
  }
  formen(rb, c0, teile) {
    while (rb.numColliders()) this.welt.removeCollider(rb.collider(0), true);
    for (const t of teile) {
      let d;
      if (t.art === 0) d = this.R.ColliderDesc.cuboid(...t.halb).setTranslation(t.m[0] - c0[0], t.m[1] - c0[1], t.m[2] - c0[2]);
      else {
        const p = new Float32Array(t.punkte.length);
        for (let i = 0; i < p.length; i++) p[i] = t.punkte[i] - c0[i % 3];
        d = this.R.ColliderDesc.convexHull(p);
      }
      if (d) this.welt.createCollider(d.setFriction(0.65).setRestitution(0.05).setDensity(2400), rb);
    }
    rb.wakeUp();
  }
  weg(rb) { if (rb) this.welt.removeRigidBody(rb); }
  setze(rb, p) { rb.setTranslation(v(p), true); }
  tempo(rb, lin, ang) { rb.setLinvel(v(lin), true); if (ang) rb.setAngvel(v(ang), true); }
  /** höchstens einmal je Bild */
  schritt(bild, dt, g) {
    if (bild === this.bild) return;
    this.bild = bild;
    this.welt.gravity = { x: 0, y: -g, z: 0 };
    this.rest = Math.min(this.rest + dt, 0.1);
    while (this.rest >= 1 / 60 - 1e-4) { this.einzelschritt(g); this.rest -= 1 / 60; }
  }
  /**
   * Ein Schritt mit Deckel gegen Wegschleudern (wie „max depenetration velocity“ in PhysX, PxRigidBody::setMaxDepenetrationVelocity,
   * das diese Rapier-Version nicht anbietet): überlappen zwei Stoßkörper beim Entstehen, darf das Auseinanderdrücken keinen Körper
   * je Schritt um mehr als TREIB m/s (bzw. rad/s) schneller machen, als die Schwerkraft erklärt.
   */
  einzelschritt(g) {
    const TREIB = 0.8, dt = this.welt.timestep, alt = new Map();
    const betrag = (a) => Math.hypot(a.x, a.y, a.z);
    this.welt.forEachRigidBody((rb) => {
      const ruht = rb.isSleeping();
      alt.set(rb.handle, [ruht ? 0 : betrag(rb.linvel()), ruht ? 0 : betrag(rb.angvel())]);
    });
    this.welt.step();
    this.welt.forEachRigidBody((rb) => {
      const a = alt.get(rb.handle);
      if (!a) return;
      const [v0, w0] = a, vg = v0 + g * dt + TREIB, wg = w0 + TREIB * 2;
      if (rb.isSleeping()) return;
      const v = rb.linvel(), w = rb.angvel(), v1 = betrag(v), w1 = betrag(w);
      if (v1 > vg) rb.setLinvel({ x: v.x * vg / v1, y: v.y * vg / v1, z: v.z * vg / v1 }, false);
      if (w1 > wg) rb.setAngvel({ x: w.x * wg / w1, y: w.y * wg / w1, z: w.z * wg / w1 }, false);
    });
  }
}