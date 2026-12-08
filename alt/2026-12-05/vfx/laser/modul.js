// VFX „Laser“: der Todesstern als Werkzeug der Karte. Er trifft jeden schneidbaren Körper (vfx/koerper), den Boden und zeigt auf
// alles dahinter. Der Strahl endet am ersten Material (lib/physik/koerper: Treffer im Belegungsgitter, genau gerechnet auf der GPU).
// Steuerung: Zielmodus (Taste L) – der Strahl folgt der Maus, linke Taste hält Feuer; sonst Zielgriff ziehen, Schwenk oder nächster Effekt.
// Rauch und Feuer entstehen in Gasgebieten, die dem Einschlag folgen (lib/physik/gas); liegt der neue Einschlag weit weg, bleibt der
// alte Rauch in seinem Gebiet stehen, bis er verflogen ist.
import { FesterKoerper } from '../../lib/physik/koerper/koerper.js';
import { Strahl } from '../../lib/physik/strahl/strahl.js';
import { Kopplung } from '../../lib/physik/kopplung/kopplung.js';
import { GasVolumen } from '../../lib/physik/gas/gas.js';
import { VolumenBild } from '../../lib/licht/volumen.js';
import { modul as shader, uniform, binden } from '../../lib/kern/gpu.js';
import { v3, basis } from '../../lib/kern/mathe.js';
import { schwarzkoerperTabelle } from '../../lib/licht/schwarzkoerper.js';
import { rayleigh, linieRGB, RHO, CP, SIGMA_SB } from '../../lib/laser/werte.js';
import { REGLER_START } from '../../lib/laser/regler.js';
import { QUALI } from '../../lib/laser/qualitaet.js';

const hier = (d) => new URL(d, import.meta.url).href;
const STUFE = { niedrig: 'handy', mittel: 'laptop', hoch: 'pc', ultra: 'highend' };
const R_STERN = 0.4;
const GEBIET = 4;              // Kantenlänge eines Gasgebiets (m)
const GEBIETE = 3;             // höchstens so viele gleichzeitig
const NACHLAUF = 12000;        // ms: so lange wird ein Gebiet nach der letzten Quelle noch gerechnet
const STANDARD = { ziel: 'hand', an: 0, P: 8, breite: 0.04, schwenk: 1, gluehen: 1, dampf: 10, staub: 5, wirbel: REGLER_START.wirbel };

export default {
  radius: R_STERN, hoehe: 1.1, platz: 3.4, faellt: false, standard: STANDARD,
  erzeuge: async (raum, vorgabe) => { const l = new Laser(raum, vorgabe); await l.baue(); return l; },
};

class Laser {
  constructor(raum, vorgabe) {
    this.raum = raum; this.name = vorgabe.name; this.pos = [...vorgabe.pos]; this.vel = [0, 0, 0];
    this.S = { ...STANDARD, ...vorgabe.S }; this.radius = R_STERN; this.istLaser = true;
    this.zielPunkt = null; this.quelle = null; this.ende = null; this.feuert = false; this.getroffen = null;
    this.paare = new Map();      // Körper → Strahl-Rechner
    this.gebiete = []; this.phase = 0; this.tot = false;
  }

  async baue() {
    const gpu = this.raum.gpu, d = gpu.device;
    this.planck = await schwarzkoerperTabelle(gpu);
    this.leer = await FesterKoerper.leer(gpu);
    this.aus = await Strahl.erstellen(gpu, {}); this.aus.verbinden(this.leer);
    const m = await shader(gpu, hier('../../lib/bild/fest.wgsl'));
    this.pipeline = d.createRenderPipeline({ label: 'Todesstern', layout: 'auto', vertex: { module: m, entryPoint: 'vollbild' },
      fragment: { module: m, entryPoint: 'stern', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' } });
    this.uF = uniform(gpu, 48, 'stern.fest'); this.uT = uniform(gpu, 64, 'stern');
    this.bg = binden(gpu, this.pipeline, 0, { 0: this.raum.kette.kameraPuffer, 1: this.uF, 6: this.uT });
  }

  get imZielmodus() { return this.raum.zielen.an && this.raum.aktiverLaser() === this; }
  koerperListe() { return this.raum.andere().filter((i) => i.koerper); }

  /** Erster Gegenstand entlang ro + t·rd: { t, koerper: Instanz | null, punkt } */
  erster(ro, rd, mitEffekten = false) {
    let t = 40, koerper = null;
    for (const i of this.koerperListe()) { const ti = i.koerper.treffer(ro, rd, t); if (ti !== null && ti < t) { t = ti; koerper = i; } }
    if (rd[1] < -1e-4) { const tg = -ro[1] / rd[1]; if (tg > 0 && tg < t) { t = tg; koerper = null; } }
    if (mitEffekten) for (const i of this.raum.andere()) {
      if (i.koerper || i.istLaser) continue;
      const oc = v3.sub(ro, i.pos), b = v3.dot(oc, rd), D = b * b - (v3.dot(oc, oc) - i.radius ** 2);
      if (D > 0) { const ti = -b - Math.sqrt(D); if (ti > 0 && ti < t) { t = ti; koerper = null; } }
    }
    return { t, koerper, punkt: v3.add(ro, v3.mul(rd, t)) };
  }

  naechster(liste) {
    let beste = null, d = Infinity;
    for (const i of liste) { const a = v3.len(v3.sub(i.pos, this.pos)); if (a < d) { d = a; beste = i; } }
    return beste;
  }

  /** Zielpunkt und ob gefeuert wird */
  vorgabe(dt) {
    if (this.imZielmodus) {
      const s = this.raum.zeiger.strahl;
      if (s) this.zielPunkt = this.erster(s.o, s.d, true).punkt;
      return [this.zielPunkt, this.raum.zielen.feuert];
    }
    const an = !!+this.S.an;
    if (this.S.ziel === 'schwenk') {
      const i = this.naechster(this.koerperListe()); if (!i) return [this.zielPunkt, an];
      this.phase += dt * this.S.schwenk * 0.5;
      const zu = v3.norm(v3.sub(i.pos, this.pos)), quer = v3.norm(v3.cross(zu, [0, 1, 0]));
      return [v3.add(i.pos, v3.mul(quer, Math.sin(this.phase) * Math.max(...i.halb) * 1.15)), an];
    }
    if (this.S.ziel === 'naechster') {
      const i = this.naechster(this.raum.andere().filter((x) => !x.istLaser)); if (!i) return [this.zielPunkt, an];
      this.phase += dt;
      const w = this.phase;
      return [v3.add(i.pos, v3.mul([Math.sin(w * 0.9) * 0.5, Math.sin(w * 0.55) * 0.35, Math.cos(w * 0.7) * 0.5], i.radius)), an];
    }
    return [this.zielPunkt, an];
  }

  paarFuer(k) {
    let p = this.paare.get(k);
    if (!p) {
      p = { strahl: null }; this.paare.set(k, p);
      Strahl.erstellen(this.raum.gpu, {}).then((s) => { s.verbinden(k); p.strahl = s; });
    }
    return p.strahl;
  }

  ausschalten() {
    const s = this.letzterStrahl; this.letzterStrahl = null;
    if (s) { s.aktiv = false; s.schreiben(); }
  }

  // ---------- Gasgebiete ----------
  async neuesGebiet(mitte) {
    const gpu = this.raum.gpu, stufe = this.stufe && this.stufe !== 'global' ? this.stufe : this.raum.stufe, Q = QUALI[STUFE[stufe]];
    const n = Q.gas[0];
    const gas = await GasVolumen.erstellen(gpu, { n: [n, n, n], groesse: GEBIET, mitte: [...mitte], name: 'laserrauch', schwereModus: 'konstant', oben: [0, 1, 0],
      g: 9.8, T0: 290, alpha: 0.05, newton: 0.06, strahlung: 0.02, zerfallKondensat: 0.2, zerfallStaub: 0.25, Tref: 2600, LRv: 40000, tau: 0.05, latent: 300, Tmax: 5000, vZyklen: Q.zyklen });
    const vol = await VolumenBild.erstellen(gpu, gas, this.leer, this.aus, this.planck);
    return { gas, vol, kopplungen: new Map(), koerper: this.leer, gefuettert: performance.now(), stufe };
  }

  /** Gebiet für einen Einschlag: das passende, sonst nachführen, sonst ein neues (bzw. das älteste umsetzen) */
  gebietFuer(punkt) {
    const h = GEBIET;
    const soll = [punkt[0], Math.max(punkt[1] + h * 0.15, h * 0.47), punkt[2]];
    const abstand = (g) => Math.max(...soll.map((x, i) => Math.abs(x - g.gas.mitte[i])));
    let g = [...this.gebiete].sort((a, b) => abstand(a) - abstand(b))[0];
    if (g && abstand(g) < h * 0.65) {
      if (abstand(g) > h * 0.18) g.gas.verschiebe(soll.map((x, i) => Math.round((x - g.gas.mitte[i]) / g.gas.h)));
      return g;
    }
    if (this.gebiete.length < GEBIETE) {
      if (!this.baut) { this.baut = true; this.neuesGebiet(soll).then((neu) => { if (!this.tot) this.gebiete.push(neu); }).finally(() => { this.baut = false; }); }
      return null;
    }
    g = [...this.gebiete].sort((a, b) => a.gefuettert - b.gefuettert)[0];
    soll.forEach((x, i) => { g.gas.mitte[i] = x; }); g.gas.zuruecksetzen();
    return g;
  }

  kopplungFuer(g, k, strahl) {
    let liste = g.kopplungen.get(k);
    if (!liste) { liste = new Map(); g.kopplungen.set(k, liste); }
    let c = liste.get(strahl);
    if (c === undefined) {
      liste.set(strahl, null);
      Kopplung.erstellen(this.raum.gpu, g.gas, strahl, k).then((neu) => liste.set(strahl, neu));
      return null;
    }
    return c;
  }

  zeichne(enc) {
    const dt = Math.min(this.raum.dt, 1 / 30), jetzt = performance.now();
    this.pos[1] = Math.max(this.pos[1], R_STERN);
    if (!this.zielPunkt) { const i = this.naechster(this.koerperListe()); this.zielPunkt = i ? [...i.pos] : v3.add(this.pos, [2.6, -0.3, 0]); }
    const [ziel, will] = this.vorgabe(dt);
    const richtung = v3.norm(v3.sub(ziel ?? v3.add(this.pos, [1, 0, 0]), this.pos));
    this.richtung = richtung;
    this.quelle = v3.add(this.pos, v3.mul(richtung, R_STERN * 1.15));
    const hit = this.erster(this.quelle, richtung);
    this.ende = hit.punkt;
    this.feuert = !!will && !!this.physik && dt > 0;
    this.getroffen = this.feuert ? hit.koerper : null;

    const R = { ...REGLER_START, P: 10 ** this.S.P, gluehen: this.S.gluehen, dampf: this.S.dampf, staub: this.S.staub, wirbel: this.S.wirbel };
    let strahl = null, koerper = null;
    if (this.getroffen) {
      const k = this.getroffen.koerper;
      const s = this.paarFuer(k);
      if (s) {
        strahl = s; koerper = k;
        s.zielen(this.quelle, this.ende); s.aktiv = true;
        const weit = v3.len(v3.sub(this.ende, this.quelle));
        s.setzen({ leistung: R.P, rayleigh: rayleigh(R), taillenAbstand: R.fokus * weit, farbe: linieRGB(R.lambda), helligkeit: 0,
          taille: Math.max(this.S.breite, 1.5 * k.h) });   // schmaler als 1,5 Zellen kann das Gitter nicht schneiden
        k.setzen({ Tverdampfen: R.Tv, abtrag: CP / (R.Lv * 1e6), waermeleitung: R.alpha, absorption: R.delta * 1e-3,
          heizung: R.A / (RHO * CP), strahlung: R.eps * SIGMA_SB / (RHO * CP) * 1e9, haut: R.haut * 1e-3, bohrMax: R.bohr });
        if (this.letzterStrahl && this.letzterStrahl !== s) this.ausschalten();
        this.letzterStrahl = s;
        this.getroffen.beschiessen(s, this, this.S.gluehen);
        s.schritt(enc, dt);
      }
    }
    if (!strahl) this.ausschalten();

    // Rauch und Feuer
    const quelle = strahl ? this.gebietFuer(this.ende) : null;
    if (quelle) { quelle.gefuettert = jetzt; quelle.koerper = koerper; }
    if (!this.physik || dt <= 0) return null;
    const l = this.raum.licht;
    for (const g of this.gebiete) {
      if (jetzt - g.gefuettert > NACHLAUF) continue;
      const speist = g === quelle;
      const k = speist ? koerper : this.leer, s = speist ? strahl : this.aus;
      const c = this.kopplungFuer(g, k, s); if (!c) continue;
      c.setzen({ dampfJeAbtrag: R.dampf, staubJeAbtrag: R.staub, strahlGeschw: R.jet, Tdampf: R.Tv });
      c.schritt(enc);
      g.gas.setzen({ wirbel: R.wirbel, strahlung: R.kuehl, newton: R.mischen });
      g.gas.schritt(enc, dt);
      const sicht = speist ? koerper : this.leer;
      if (g.bildKoerper !== sicht) { g.vol.koerperSetzen(sicht); g.bildKoerper = sicht; }
      g.vol.strahl = s;
      g.vol.setzen({ planckSkala: 2.8e-5 * R.gluehen, sigmaKond: 40, sigmaStaub: 50, umgebung: 0.12, dampfGluehen: R.dampfGluehen ?? 4,
        kond: [R.albedo, R.albedo * 0.95, R.albedo * 0.9], staub: [R.albedo * 0.85, R.albedo * 0.68, R.albedo * 0.5] });
      g.vol.lichtRechnen(enc, [...l.richtung, 1.6 * l.staerke]);
    }
    return null;
  }
  nachAbgabe() { this.letzterStrahl?.nachAbgabeAusfuehren(); }

  /** Rauchbilder: erst nach den festen Gegenständen, sie enden an deren Abstand */
  zeichneNach(enc, kette, W, H) {
    const jetzt = performance.now(), aus = [], gpu = this.raum.gpu;
    const stufe = this.stufe && this.stufe !== 'global' ? this.stufe : this.raum.stufe, s = QUALI[STUFE[stufe]].volSkala;
    const b = Math.max(16, Math.round(W * s)), h = Math.max(16, Math.round(H * s));
    for (const g of this.gebiete) {
      if (jetzt - g.gefuettert > NACHLAUF || !g.vol.strahl) continue;
      if (g.b !== b || g.h !== h) {
        g.ziele?.forEach((t) => t.destroy());
        g.ziele = ['rgba16float', 'r32float'].map((format) => gpu.device.createTexture({ size: [b, h], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }));
        g.b = b; g.h = h;
      }
      g.vol.ziele(kette.kameraPuffer, kette.abstandAnsicht);
      g.vol.zeichnen(enc, g.ziele);
      aus.push({ tex: g.ziele[0], lt: true, mitte: [...g.gas.mitte], radius: GEBIET * 0.3, verdeckbar: false });
    }
    return aus;
  }

  zeichneFest(pass) {
    if (!this.pipeline) return;
    const q = this.raum.gpu.device.queue, l = this.raum.licht;
    // Schüsselachse (0, sin α, cos α) aufs Ziel drehen
    const dir = this.richtung ?? [1, 0, 0], [b1, b2] = basis(dir), al = Math.atan2(0.57, 0.82);
    const ay = v3.add(v3.mul(dir, Math.sin(al)), v3.mul(b2, Math.cos(al)));
    const az = v3.sub(v3.mul(dir, Math.cos(al)), v3.mul(b2, Math.sin(al)));
    q.writeBuffer(this.uT, 0, new Float32Array([...this.pos, R_STERN, ...b1, 0, ...ay, 0, ...az, 0]));
    q.writeBuffer(this.uF, 0, new Float32Array([...l.richtung, 1.6 * l.staerke, 1, 1, 1, 0, 0.75, 0.8, 0.95, 0.45]));
    pass.setPipeline(this.pipeline); pass.setBindGroup(0, this.bg); pass.draw(3);
  }

  strahlen() {
    if (!this.quelle || !this.ende) return [];
    return [{ a: this.quelle, b: this.ende, breite: this.feuert ? this.S.breite : this.S.breite * 0.35, an: this.feuert,
      farbe: linieRGB(REGLER_START.lambda), hell: this.feuert ? 3 : 1 }];
  }

  griffe() {
    if (!this.ende) return [];
    return [{ name: 'Laser-Ziel', pos: [...this.ende], farbe: '#ff8a3d', ziehe: () => {
      // das Ziel liegt dort, wo die Maus auf eine Fläche zeigt (nicht auf einer gedachten Ebene)
      const s = this.raum.zeiger.strahl; if (!s) return;
      this.zielPunkt = this.erster(s.o, s.d, true).punkt;
      if (this.S.ziel !== 'hand') { this.S.ziel = 'hand'; this.raum.menueNeu?.(); }
    } }];
  }

  reize() {
    if (!this.feuert) return [];
    return [{ a: this.quelle, b: this.ende, r: 0.08, T: 3000 }, { a: this.ende, r: 0.25, T: 2500, wind: [0, 1, 0] }];
  }

  ruht() {
    const jetzt = performance.now();
    return !this.feuert && !+this.S.an && !(this.imZielmodus && this.raum.zielen.feuert) && !this.baut && this.gebiete.every((g) => jetzt - g.gefuettert > NACHLAUF);
  }

  get gruppen() {
    const w = this.S, r = (k, name, min, max, schritt) => ({ k, name, min, max, schritt, wert: STANDARD[k] });
    return [{ id: 'laser', titel: 'Effekt', offen: true,
      wahl: [
        { k: 'ziel', name: 'Ziel (ohne Zielmodus)', optionen: [['hand', 'Zielgriff'], ['schwenk', 'schwenkt über Körper'], ['naechster', 'nächster Effekt']], wert: w.ziel },
        { k: 'an', name: 'Feuer', optionen: [[0, 'nur im Zielmodus'], [1, 'Dauerfeuer']], wert: w.an },
      ],
      regler: [r('P', 'Leistung (10^x W)', 3, 9, 0.1), r('breite', 'Strahlradius (m)', 0.02, 0.2, 0.005), r('schwenk', 'Schwenk-Tempo', 0, 3, 0.05),
        r('gluehen', 'Glut-Belichtung', 0.1, 10, 0.1), r('dampf', 'Dampf je Abtrag', 1, 2000, 1), r('staub', 'Staub je Abtrag', 1, 2000, 1),
        r('wirbel', 'Wirbelverstärkung', 0, 1.5, 0.05)] }];
  }
  set(k, v) { this.S[k] = k === 'ziel' ? v : +v; }
  get aktionen() { return [{ name: '🎯 Zielen (L)', tat: () => { const z = this.raum.zielen; z.an = !(z.an && this.raum.aktiverLaser() === this); this.raum.geaendert(); } }]; }
  neuAufsetzen() { this.pos = [...this.start]; this.zielPunkt = null; this.gebiete.forEach((g) => { g.gas.zuruecksetzen(); g.gefuettert = -1e9; }); }
  stats() {
    const rauch = this.gebiete.filter((g) => performance.now() - g.gefuettert < NACHLAUF).length;
    return `${this.feuert ? (this.getroffen ? `feuert auf ${this.getroffen.name}` : 'feuert') : 'aus'}${rauch ? ` · ${rauch} Rauchgebiet(e)` : ''}`;
  }
  async vorFrei() {
    this.tot = true;
    for (const i of this.koerperListe()) if (i.strahlVon === this) { i.strahl = null; i.strahlVon = null; }
    await this.aus?.beenden();
    for (const p of this.paare.values()) await p.strahl?.beenden();
  }
  frei() { this.gebiete = []; }
}
