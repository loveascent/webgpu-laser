// VFX „Laser trifft Wand“: Strahl auf eine Betonwand mit Abtrag, Glut und Rauch/Feuer (lib/laserwand/szene_wand.js, eingebettet).
// Kette: Strahl → Wandfeld (Wärme, Abtrag) → Kopplung (Dampf, Staub, Heizung) → 3D-Gas → Bild mit Volumen.
// WECHSELWIRKUNG (core/reize.js): meldet die Wand als feste Kapseln, den Strahl und die Einschlagstelle als heiße Reize.
// Der Zielpunkt schwenkt selbst, steht fest am Griff (griffe()) oder folgt der Maus. Bild: linear/HDR, die Karte entwickelt es.
import { erstellen, BODEN, DICKE, QUELLE } from '../../lib/laserwand/szene_wand.js';
import { QUALI } from '../../lib/laser/qualitaet.js';
import { REGLER_START } from '../../lib/laser/regler.js';
import { schwarzkoerperTabelle } from '../../lib/licht/schwarzkoerper.js';

const STUFE = { niedrig: 'handy', mittel: 'laptop', hoch: 'pc', ultra: 'highend' };
const AUFL = { niedrig: 0.5, mittel: 0.7, hoch: 0.9, ultra: 1 };
const STANDARD = { groesse: 1, ziel: 'schwenk', an: 1, P: Math.log10(REGLER_START.P), schwenk: REGLER_START.schwenk,
  gluehen: REGLER_START.gluehen, dampf: REGLER_START.dampf, staub: REGLER_START.staub, wirbel: REGLER_START.wirbel };
const plus = (a, b, f = 1) => a.map((x, i) => x + b[i] * f);
const minus = (a, b) => a.map((x, i) => x - b[i]);

export default {
  radius: -BODEN, platz: 3.4, faellt: false,        // radius = Höhe der Mitte über der Unterkante: die Wand steht auf der Karte
  standard: STANDARD,
  erzeuge: async (raum, vorgabe) => { const w = new LaserWand(raum, vorgabe); await w.baue(); return w; },
};

class LaserWand {
  constructor(raum, vorgabe) {
    this.raum = raum; this.name = vorgabe.name; this.pos = [...vorgabe.pos]; this.vel = [0, 0, 0];
    this.S = { ...STANDARD, ...vorgabe.S };
    this.radius = -BODEN * this.S.groesse; this.szene = null; this.baut = false; this.tot = false;
    this.griffZiel = [0, -0.4, 0]; this.mausZiel = null;   // lokal, auf der Wand
  }
  get s() { return this.S.groesse; }                // halbe Wandbreite in m = Maßstab (lokal: halbe Breite 1)
  zuWelt(l) { return plus(this.pos, l, this.s); }
  zuLokal(w) { return minus(w, this.pos).map((x) => x / this.s); }
  stufeJetzt() { return this.stufe && this.stufe !== 'global' ? this.stufe : this.raum.stufe; }

  async baue() {
    this.baut = true;
    try {
      const gpu = this.raum.gpu;
      this.stufeGebaut = this.stufeJetzt();
      const alt = this.szene; this.szene = null;
      if (alt) { await alt.beenden(); await gpu.device.queue.onSubmittedWorkDone(); for (const r of gpu.verfolgt) r.destroy(); gpu.verfolgt.clear(); }
      const planck = await schwarzkoerperTabelle(gpu);
      const neu = await erstellen(gpu, QUALI[STUFE[this.stufeGebaut]], planck, undefined, { kopflos: true, sonne: this.raum.sonne });
      if (this.tot) return;
      this.szene = neu; this.b = 0;
    } finally { this.baut = false; }
    this.raum.menueNeu?.();
  }

  /** Zielvorgabe (lokal); null = die Szene schwenkt selbst */
  zielVorgabe() {
    if (this.S.ziel === 'griff') return this.griffZiel;
    if (this.S.ziel === 'maus') {
      const st = this.raum.zeiger.strahl;
      const p = st && this.zuLokal(st.o)[2] > 0 ? this.szene.zielen(this.zuLokal(st.o), st.d) : null;
      return (this.mausZiel = p ?? this.mausZiel);
    }
    return null;
  }

  zeichne(enc, k, W, H) {
    const stufe = this.stufeJetzt();
    if (stufe !== this.stufeGebaut && !this.baut) this.baue();
    const sz = this.szene; if (!sz) return null;
    this.radius = -BODEN * this.s;
    const b = Math.max(16, Math.round(W * AUFL[stufe])), h = Math.max(16, Math.round(H * AUFL[stufe]));
    sz.setzeSonne(this.raum.sonne);
    sz.setzeKamera({ pos: this.zuLokal(k.pos), vor: k.vor, rechts: k.rechts, oben: k.oben, tanHalbFov: k.tanHalbFov, breite: b, hoehe: h, zeit: performance.now() / 1000 });
    const R = { ...REGLER_START, P: 10 ** this.S.P, schwenk: this.S.schwenk, gluehen: this.S.gluehen, dampf: this.S.dampf, staub: this.S.staub, wirbel: this.S.wirbel };
    if (this.physik && this.raum.dt > 0) sz.schritt(enc, Math.min(this.raum.dt, 1 / 30), R, !!this.S.an, this.zielVorgabe());
    else sz.werte(R, 0, !!this.S.an, this.zielVorgabe() ?? sz.ziel);
    if (b !== this.b || h !== this.h) { this.raum.kette.vergiss(this.aus); this.b = b; this.h = h; }
    this.aus = sz.zeichnen(enc, null, b, h);
    return this.aus;
  }

  /** Griff am Zielpunkt: Ziehen setzt den Strahl fest auf diese Stelle der Wand */
  griffe() {
    const sz = this.szene; if (!sz) return [];
    return [{ name: 'Laser-Ziel', pos: this.zuWelt(this.S.ziel === 'griff' ? this.griffZiel : sz.ziel), farbe: '#ff8a3d', ziehe: (neu) => this.zieheZiel(neu) }];
  }
  zieheZiel(neu) {
    const sz = this.szene; if (!sz) return;
    // entlang des Blicks auf die Wand legen (der Griff bleibt unter der Maus); Kamera hinter der Wand: senkrecht auf die Wand
    const auge = this.zuLokal(this.raum.kam.pos), l = this.zuLokal(neu), d = minus(l, auge), n = Math.hypot(...d) || 1;
    const p = (auge[2] > 0 ? sz.zielen(auge, d.map((x) => x / n)) : null) ?? sz.zielen([l[0], l[1], 1], [0, 0, -1]);
    this.griffZiel = p;
    if (this.S.ziel !== 'griff') { this.S.ziel = 'griff'; this.raum.menueNeu?.(); }
  }

  reize() {
    const sz = this.szene; if (!sz) return [];
    // Wand fest: drei liegende Kapseln übereinander, Vorderseite bündig mit der Wandfront (eine einzige ragte weit in Feuer und Strahl)
    const r = (1 - BODEN) / 6;
    const aus = [0, 1, 2].map((i) => {
      const y = BODEN + r * (2 * i + 1);
      return { a: this.zuWelt([r - 1, y, -r]), b: this.zuWelt([1 - r, y, -r]), r: r * this.s, fest: true };
    });
    if (this.S.an) {
      const ende = this.zuWelt(sz.ziel);
      aus.push({ a: this.zuWelt(QUELLE), b: ende, r: 0.1 * this.s, T: 3000 });
      aus.push({ a: ende, r: 0.3 * this.s, T: 2500, wind: [0, 1, 0] });
    }
    return aus;
  }

  get gruppen() {
    const w = this.S, r = (k, name, min, max, schritt, info) => ({ k, name, min, max, schritt, wert: w[k], info });
    return [{ id: 'laserwand', titel: 'Effekt', offen: true,
      wahl: [
        { k: 'ziel', name: 'Ziel', optionen: [['schwenk', 'schwenkt selbst'], ['griff', 'steht am Griff'], ['maus', 'folgt der Maus']], wert: w.ziel },
        { k: 'an', name: 'Laser', optionen: [[1, 'an'], [0, 'aus']], wert: w.an },
      ],
      regler: [r('P', 'Leistung (10^x W)', 3, 9, 0.1), r('schwenk', 'Schwenk-Tempo', 0, 2, 0.05), r('gluehen', 'Glut-Belichtung', 0.1, 10, 0.1),
        r('dampf', 'Dampf je Abtrag', 1, 2000, 1), r('staub', 'Staub je Abtrag', 1, 2000, 1), r('wirbel', 'Wirbelverstärkung', 0, 1.5, 0.05),
        r('groesse', 'halbe Wandbreite (m)', 0.4, 2, 0.05)] }];
  }
  set(k, v) {
    if (k === 'ziel' && v === 'griff' && this.S.ziel !== 'griff' && this.szene) this.griffZiel = [...this.szene.ziel];
    this.S[k] = k === 'ziel' ? v : +v;
  }
  get aktionen() { return [{ name: 'Neue Wand', tat: () => this.szene?.neu() }]; }
  neuAufsetzen() { this.pos = [...this.start]; this.szene?.neu(); }
  stats() {
    if (!this.szene) return 'baut …';
    const z = this.szene.ziel;
    return this.S.an ? `Laser an · Ziel x ${(z[0] * this.s).toFixed(2)} m, Höhe ${((z[1] - BODEN) * this.s).toFixed(2)} m` : 'Laser aus';
  }
  async vorFrei() { this.tot = true; await this.szene?.beenden(); }
  frei() { this.raum.kette.vergiss(this.aus); this.szene = null; }
}
