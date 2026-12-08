// VFX „Laser“: Todesstern-Strahl auf einen schneidbaren Gesteinsmond mit Rauch und Feuer (lib/laser/szene_mond.js, eingebettet).
// Kette: Strahl → Körper (Abstandsfeld, Wärme, Abtrag, Bruch) → Kopplung (Dampf, Staub, Heizung) → 3D-Gas → Volumenbild.
// WECHSELWIRKUNG (core/reize.js): meldet den Strahl als heiße Kapsel und die Einschlagstelle (zündet Gras, schmilzt Schnee, heizt Gas),
// dazu den Mond als festen Körper. Das Ziel kann der Mond, die Maus oder der nächste andere Effekt sein.
import { erstellen, vorgaben } from '../../lib/laser/szene_mond.js';
import { QUALI } from '../../lib/laser/qualitaet.js';
import { REGLER_START } from '../../lib/laser/regler.js';
import { schwarzkoerperTabelle } from '../../lib/licht/schwarzkoerper.js';

const STUFE = { niedrig: 'handy', mittel: 'laptop', hoch: 'pc', ultra: 'highend' };
const MOND = 0.8;                         // Mondradius in Szenen-Einheiten
const STERN = [-3.4, 1.25, 1.3], STERN_R = 0.42;
const plus = (a, b, f = 1) => a.map((x, i) => x + b[i] * f);
const minus = (a, b) => a.map((x, i) => x - b[i]);
const laenge = (a) => Math.hypot(...a);

export default {
  radius: 0.9, platz: 3.4, faellt: false, hoehe: 0.9,
  standard: { groesse: 0.9, ziel: 'schneiden', P: Math.log10(vorgaben.P), schwenk: vorgaben.schwenk, gluehen: 1, dampf: vorgaben.dampf, staub: vorgaben.staub },
  erzeuge: async (raum, vorgabe) => { const l = new Laser(raum, vorgabe); await l.baue(); return l; },
};

class Laser {
  constructor(raum, vorgabe) {
    this.raum = raum; this.name = vorgabe.name; this.pos = [...vorgabe.pos]; this.vel = [0, 0, 0]; this.anzeigeWerte = true;
    this.standard = this.modulStandard();
    this.S = { ...this.standard, ...vorgabe.S };
    this.radius = this.S.groesse; this.szene = null; this.baut = false; this.zielPunkt = null; this.tot = false;
  }
  modulStandard() { return { groesse: 0.9, ziel: 'schneiden', P: Math.log10(vorgaben.P), schwenk: vorgaben.schwenk, gluehen: 1, dampf: vorgaben.dampf, staub: vorgaben.staub }; }
  get s() { return this.radius / MOND; }
  zuWelt(l) { return plus(this.pos, l, this.s); }
  zuLokal(w) { return minus(w, this.pos).map((x) => x / this.s); }

  async baue() {
    this.baut = true;
    try {
      const gpu = this.raum.gpu;
      this.stufeGebaut = this.stufe && this.stufe !== 'global' ? this.stufe : this.raum.stufe;
      const alt = this.szene; this.szene = null;
      if (alt) { await alt.beenden(); await gpu.device.queue.onSubmittedWorkDone(); for (const r of gpu.verfolgt) r.destroy(); gpu.verfolgt.clear(); this.planck = null; }
      this.planck = await schwarzkoerperTabelle(gpu);
      const neu = await erstellen(gpu, QUALI[STUFE[this.stufeGebaut]], this.planck, undefined,
        { kopflos: true, strahlHell: 3, sonne: this.raum.sonne, ts: { mitte: STERN, r: STERN_R } });
      if (this.tot) return;
      this.szene = neu; this.b = 0;
    } finally { this.baut = false; }
    this.raum.menueNeu?.();
  }

  /** Zielpunkt in Weltkoordinaten; null = Schwenk über den Mond */
  ziel(k) {
    if (this.S.ziel === 'maus') {
      const strahl = this.raum.zeiger.strahl; if (!strahl) return this.zielPunkt;
      let t = strahl.d[1] < -0.02 ? -strahl.o[1] / strahl.d[1] : 30;             // Boden der Karte
      for (const i of this.raum.andere()) {                                       // oder ein Effekt davor
        const oc = minus(strahl.o, i.pos), b = oc.reduce((s, x, n) => s + x * strahl.d[n], 0), D = b * b - (laenge(oc) ** 2 - i.radius ** 2);
        if (D > 0) { const ti = -b - Math.sqrt(D); if (ti > 0 && ti < t) t = ti; }
      }
      return (this.zielPunkt = plus(strahl.o, strahl.d, Math.min(t, 60)));
    }
    if (this.S.ziel === 'naechster') {
      let beste = null, d = Infinity;
      for (const i of this.raum.andere()) { const a = laenge(minus(i.pos, this.pos)); if (a < d) { d = a; beste = i; } }
      if (!beste) return null;
      const w = performance.now() / 1000;                                         // langsam über das Ziel streichen
      return plus(beste.pos, [Math.sin(w * 0.9) * 0.5, Math.sin(w * 0.55) * 0.35, Math.cos(w * 0.7) * 0.5], beste.radius);
    }
    return null;
  }

  zeichne(enc, k, W, H) {
    const stufe = this.stufe && this.stufe !== 'global' ? this.stufe : this.raum.stufe;
    if (stufe !== this.stufeGebaut && !this.baut) this.baue();
    const sz = this.szene; if (!sz) return null;
    if (this.radius !== this.S.groesse) { this.radius = this.S.groesse; }
    const s = this.s, Q = QUALI[STUFE[this.stufeGebaut]];
    const aufl = { niedrig: 0.5, mittel: 0.7, hoch: 0.9, ultra: 1 }[stufe];
    const b = Math.max(16, Math.round(W * aufl)), h = Math.max(16, Math.round(H * aufl));
    sz.setzeSonne(this.raum.sonne);
    sz.setzeKamera({ pos: this.zuLokal(k.pos), vor: k.vor, rechts: k.rechts, oben: k.oben, tanHalbFov: k.tanHalbFov, breite: b, hoehe: h, zeit: performance.now() / 1000, belichtung: 1 });
    if (this.physik && this.raum.dt > 0) {
      const zw = this.ziel(k);
      const R = { ...REGLER_START, ...vorgaben, P: 10 ** this.S.P, schwenk: this.S.schwenk, gluehen: this.S.gluehen, dampf: this.S.dampf, staub: this.S.staub };
      sz.schritt(enc, Math.min(this.raum.dt, 1 / 30), R, true, zw ? this.zuLokal(zw) : null);
      this.zielWelt = zw;
    }
    if (b !== this.b || h !== this.h) { this.raum.kette.vergiss(this.aus); this.b = b; this.h = h; }
    const [farbe] = sz.zeichnen(enc, null, b, h, Q);
    this.aus = farbe;
    return farbe;
  }
  nachAbgabe() { this.szene?.nachAbgabe(); }

  reize() {
    const sz = this.szene; if (!sz) return [];
    const aus = [];
    if (!sz.geteilt) aus.push({ a: [...this.pos], r: this.radius, fest: true });
    if (sz.strahl.aktiv) {
      const q = this.zuWelt(sz.strahl.quelle), ti = sz.strahl.treffInfo;
      const ende = ti.art > 0.5 ? this.zuWelt(ti.pos) : (this.zielWelt ?? this.zuWelt(plus(sz.strahl.quelle, sz.strahl.richtung, 5)));
      aus.push({ a: q, b: ende, r: 0.1 * this.s, T: 3000 });
      aus.push({ a: ende, r: 0.3 * this.s, T: 2500, wind: [0, 1, 0] });
    }
    return aus;
  }

  get gruppen() {
    const d = this.standard, r = (k, name, min, max, schritt, info) => ({ k, name, min, max, schritt, wert: d[k], info });
    return [{ id: 'laser', titel: 'Effekt', offen: true,
      wahl: [{ k: 'ziel', name: 'Ziel', optionen: [['schneiden', 'Mond schneiden'], ['maus', 'folgt der Maus'], ['naechster', 'nächster Effekt']], wert: d.ziel }],
      regler: [r('P', 'Leistung (10^x W)', 3, 9, 0.1), r('schwenk', 'Schwenk-Tempo', 0, 3, 0.05), r('gluehen', 'Glut-Belichtung', 0.1, 6, 0.1),
        r('dampf', 'Dampf je Abtrag', 1, 200, 1), r('staub', 'Staub je Abtrag', 1, 200, 1), r('groesse', 'Mondradius (m)', 0.4, 2, 0.05)] }];
  }
  set(k, v) { this.S[k] = k === 'ziel' ? v : +v; }
  get aktionen() { return [{ name: 'Neuer Mond', tat: () => this.baue() }]; }
  neuAufsetzen() { this.pos = [...this.start]; this.baue(); }
  stats() { return this.szene ? this.szene.status() : 'baut …'; }
  async vorFrei() { this.tot = true; await this.szene?.beenden(); }
  frei() { this.raum.kette.vergiss(this.aus); this.szene = null; }
}
