// VFX „Laser“: Waffe der Karte – Todesstern (steht in der Welt) oder Handlaser (wird an der Kamera gehalten). Er trifft jeden
// schneidbaren Körper (vfx/koerper) und trägt heraus, was er überstreicht (bis zur eingestellten Tiefe hinter dem ersten Treffer).
// Steuerung ohne Modus: auf einem Körper drücken = Feuer, ziehen = Schnitt entlang der Maus (core/ui.js, Waffenleiste); dazu
// Zeichnen-und-Abfahren, Angriffsmuster, Zielmodus (L), Zielgriff, Schwenk, nächster Effekt.
// Funken und Staub sind freie Teilchen (lib/teilchen). Wahlweise statt dessen Rauch und Feuer in Gasgebieten (lib/physik/gas).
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
const STANDARD = { ziel: 'hand', an: 0, P: 8, breite: 0.04, tiefe: 12, tempo: 2.5, stoss: 1.2, waffe: 'stern', muster: 'gitter', rauch: 'teilchen', richtung: 'blick',
  schwenk: 1, gluehen: 1, dampf: 10, staub: 5, wirbel: REGLER_START.wirbel };
const KREUZ = (a, b) => v3.cross(a, b);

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
    this.vorher = null;          // Strahl des letzten Bildes (für die überstrichene Fläche)
    this.auftrag = null;         // Abfahren einer Zeichnung oder eines Angriffsmusters
    this.zielWeite = 8;          // Abstand des letzten Mausziels (für Ziele im Leeren)
    this.funkenRest = 0;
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
    this.pistole = d.createRenderPipeline({ label: 'Handlaser', layout: 'auto', vertex: { module: m, entryPoint: 'vollbild' },
      fragment: { module: m, entryPoint: 'pistole', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' } });
    this.uF = uniform(gpu, 48, 'stern.fest'); this.uT = uniform(gpu, 64, 'stern');
    this.bg = binden(gpu, this.pipeline, 0, { 0: this.raum.kette.kameraPuffer, 1: this.uF, 6: this.uT });
    this.bgPistole = binden(gpu, this.pistole, 0, { 0: this.raum.kette.kameraPuffer, 1: this.uF, 6: this.uT });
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

  get gedrueckt() { return this.raum.hand.druck && this.raum.aktiverLaser() === this; }

  /** Ziel unter der Maus: die Fläche eines Körpers; daneben ein Punkt in der Tiefe des letzten Treffers – so läuft der Schnitt glatt
      über die Kante hinaus, statt auf den Boden dahinter zu springen. `boden`: beim bloßen Zielen zählt auch der Boden. */
  mausZiel(boden = false) {
    const s = this.raum.zeiger.strahl; if (!s) return this.zielPunkt;
    const h = this.erster(s.o, s.d, true);
    if (h.koerper) { this.zielWeite = h.t; return h.punkt; }
    if (boden && h.t < 39.9) return h.punkt;
    return v3.add(s.o, v3.mul(s.d, this.zielWeite));
  }

  /** Zielpunkt, ob gefeuert wird und ob der Strahl gegenüber dem letzten Bild gesprungen ist */
  vorgabe(dt) {
    if (this.gedrueckt || this.imZielmodus) { this.auftrag = null; return [this.mausZiel(this.imZielmodus), this.gedrueckt || this.raum.zielen.feuert]; }
    if (this.auftrag) return this.abfahren(dt);
    const an = !!+this.S.an;
    if (this.S.ziel === 'schwenk') {
      const i = this.naechster(this.koerperListe()); if (!i) return [this.zielPunkt, an];
      this.phase += dt * this.S.schwenk * 0.5;
      const zu = v3.norm(v3.sub(i.pos, this.pos)), quer = v3.norm(KREUZ(zu, [0, 1, 0]));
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

  // ---------- Zeichnen-und-Abfahren, Angriff ----------
  /** Weg: Punkte [{ p: Weltpunkt, koerper?, ruhe?, an }] – `an` = Strahl an auf der Strecke ZU diesem Punkt */
  fahre(punkte, mehr = {}) {
    if (punkte.length < 2) return;
    this.auftrag = { punkte, i: 1, ort: null, ...mehr }; this.vorher = null; this.raum.geaendert();
  }
  halt() { this.auftrag = null; this.vorher = null; this.raum.geaendert(); }
  wegPunkt(q) { return q.koerper?.koerper && q.ruhe ? q.koerper.koerper.zuWelt(q.ruhe) : q.p; }

  abfahren(dt) {
    const a = this.auftrag;
    if (a.warten > 0) { a.warten -= dt; return [this.zielPunkt, false, true]; }
    if (a.i >= a.punkte.length) {
      if (!a.angriff || !this.naechsteRunde(a.angriff)) { this.auftrag = null; this.raum.menueNeu?.(); }
      return [this.zielPunkt, false, true];
    }
    const soll = this.wegPunkt(a.punkte[a.i]), an = a.punkte[a.i].an;
    a.ort ??= this.wegPunkt(a.punkte[a.i - 1]);
    const d = v3.sub(soll, a.ort), l = v3.len(d), weg = Math.max(0.1, this.S.tempo) * dt;
    if (!an) { a.ort = soll; a.i++; return [soll, false, true]; }     // Sprung mit ausgeschaltetem Strahl
    if (l <= weg) { a.ort = soll; a.i++; } else a.ort = v3.add(a.ort, v3.mul(d, weg / l));
    return [a.ort, true];
  }

  /** Angriff auf einen Körper samt seiner Stücke, bis das größte Stück klein genug ist */
  angreifen(ziel) {
    const stamm = ziel.stamm ?? ziel;
    this.auftrag = null;
    this.naechsteRunde({ stamm, runde: 0, genug: Math.max(30, this.familie(stamm).reduce((s, i) => s + i.liter, 0) / 24) });
  }
  familie(stamm) { return this.koerperListe().filter((i) => i === stamm || i.stamm === stamm); }
  naechsteRunde(a) {
    const groesstes = this.familie(a.stamm).sort((x, y) => y.liter - x.liter)[0];
    if (!groesstes || a.runde >= 8 || (a.runde > 0 && groesstes.liter < a.genug)) { this.auftrag = null; return false; }
    const C = groesstes.pos, n = v3.norm(v3.sub(C, this.muendung ?? this.pos));
    const u = v3.norm(KREUZ(n, Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0])), v = KREUZ(u, n);
    const weit = (r) => 1.12 * (Math.abs(r[0]) * groesstes.halb[0] + Math.abs(r[1]) * groesstes.halb[1] + Math.abs(r[2]) * groesstes.halb[2]);
    const W = weit(u), H = weit(v), versatz = (a.runde * 0.381966) % 1;
    const P = (x, y) => v3.add(C, v3.add(v3.mul(u, x * W), v3.mul(v, y * H)));
    const punkte = [];
    const linie = (x0, y0, x1, y1) => { punkte.push({ p: P(x0, y0), an: false }, { p: P(x1, y1), an: true }); };
    if (this.S.muster === 'spirale') {
      // Eine Spirale allein ist eine offene Kurve und trennt nichts; jede zweite Runde läuft gegenläufig und kreuzt die vorige
      for (let i = 0; i <= 96; i++) { const f = i / 96, w = (a.runde % 2 ? -1 : 1) * f * Math.PI * 6 + versatz * 6, r = 1.05 - f; punkte.push({ p: P(Math.cos(w) * r, Math.sin(w) * r), an: i > 0 }); }
    } else if (this.S.muster === 'kreuz') {
      for (let i = 0; i < 4; i++) { const w = i * Math.PI / 4 + versatz * Math.PI / 4, c = Math.cos(w) * 1.2, s = Math.sin(w) * 1.2; linie(-c, -s, c, s); }
    } else {
      const y = [-0.34, 0.33].map((x) => x + (versatz - 0.5) * 0.3);
      for (const k of y) linie(-1.1, k, 1.1, k);
      for (const k of y) linie(k * 0.9, 1.1, k * 0.9, -1.1);
    }
    this.auftrag = { punkte: [punkte[0], ...punkte], i: 1, ort: null, angriff: { ...a, runde: a.runde + 1 }, warten: a.runde ? 1.1 : 0 };
    this.vorher = null; this.raum.geaendert();
    return true;
  }

  paarFuer(k) {
    let p = this.paare.get(k);
    if (!p) {
      p = { strahl: null }; this.paare.set(k, p);
      Strahl.erstellen(this.raum.gpu, {}).then((s) => { s.verbinden(k); p.strahl = s; });
    }
    return p.strahl;
  }

  /** Handlaser: unten rechts vor der Kamera gehalten */
  handOrt() {
    const k = this.raum.kam, t = k.tanHalbFov, c = this.raum.kette, a = c.breite && c.hoehe ? c.breite / c.hoehe : 1.6, weit = 1.1;
    return k.pos.map((x, i) => x + (k.vor[i] + k.rechts[i] * t * a * 0.5 - k.oben[i] * t * 0.62) * weit);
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
    const dt = Math.min(this.raum.dt, 1 / 30), jetzt = performance.now(), hand = this.S.waffe === 'hand';
    if (hand) {
      if (!this.sternOrt) this.sternOrt = [...this.pos];
      this.pos = this.handOrt(); this.radius = 0.12;
    } else {
      if (this.sternOrt) { this.pos = this.sternOrt; this.sternOrt = null; }
      this.radius = R_STERN; this.pos[1] = Math.max(this.pos[1], R_STERN);
    }
    if (!this.zielPunkt) { const i = this.naechster(this.koerperListe()); this.zielPunkt = i ? [...i.pos] : v3.add(this.pos, [2.6, -0.3, 0]); }
    const [ziel, will, sprung] = this.vorgabe(dt);
    if (ziel) this.zielPunkt = ziel;
    const richtung = v3.norm(v3.sub(ziel ?? v3.add(this.pos, [1, 0, 0]), this.pos));
    this.richtung = richtung;
    const quelle = this.muendung = v3.add(this.pos, v3.mul(richtung, hand ? 0.17 : R_STERN * 1.15));
    const hit = this.erster(quelle, richtung);
    this.ende = hit.punkt;
    this.feuert = !!will && !!this.physik && dt > 0;
    this.getroffen = this.feuert ? hit.koerper : null;

    // Schnitt: die zwischen letztem und jetzigem Bild überstrichene Fläche. „Wie gezeichnet“: der Schnitt geht entlang der
    // Blickrichtung durch (beim Abfahren: der Blickrichtung beim Zeichnen) – eine Linie über den Körper trennt ihn auch wirklich
    // dort. „Von der Waffe“: entlang des Strahls aus der Mündung.
    let auge = quelle;
    if (this.S.richtung === 'blick') auge = this.gedrueckt || this.imZielmodus ? this.raum.kam.pos : this.auftrag?.auge ?? quelle;
    const zu = v3.sub(ziel ?? quelle, auge), blickAchse = v3.norm(zu);
    const erst = auge === quelle ? hit : this.erster(auge, blickAchse);
    const nah = v3.add(auge, v3.mul(blickAchse, auge === quelle ? 0 : 0.3));
    const fern = v3.add(auge, v3.mul(blickAchse, Math.min((erst.t < 39.9 ? erst.t : v3.len(zu)) + this.S.tiefe, 60)));
    if (this.feuert) {
      const v = (!sprung && this.vorher) || { e: nah, b: fern };
      const s = { e0: v.e, b0: v.b, e1: nah, b1: fern, r: this.S.breite, T: Math.min(3300, 1500 + (this.S.P - 3) * 300), richtung: blickAchse, stoss: this.S.stoss, gluehen: this.S.gluehen, von: this };
      for (const i of this.koerperListe()) i.schneide?.(s);
      this.vorher = { e: nah, b: fern };
      // Funken und Staub an der Einschlagstelle
      if (hit.t < 39.9 && this.S.rauch === 'teilchen') {
        const t = this.raum.teilchen(), zurueck = v3.mul(richtung, -1), staerke = Math.max(0.2, (this.S.P - 3) / 5);
        this.funkenRest += dt * 520 * staerke;
        const n = Math.floor(this.funkenRest); this.funkenRest -= n;
        if (n) t.quelle({ art: 'funken', ort: v3.add(hit.punkt, v3.mul(zurueck, 0.04)), richtung: v3.add(zurueck, [0, 0.35, 0]), anzahl: n, tempo: 3.4, radius: this.S.breite, groesse: 0.005 });
        if (n) t.quelle({ art: 'staub', ort: v3.add(hit.punkt, v3.mul(zurueck, 0.12)), richtung: v3.add(zurueck, [0, 0.6, 0]), anzahl: Math.max(1, Math.round(n / 3)), tempo: 0.9, radius: 0.1, groesse: 0.16 });
        // Flammen: kurzlebige, helle Wolken, die an der Einschlagstelle aufsteigen (Feuer des verdampfenden Materials)
        this.flammenRest = (this.flammenRest ?? 0) + dt * 170 * staerke;
        const nf = Math.floor(this.flammenRest); this.flammenRest -= nf;
        if (nf) t.quelle({ art: 'flamme', ort: v3.add(hit.punkt, v3.mul(zurueck, 0.08)), richtung: v3.add(v3.mul(zurueck, 0.6), [0, 0.5, 0]), anzahl: nf, tempo: 1.1, radius: 0.12, groesse: 0.26 });
      }
    } else this.vorher = null;

    // Rauch und Feuer im Gasgitter (wahlweise)
    const R = { ...REGLER_START, P: 10 ** this.S.P, gluehen: this.S.gluehen, dampf: this.S.dampf, staub: this.S.staub, wirbel: this.S.wirbel };
    let strahl = null, koerper = null;
    if (this.getroffen && this.S.rauch === 'gitter') {
      const k = this.getroffen.koerper;
      const s = this.paarFuer(k);
      if (s) {
        strahl = s; koerper = k;
        s.zielen(quelle, this.ende); s.aktiv = true;
        const w = v3.len(v3.sub(this.ende, quelle));
        s.setzen({ leistung: R.P, rayleigh: rayleigh(R), taillenAbstand: R.fokus * w, farbe: linieRGB(R.lambda), helligkeit: 0, taille: Math.max(this.S.breite, 1.5 * k.h) });
        if (this.letzterStrahl && this.letzterStrahl !== s) this.ausschalten();
        this.letzterStrahl = s;
        s.schritt(enc, dt);
      }
    }
    if (!strahl) this.ausschalten();
    const gebiet = strahl ? this.gebietFuer(this.ende) : null;
    if (gebiet) { gebiet.gefuettert = jetzt; gebiet.koerper = koerper; }
    if (!this.physik || dt <= 0) return null;
    const l = this.raum.licht;
    for (const g of this.gebiete) {
      if (jetzt - g.gefuettert > NACHLAUF) continue;
      const speist = g === gebiet;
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
    if (this.S.waffe === 'hand') {
      // Handlaser: Lauf (z) aufs Ziel, oben nach Welt-oben ausgerichtet
      const x = v3.norm(KREUZ([0, 1, 0], dir)), y = KREUZ(dir, x);
      q.writeBuffer(this.uT, 0, new Float32Array([...this.pos, this.feuert ? 1 : 0, ...x, 0, ...y, 0, ...dir, 0]));
    } else q.writeBuffer(this.uT, 0, new Float32Array([...this.pos, R_STERN, ...b1, 0, ...ay, 0, ...az, 0]));
    q.writeBuffer(this.uF, 0, new Float32Array([...l.richtung, 1.6 * l.staerke, 1, 1, 1, 0, 0.75, 0.8, 0.95, 0.45]));
    const h = this.S.waffe === 'hand';
    pass.setPipeline(h ? this.pistole : this.pipeline); pass.setBindGroup(0, h ? this.bgPistole : this.bg); pass.draw(3);
  }

  strahlen() {
    if (!this.muendung || !this.ende) return [];
    const b = this.S.waffe === 'hand' ? this.S.breite * 0.35 : this.S.breite;
    // sichtbar dicker als die Schnittfuge (Hitzelaser: glühender Strahl, nicht Haarlinie); Ziellinie bleibt dünn und in der Spektralfarbe
    return [{ a: this.muendung, b: this.ende, breite: this.feuert ? b * 2.6 : b * 0.35, an: this.feuert, farbe: this.feuert ? [1.0, 0.45, 0.12] : linieRGB(REGLER_START.lambda), hell: this.feuert ? 2.2 : 1 }];
  }

  griffe() {
    if (!this.ende || this.S.waffe === 'hand') return [];
    return [{ name: 'Laser-Ziel', pos: [...this.ende], farbe: '#ff8a3d', ziehe: () => {
      // das Ziel liegt dort, wo die Maus auf eine Fläche zeigt (nicht auf einer gedachten Ebene)
      const s = this.raum.zeiger.strahl; if (!s) return;
      this.zielPunkt = this.erster(s.o, s.d, true).punkt;
      if (this.S.ziel !== 'hand') { this.S.ziel = 'hand'; this.raum.menueNeu?.(); }
    } }];
  }

  reize() {
    if (!this.feuert) return [];
    return [{ a: this.muendung, b: this.ende, r: 0.08, T: 3000 }, { a: this.ende, r: 0.25, T: 2500, wind: [0, 1, 0] }];
  }

  ruht() {
    const jetzt = performance.now();
    return !this.feuert && !+this.S.an && !this.auftrag && !this.gedrueckt && !(this.imZielmodus && this.raum.zielen.feuert) && !this.baut && this.gebiete.every((g) => jetzt - g.gefuettert > NACHLAUF);
  }

  get gruppen() {
    const w = this.S, r = (k, name, min, max, schritt, info) => ({ k, name, min, max, schritt, wert: STANDARD[k], info });
    return [{ id: 'laser', titel: 'Waffe', offen: true,
      wahl: [
        { k: 'waffe', name: 'Waffe', optionen: [['stern', 'Todesstern'], ['hand', 'Handlaser (an der Kamera)']], wert: w.waffe },
        { k: 'richtung', name: 'Schnitt geht durch', optionen: [['blick', 'wie gezeichnet (Blickrichtung)'], ['strahl', 'entlang des Strahls']], wert: w.richtung },
        { k: 'muster', name: 'Angriffsmuster', optionen: [['gitter', 'Gitter'], ['kreuz', 'Stern'], ['spirale', 'Spirale']], wert: w.muster },
      ],
      regler: [r('tiefe', 'Stärke: Schnitttiefe (m)', 0.1, 12, 0.1), r('breite', 'Breite: Strahlradius (m)', 0.02, 0.2, 0.005), r('tempo', 'Tempo beim Abfahren (m/s)', 0.3, 10, 0.1),
        r('stoss', 'Rückstoß auf Brocken (m/s)', 0, 4, 0.1)] },
      { id: 'fein', titel: 'Fein', offen: false,
        wahl: [
          { k: 'rauch', name: 'Rauch', optionen: [['teilchen', 'Funken und Staub (frei)'], ['gitter', 'Gas und Feuer im Gitter']], wert: w.rauch },
          { k: 'ziel', name: 'Ziel von selbst', optionen: [['hand', 'Zielgriff'], ['schwenk', 'schwenkt über Körper'], ['naechster', 'nächster Effekt']], wert: w.ziel },
          { k: 'an', name: 'Feuer von selbst', optionen: [[0, 'aus'], [1, 'Dauerfeuer']], wert: w.an },
        ],
        regler: [r('P', 'Leistung (10^x W): Glut und Funken', 3, 9, 0.1), r('schwenk', 'Schwenk-Tempo', 0, 3, 0.05), r('gluehen', 'Glut-Belichtung', 0.1, 10, 0.1),
          r('dampf', 'Gitter: Dampf je Abtrag', 1, 2000, 1), r('staub', 'Gitter: Staub je Abtrag', 1, 2000, 1), r('wirbel', 'Gitter: Wirbelverstärkung', 0, 1.5, 0.05)] }];
  }
  set(k, v) {
    this.S[k] = ['ziel', 'waffe', 'muster', 'rauch', 'richtung'].includes(k) ? v : +v;
    if (k === 'waffe') { this.halt(); this.raum.menueNeu?.(); }
  }
  get aktionen() { return [{ name: '🎯 Zielen (L)', tat: () => { const z = this.raum.zielen; z.an = !(z.an && this.raum.aktiverLaser() === this); this.raum.geaendert(); } }]; }
  neuAufsetzen() { this.pos = [...this.start]; this.sternOrt = null; this.auftrag = null; this.zielPunkt = null; this.gebiete.forEach((g) => { g.gas.zuruecksetzen(); g.gefuettert = -1e9; }); }
  stats() {
    const rauch = this.gebiete.filter((g) => performance.now() - g.gefuettert < NACHLAUF).length;
    const a = this.auftrag?.angriff ? ` · Angriff, Runde ${this.auftrag.angriff.runde}` : this.auftrag ? ' · fährt die Zeichnung ab' : '';
    return `${this.feuert ? (this.getroffen ? `feuert auf ${this.getroffen.name}` : 'feuert') : 'aus'}${a}${rauch ? ` · ${rauch} Rauchgebiet(e)` : ''}`;
  }
  async vorFrei() {
    this.tot = true;
    await this.aus?.beenden();
    for (const p of this.paare.values()) await p.strahl?.beenden();
  }
  frei() { this.gebiete = []; }
}
