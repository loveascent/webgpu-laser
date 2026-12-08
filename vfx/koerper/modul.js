// Schneidbarer Körper (Mond, Betonwand, Würfel) als eigener Gegenstand der Karte: Abstandsfeld im Gitter (lib/physik/koerper).
// Jeder Laser trifft ihn: der Strahl trägt heraus, was er überstreicht (schnitt.wgsl). Hängt das Material danach nicht mehr
// zusammen (bruch.js, im Arbeiter-Thread), wird jedes Stück ein eigener Starrkörper (lib/physik/starr) mit knappem Gitter.
// Gezeichnet wird ein Netz (netz.wgsl), das nur nach Materialänderung neu entsteht. Ein ruhender, kalter Körper kostet nichts.
import { FesterKoerper, drehe, dreheZurueck } from '../../lib/physik/koerper/koerper.js';
import { Netz } from '../../lib/physik/koerper/netz.js';
import { pruefeBruch } from '../../lib/physik/koerper/bruch_dienst.js';
import { starrWelt, liste } from '../../lib/physik/starr/starr.js';
import { Strahl } from '../../lib/physik/strahl/strahl.js';
import { modul as shader, uniform, binden } from '../../lib/kern/gpu.js';
import { schwarzkoerperTabelle } from '../../lib/licht/schwarzkoerper.js';

const hier = (d) => new URL(d, import.meta.url).href;
const GITTER = { niedrig: 64, mittel: 80, hoch: 112, ultra: 144 };
const DRAPER = 798;           // K: ab hier leuchtet ein fester Körper sichtbar (Draper-Punkt); darunter darf er ruhen
const HOECHSTENS = 48;        // Körper und Stücke gleichzeitig; was darüber hinausgeht, zerfällt zu Staub
const KRUEMEL = 150;          // Zellen: kleinere Brocken zerfallen zu Staub

const pipelines = new WeakMap();
async function gemeinsam(gpu) {
  let p = pipelines.get(gpu.device.queue);
  if (!p) {
    p = (async () => {
      const m = await shader(gpu, hier('../../lib/bild/netz.wgsl'));
      const tiefe = { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' };
      const bild = gpu.device.createRenderPipeline({ label: 'Körpernetz', layout: 'auto', vertex: { module: m, entryPoint: 'ecke' }, primitive: { cullMode: 'back' },
        fragment: { module: m, entryPoint: 'flaeche', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] }, depthStencil: tiefe });
      const schatten = gpu.device.createRenderPipeline({ label: 'Körpernetz: Schatten', layout: 'auto', vertex: { module: m, entryPoint: 'ecke_schatten' }, primitive: { cullMode: 'none' }, depthStencil: tiefe });
      // Geteiltes gehört keiner Instanz: sonst nähme die erste beim Entfernen Glut-Tabelle und Puffer aller anderen mit
      const vorher = new Set(gpu.verfolgt);
      const geteilt = { bild, schatten, kalt: await Strahl.erstellen(gpu, {}), planck: await schwarzkoerperTabelle(gpu) };
      for (const r of gpu.verfolgt ?? []) if (!vorher.has(r)) gpu.verfolgt.delete(r);
      return geteilt;
    })();
    pipelines.set(gpu.device.queue, p);
  }
  return p;
}

function form({ datei, farbton, stoff, radius, hoehe, halb, fallen }) {
  const standard = { groesse: radius, fallen: fallen ? 1 : 0 };
  return {
    radius: halb[1] * radius, hoehe, platz: radius * 1.6, faellt: false, standard,
    erzeuge: async (raum, vorgabe) => {
      const k = new Koerper(raum, vorgabe, { datei, farbton, stoff, halb, standard });
      await k.baue(vorgabe.stueck);
      return k;
    },
  };
}
export const MOND = form({ datei: '../../lib/objekte/mond.wgsl', farbton: [1, 1, 1], stoff: 0, radius: 0.9, hoehe: 0.7, halb: [1, 1, 1], fallen: false });
export const WAND = form({ datei: '../../lib/objekte/wand.wgsl', farbton: [1.12, 1.08, 1.0], stoff: 1, radius: 1.2, hoehe: 0, halb: [0.12, 0.9, 1], fallen: true });
export const WUERFEL = form({ datei: '../../lib/objekte/wuerfel.wgsl', farbton: [1.15, 1.06, 0.96], stoff: 1, radius: 0.6, hoehe: 0, halb: [1, 1, 1], fallen: true });

class Koerper {
  constructor(raum, vorgabe, art) {
    this.raum = raum; this.name = vorgabe.name; this.pos = [...vorgabe.pos]; this.vel = [0, 0, 0];
    this.art_ = art; this.standard = art.standard; this.S = { ...art.standard, ...vorgabe.S };
    this.halb = art.halb.map((x) => x * this.S.groesse); this.radius = this.halb[1];
    this.koerper = null; this.netz = null; this.rb = null;
    this.box = { m: [0, 0, 0], halb: [...this.halb] };   // Ausdehnung in Ruhelage
    this.stamm = null;                                   // abgetrennte Stücke merken ihren Ursprungskörper
    this.schnitte = []; this.vorStrahl = new Map(); this.gluehen = 1; this.getroffen = 0; this.wach = false; this.takt = 0; this.kuehlzeit = 0;
    this.teile = null;                                    // Stoßkörper in Ruhelage (für die Nachbarprüfung)
    this.teilt = false; this.formAb = 0; this.festGeprueft = Infinity; this.gesetzt = null; this.tempoAlt = 0; this.stoss = null;
  }

  async baue(stueck) {
    const gpu = this.raum.gpu;
    this.g = await gemeinsam(gpu);
    this.uF ??= uniform(gpu, 64, 'koerper.stoff');
    this.starr = await starrWelt();
    let k;
    if (stueck) {
      k = await this.gitterAus(stueck.eltern, stueck.s);
      this.box = { m: stueck.s.zentrum, halb: stueck.s.halb };
      this.formAb = stueck.s.anzahl * 0.93; this.festGeprueft = stueck.s.anzahl;
      this.wach = true; this.getroffen = performance.now();
    } else {
      this.pos[1] = Math.max(this.pos[1], this.radius);
      const R = this.S.groesse, stufe = this.stufe && this.stufe !== 'global' ? this.stufe : this.raum.stufe;
      k = await FesterKoerper.erstellen(gpu, { n: GITTER[stufe], groesse: R * 2.3, radius: R, ort: this.pos, name: this.name, form: hier(this.art_.datei) });
      this.box = { m: [0, 0, 0], halb: this.art_.halb.map((x) => x * R) };
      this.festGeprueft = Infinity;
    }
    const netz = await Netz.erstellen(gpu, k);
    this.einsetzen(k, netz);
    if (!stueck) {
      const enc = gpu.device.createCommandEncoder();
      netz.rechnen(enc); k.belegungLesen(enc); gpu.device.queue.submit([enc.finish()]); k.nachAbgabeAusfuehren();
      await k.abfrage;
      if (this.koerper !== k || !k.bits) return;
      const e = await pruefeBruch({ bits: k.bits, n: k.n, mitte: k.mitte, h: k.h, klein: KRUEMEL, formAb: 1e12 });
      if (this.koerper !== k || !e.stuecke.length) return;
      this.festGeprueft = e.summe; this.formAb = e.summe * 0.93;
      this.teile = e.stuecke[0].teile;
      if (this.starr) this.rb = this.starr.neu({ c: k.c, c0: k.c0, dreh: k.dreh, teile: this.teile, schwebt: !+this.S.fallen });
      k.beiBelegung = () => this.neuBelegt(k);
      this.raum.geaendert();
    }
  }

  /** Knappes Gitter eines Stücks aus dem Elternkörper (Verformung und Temperatur bleiben) */
  async gitterAus(eltern, s) {
    const mitte = [0, 1, 2].map((a) => eltern.mitte[a] + (s.ecke[a] + s.n[a] / 2 - eltern.n[a] / 2) * eltern.h);
    const k = new FesterKoerper(this.raum.gpu, { n: s.n, h: eltern.h, mitte, radius: eltern.radius, name: this.name });
    k.p = { ...eltern.p }; k.c0 = [...s.zentrum]; k.c = eltern.zuWelt(s.zentrum); k.dreh = [...eltern.dreh];
    await k.bauen({ quelle: { koerper: eltern, ecke: s.ecke } });
    k.abtrennen(s.bits);
    k.fest = s.anzahl; k.tmax = 3000;
    return k;
  }

  einsetzen(k, netz) {
    const gpu = this.raum.gpu, kette = this.raum.kette;
    this.koerper = k; this.netz = netz;
    this.bg = binden(gpu, this.g.bild, 0, { 0: kette.kameraPuffer, 1: this.uF, 2: k.uK, 3: k.anzeige, 4: gpu.lineareSampler, 5: this.g.planck, 6: netz.ecken,
      7: kette.schattenAnsicht, 8: kette.vergleichSampler, 9: kette.schattenPuffer });
    this.bgSchatten = binden(gpu, this.g.schatten, 0, { 2: k.uK, 6: netz.ecken, 9: kette.schattenPuffer });
    this.uniformStand = null;
    this.lageUebernehmen();
  }

  /** Weltlage → Auswahlhilfen der Karte (Mitte und Hüllquader) */
  lageUebernehmen() {
    const k = this.koerper;
    this.pos = k.zuWelt(this.box.m);
    const a = [0, 1, 2].map((i) => { const e = [0, 0, 0]; e[i] = this.box.halb[i]; return drehe(k.dreh, e); });
    this.halb = [0, 1, 2].map((i) => Math.abs(a[0][i]) + Math.abs(a[1][i]) + Math.abs(a[2][i]));
    this.radius = this.halb[1];
    this.gesetzt = [...this.pos];
  }

  /** wieder unversehrt: die abgetrennten Stücke verschwinden */
  async neu() {
    if (this.stamm) return this.stamm.neu();
    const alt = this.koerper, netzAlt = this.netz; if (!alt || this.baut) return;
    for (const i of this.raum.andere()) if (i.stamm === this) await this.raum.weg(i);
    this.baut = true; this.koerper = null;
    try {
      this.starr?.weg(this.rb); this.rb = null;
      await alt.beenden(); await this.raum.gpu.device.queue.onSubmittedWorkDone(); alt.frei(); netzAlt.frei();
      this.wach = false; this.schnitte = []; this.vel = [0, 0, 0]; this.teilt = false; this.tauscht = false;
      this.halb = this.art_.halb.map((x) => x * this.S.groesse); this.radius = this.halb[1];
      this.pos[1] = Math.max(this.pos[1], this.radius);
      await this.baue();
    } finally { this.baut = false; }
  }

  /** Ein Laser überstreicht (Weltpunkte): Strahl vorher e0→b0, jetzt e1→b1, Radius r. Trifft er den Hüllquader, wird geschnitten. */
  schneide(s) {
    // Auch während der Zerfallsprüfung schneiden: sie rechnet auf einer Kopie, neue Stücke übernehmen das aktuelle Feld
    if (!this.koerper) return false;
    for (let i = 0; i < 3; i++) {
      const lo = Math.min(s.e0[i], s.b0[i], s.e1[i], s.b1[i]) - s.r, hi = Math.max(s.e0[i], s.b0[i], s.e1[i], s.b1[i]) + s.r;
      if (hi < this.pos[i] - this.halb[i] || lo > this.pos[i] + this.halb[i]) return false;
    }
    const alt = this.schnitte.find((x) => x.von === s.von);
    if (alt) { alt.e1 = s.e1; alt.b1 = s.b1; } else this.schnitte.push({ ...s });
    this.gluehen = s.gluehen; this.stoss = { richtung: s.richtung, tempo: s.stoss };
    this.getroffen = performance.now(); this.wach = true; this.rb?.wakeUp();
    this.raum.geaendert();
    return true;
  }

  /** Neue Belegung von der GPU: fehlt Material, im Arbeiter-Thread auf Zusammenhang prüfen */
  neuBelegt(k) {
    if (!k.bits || this.koerper !== k || this.teilt) return;
    if (k.fest >= this.festGeprueft) return;
    this.teilt = true;
    const bits = k.bits.slice();
    pruefeBruch({ bits, n: k.n, mitte: k.mitte, h: k.h, klein: KRUEMEL, formAb: this.formAb, fremd: this.nachbarn(k) })
      .then((e) => this.nachPruefung(k, e))
      .catch((f) => console.error(this.name, f))
      .finally(() => { this.teilt = false; this.tauscht = false; });
  }

  async nachPruefung(k, e) {
    if (this.koerper !== k) return;
    this.festGeprueft = e.summe;
    for (const x of e.kruemel) this.staub(k.zuWelt(x.zentrum), Math.min(40, 4 + x.anzahl / 6), 0.1);
    if (!e.stuecke.length) { await this.raum.weg(this); return; }
    if (e.stuecke.length === 1) {
      const s = e.stuecke[0];
      if (s.maske) k.abtrennen(s.maske);      // abgefallene Krümel aus dem Feld nehmen
      this.box ={ m: s.zentrum, halb: s.halb };
      if (s.teile && this.rb) { this.teile = s.teile; this.starr.formen(this.rb, k.c0, s.teile); this.formAb = s.anzahl * 0.93; }
      return;
    }
    // Zerfall: erst alle neuen Gitter bauen, dann in einem Zug tauschen (sonst stießen alte und neue Stoßkörper aufeinander)
    const frei = Math.max(0, HOECHSTENS - this.raum.andere().filter((i) => i.koerper).length - 1);
    const [haupt, ...rest] = e.stuecke;
    this.tauscht = true;      // Schnitte bis zum Tausch sammeln, sonst fehlten sie in den schon kopierten Gittern
    for (const s of rest.slice(frei)) this.staub(k.zuWelt(s.zentrum), 60, 0.2);
    const kinder = [];
    for (const s of rest.slice(0, frei)) {
      const kind = await this.raum.teile(this, { pos: k.zuWelt(s.zentrum), S: { ...this.S }, stueck: { eltern: k, s } });
      if (kind) kinder.push([kind, s]);
      if (this.koerper !== k) return;
    }
    const hauptK = await this.gitterAus(k, haupt), hauptNetz = await Netz.erstellen(this.raum.gpu, hauptK);
    if (this.koerper !== k) { hauptK.frei(); hauptNetz.frei(); return; }

    // Lage und Geschwindigkeit des alten Körpers im Augenblick des Tauschs
    const c = this.rb ? liste(this.rb.translation()) : k.c, q = this.rb?.rotation();
    k.c = c; if (q) k.dreh = [q.x, q.y, q.z, q.w];
    const lin = this.rb ? liste(this.rb.linvel()) : [0, 0, 0], ang = this.rb ? liste(this.rb.angvel()) : [0, 0, 0];
    const schwerAlt = this.rb ? liste(this.rb.worldCom()) : this.pos;
    this.starr?.weg(this.rb); this.rb = null;
    const mitteHaupt = k.zuWelt(haupt.zentrum), stoss = this.stoss ?? { richtung: [1, 0, 0], tempo: 0 };
    const setze = (ziel, g, s, stoesst) => {
      g.dreh = [...k.dreh]; g.c = k.zuWelt(s.zentrum); ziel.teile = s.teile;
      if (ziel.starr) {
        ziel.rb = ziel.starr.neu({ c: g.c, c0: g.c0, dreh: g.dreh, teile: s.teile, schwebt: !+ziel.S.fallen });
        const r = g.c.map((x, i) => x - schwerAlt[i]);
        const v = [lin[0] + ang[1] * r[2] - ang[2] * r[1], lin[1] + ang[2] * r[0] - ang[0] * r[2], lin[2] + ang[0] * r[1] - ang[1] * r[0]];
        if (stoesst && stoss.tempo > 0) {
          // Rückstoß des Dampfes: vom Hauptstück weg und in Strahlrichtung, damit der Schnitt sich öffnet
          const weg = g.c.map((x, i) => x - mitteHaupt[i]), lw = Math.hypot(...weg) || 1;
          const dv = [0, 1, 2].map((i) => weg[i] / lw + 0.6 * stoss.richtung[i]);
          if (+ziel.S.fallen) dv[1] = Math.max(dv[1], 0) * 0.5 + 0.15;
          const l = Math.hypot(...dv) || 1;
          for (let i = 0; i < 3; i++) v[i] += dv[i] / l * stoss.tempo;
        }
        ziel.starr.tempo(ziel.rb, v, ang);
      }
      ziel.lageUebernehmen();
      g.beiBelegung = () => ziel.neuBelegt(g);
    };
    for (const [kind, s] of kinder) if (kind.koerper) { kind.stamm = this.stamm ?? this; kind.stoss = this.stoss; kind.gluehen = this.gluehen; setze(kind, kind.koerper, s, true); }
    const netzAlt = this.netz;
    this.box = { m: haupt.zentrum, halb: haupt.halb }; this.formAb = haupt.anzahl * 0.93; this.festGeprueft = haupt.anzahl;
    this.einsetzen(hauptK, hauptNetz);
    setze(this, hauptK, haupt, false);
    this.wach = true; this.getroffen = performance.now();
    this.raum.geaendert(); this.raum.menueNeu?.();
    await k.beenden(); await this.raum.gpu.device.queue.onSubmittedWorkDone(); k.frei(); netzAlt.frei();
  }

  /** Stoßkörper der Körper ringsum als Punktwolken in der Ruhelage von k: neue Hüllen dürfen nicht hineinragen */
  nachbarn(k) {
    const aus = [];
    for (const i of this.raum.andere()) {
      const o = i !== this && i.koerper && i.teile ? i.koerper : null;
      if (!o || i.pos.some((x, a) => Math.abs(x - this.pos[a]) > i.halb[a] + this.halb[a])) continue;
      for (const t of i.teile) {
        const p = t.art === 1 ? t.punkte : [0, 1, 2, 3, 4, 5, 6, 7].flatMap((e) => [0, 1, 2].map((a) => t.m[a] + ((e >> a) & 1 ? 1 : -1) * t.halb[a]));
        const q = new Float32Array(p.length);
        for (let j = 0; j < p.length; j += 3) q.set(k.zuRuhelage(o.zuWelt([p[j], p[j + 1], p[j + 2]])).map((x) => x + (Math.random() - 0.5) * 0.004), j);   // Joggle wie im Arbeiter
        aus.push(q);
      }
    }
    return aus;
  }

  staub(ort, anzahl, radius) { this.raum.teilchen().quelle({ art: 'staub', ort, anzahl, radius, tempo: 0.6, groesse: 0.13 }); }

  zeichne(enc) {
    const k = this.koerper; if (!k) return null;
    const dt = Math.min(this.raum.dt, 1 / 30), laeuft = this.physik && dt > 0, rb = this.rb;

    if (rb) {
      // Von außen versetzt (Maus, Höhenregler)? Dann den Starrkörper mitnehmen.
      const d = this.pos.map((x, i) => x - this.gesetzt[i]);
      if (this.raum.greift || Math.hypot(...d) > 1e-5) {
        this.starr.setze(rb, liste(rb.translation()).map((x, i) => x + d[i]));
        this.starr.tempo(rb, [0, 0, 0], [0, 0, 0]);
      } else if (Math.hypot(...this.vel) > 0) { this.starr.tempo(rb, this.vel); this.vel = [0, 0, 0]; }
      if (!this.physik) rb.sleep();
      else if (laeuft) this.starr.schritt(this.raum.bildNr, dt, this.raum.schwerkraft());
      const c = rb.translation(), q = rb.rotation();
      k.c = [c.x, c.y, c.z]; k.dreh = [q.x, q.y, q.z, q.w];
      this.lageUebernehmen();
      // Aufschlag: bricht die Fallgeschwindigkeit schlagartig ab, staubt es an der Unterkante
      const v = rb.linvel(), tempo = Math.hypot(v.x, v.y, v.z);
      if (this.tempoAlt - tempo > 1.3) {
        const n = Math.min(130, (this.tempoAlt - tempo) * 28 * Math.max(...this.halb));
        this.raum.teilchen().quelle({ art: 'staub', ort: [this.pos[0], Math.max(0.1, this.pos[1] - this.halb[1]), this.pos[2]], richtung: [0, 0.25, 0], anzahl: n, radius: Math.max(this.halb[0], this.halb[2]), tempo: 0.7, groesse: 0.16 });
      }
      this.tempoAlt = tempo;
    }

    let geschrieben = false;
    if (laeuft) {
      const s = this.tauscht ? null : this.schnitte.shift();
      if (s) {
        k.uniformsSchreiben(0);
        // Der Strahl von vorhin gehört zur Lage von vorhin: bewegt sich der Brocken beim Schneiden, ergäbe die heutige Lage Sägezähne
        const q0 = k.zuRuhelage(s.e1), q1 = k.zuRuhelage(s.b1), stand = [...s.e0, ...s.b0].join(), v = this.vorStrahl.get(s.von);
        const weiter = v && v.k === k && v.welt === stand;
        k.schneiden(enc, { p0: weiter ? v.p : k.zuRuhelage(s.e0), p1: weiter ? v.q : k.zuRuhelage(s.b0), q0, q1, r: Math.max(s.r, 0.85 * k.h), T: s.T, dt });
        this.vorStrahl.set(s.von, { k, welt: [...s.e1, ...s.b1].join(), p: q0, q: q1 });
      }
      if (this.wach) {
        const jetzt = performance.now();
        // Abkühlen und Leitung: 30-mal je Sekunde reicht
        this.kuehlzeit += dt;
        if (this.kuehlzeit > 0.032) { k.schritt(enc, Math.min(this.kuehlzeit, 1 / 15), this.g.kalt); this.kuehlzeit = 0; geschrieben = true; }
        if (++this.takt % 8 === 0) k.belegungLesen(enc);
        if (jetzt - this.getroffen > 700 && !k.liest && !this.teilt && k.tmax < DRAPER && k.fest >= this.festGeprueft) this.wach = false;
      }
    }
    if (!geschrieben) {
      const stand = [...k.c, ...k.dreh].join();
      if (stand !== this.uniformStand || k.netzAlt) { k.uniformsSchreiben(0); this.uniformStand = stand; }
    } else this.uniformStand = null;
    if (k.netzAlt) this.netz.rechnen(enc);
    return null;
  }
  nachAbgabe() { this.koerper?.nachAbgabeAusfuehren(); }

  ruht() { return !this.wach && !this.teilt && !this.schnitte.length && (!this.rb || this.rb.isSleeping()); }

  zeichneFest(pass) {
    if (!this.koerper) return;
    const l = this.raum.licht;
    this.raum.gpu.device.queue.writeBuffer(this.uF, 0, new Float32Array([...l.richtung, 1.6 * l.staerke, ...this.art_.farbton, 2.8e-5 * this.gluehen, ...l.zenit, this.art_.stoff, ...l.horizont, 0]));
    pass.setPipeline(this.g.bild); pass.setBindGroup(0, this.bg); pass.drawIndirect(this.netz.auftrag, 0);
  }
  zeichneSchatten(pass) {
    if (!this.koerper) return;
    pass.setPipeline(this.g.schatten); pass.setBindGroup(0, this.bgSchatten); pass.drawIndirect(this.netz.auftrag, 0);
  }

  reize() { return [{ a: [...this.pos], r: Math.max(0.1, Math.min(...this.halb)), fest: true }]; }

  get gruppen() {
    return [{ id: 'koerper', titel: 'Effekt', offen: true,
      wahl: [{ k: 'fallen', name: 'Schwerkraft', optionen: [[0, 'schwebt'], [1, 'fällt']], wert: this.S.fallen }],
      regler: [{ k: 'groesse', name: 'Größe: halbe Breite (m)', min: 0.3, max: 2, schritt: 0.05, wert: this.standard.groesse, info: 'baut den Körper neu auf' }] }];
  }
  set(k, v) {
    this.S[k] = +v;
    if (k === 'fallen' && this.rb) { this.rb.setGravityScale(+v, true); this.rb.setLinearDamping(+v ? 0.02 : 0.7); }
    if (k === 'groesse') { clearTimeout(this.bauTakt); this.bauTakt = setTimeout(() => this.neu(), 250); }
  }
  get aktionen() { return [{ name: 'Unversehrt', tat: () => this.neu() }]; }
  neuAufsetzen() { if (this.stamm) return; this.pos = [...this.start]; this.neu(); }
  /** Materialvolumen in Litern */
  get liter() { const k = this.koerper; return k ? k.fest * k.h ** 3 * 1000 : 0; }
  stats() {
    const k = this.koerper; if (!k) return 'baut …';
    return `${this.liter.toFixed(0)} Liter Material · ${this.wach ? 'rechnet' : this.rb && !this.rb.isSleeping() ? 'bewegt sich' : 'ruht (keine Rechenzeit)'}${this.starr ? '' : ' · ohne Physik'}`;
  }
  async vorFrei() { clearTimeout(this.bauTakt); this.starr?.weg(this.rb); this.rb = null; await this.koerper?.beenden(); }
  frei() { this.netz?.frei(); this.koerper = null; }
}