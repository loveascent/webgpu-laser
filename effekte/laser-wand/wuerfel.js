// Würfel v1 · 08.12.2026 (Laser-Repo): schneidbarer Betonwürfel vor der Wand. Übernommen aus der VFX-Karte (webgpu-vfx
// vfx/koerper/modul.js, Stand 06.12.: Klasse Koerper, Zerfall in Stücke, Starrkörper). Geändert ist nur die Anbindung:
//  • statt der Karte (raum) eine kleine Bühne (unten: `buehne`), die Kamera-Puffer, Schattenkarte, Licht, Liste der Körper hält;
//  • Boden in Höhe BODEN der Wand-Szene statt y = 0; die Betonwand ist ein fester Quader für die Brocken;
//  • Staub beim Zerfall und beim Aufschlag geht als Punktquelle in das Ur-Gasgitter der Wand-Szene (keine freien Teilchen, keine Funken).
// Schnitt: der Strahl trägt alles ab, was er zwischen zwei Bildern überstreicht (physik/bruch/schnitt.wgsl). Hängt das Material
// danach nicht mehr zusammen (bruch.js, Arbeiter-Thread), wird jedes Stück ein eigener Starrkörper (physik/starr, Rapier).
import { FesterKoerper, drehe } from '../physik/bruch/koerper.js';
import { Netz } from '../physik/bruch/netz.js';
import { pruefeBruch } from '../physik/bruch/bruch_dienst.js';
import { starrWelt, liste } from '../physik/starr/starr.js';
import { Strahl } from '../physik/strahl/strahl.js';
import { modul as shader, uniform, binden } from '../kern/gpu.js';

const hier = (d) => new URL(d, import.meta.url).href;
const DRAPER = 798;           // K: ab hier leuchtet ein fester Körper sichtbar (Draper-Punkt); darunter darf er ruhen
const HOECHSTENS = 40;        // Körper und Stücke gleichzeitig; was darüber hinausgeht, zerfällt zu Staub
const KRUEMEL = 150;          // Zellen: kleinere Brocken zerfallen zu Staub
const FORM = { datei: '../objekte/wuerfel.wgsl', farbton: [1.15, 1.06, 0.96], stoff: 1 };   // Beton (netz.wgsl: Materialart 1)

/** Bühne für die Würfel: hält alles, was die Körper von der Umgebung brauchen (in der Karte war das `raum`). */
export async function buehneErstellen(gpu, { uKam, boden, wand, gitter, schattenN = 2048 }) {
  const d = gpu.device;
  const m = await shader(gpu, hier('../bild/netz.wgsl'));
  const tiefe = { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' };
  const bild = d.createRenderPipeline({ label: 'Würfel: Netz', layout: 'auto', vertex: { module: m, entryPoint: 'ecke' }, primitive: { cullMode: 'back' },
    fragment: { module: m, entryPoint: 'flaeche', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] }, depthStencil: tiefe });
  const schatten = d.createRenderPipeline({ label: 'Würfel: Schatten', layout: 'auto', vertex: { module: m, entryPoint: 'ecke_schatten' }, primitive: { cullMode: 'none' }, depthStencil: tiefe });
  const schattenTex = d.createTexture({ label: 'Schattenkarte', size: [schattenN, schattenN], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const b = {
    gpu, gitter, boden, dt: 0, physik: true, bildNr: 0, koerper: [], quellen: [],
    g: { bild, schatten, kalt: await Strahl.erstellen(gpu, {}), planck: null },
    kette: { kameraPuffer: uKam, schattenAnsicht: schattenTex.createView(), vergleichSampler: d.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' }),
      schattenPuffer: uniform(gpu, 64, 'schatten') },
    licht: { richtung: [0, 1, 0], staerke: 1, zenit: [0.13, 0.17, 0.24], horizont: [0.12, 0.1, 0.08] },
    starr: await starrWelt({ boden, quader: [{ mitte: [0, 1, wand - 0.5], halb: [6, 3, 0.5] }] }),
    schwerkraft: () => 9.81,
    andere: () => b.koerper,
    geaendert: () => {}, menueNeu: () => {},
    teilchen: () => ({ quelle: (q) => b.staubQuelle(q.ort, q.anzahl, q.radius ?? 0.1) }),
    /** Staub aus Zerfall und Aufschlag: Menge in „Teilchen“ der Karte → Staubrate im Gas (Gestaltungswert, Regler Staub skaliert) */
    staubQuelle(ort, anzahl, radius) { b.quellen.push({ ort: [...ort], menge: anzahl, radius: Math.max(0.06, radius), zeit: 0.35 }); },
    async teile(eltern, { pos, S, stueck }) {
      if (b.koerper.length >= HOECHSTENS) return null;
      const k = new Koerper(b, { name: eltern.name, pos, S });
      await k.baue(stueck);
      b.koerper.push(k);
      return k;
    },
    async weg(k) {
      const i = b.koerper.indexOf(k); if (i < 0) return;
      b.koerper.splice(i, 1);
      await k.vorFrei(); await d.queue.onSubmittedWorkDone(); k.frei();
    },
    /** Neuen, unversehrten Würfel setzen (alte Körper und Stücke verschwinden) */
    async neu(pos, groesse) {
      for (const k of [...b.koerper]) await b.weg(k);
      const k = new Koerper(b, { name: 'Würfel', pos, S: { groesse } });
      b.koerper.push(k);
      await k.baue();
    },
    /** Schattenkarte der Sonne (Williams 1978) um `mitte`, halbe Breite `halb` m – wie bildkette.js der Karte */
    schattenRechnen(enc, l, mitte, halb = 3, tiefe = 20) {
      const hilf = Math.abs(l[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
      const kreuz = (a, c) => [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
      const norm = (a) => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n); };
      const u = norm(kreuz(hilf, l)), v = kreuz(l, u), texel = 2 * halb / schattenN;
      d.queue.writeBuffer(b.kette.schattenPuffer, 0, new Float32Array([...mitte, texel, ...u.map((x) => x / halb), 0, ...v.map((x) => x / halb), 0, ...l.map((x) => x / tiefe), 0]));
      const p = enc.beginRenderPass({ label: 'Würfel: Schattenkarte', colorAttachments: [], depthStencilAttachment: { view: b.kette.schattenAnsicht, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      for (const k of b.koerper) k.zeichneSchatten(p);
      p.end();
    },
    async beenden() { for (const k of [...b.koerper]) await b.weg(k); schattenTex.destroy(); },
  };
  return b;
}

/** Glut-Tabelle der Szene teilen (die Bühne bekommt sie von main.js) */
export function glutSetzen(b, planck) { b.g.planck = planck; }

class Koerper {
  constructor(raum, vorgabe) {
    this.raum = raum; this.name = vorgabe.name; this.pos = [...vorgabe.pos]; this.vel = [0, 0, 0];
    this.S = { groesse: 0.35, fallen: 1, ...vorgabe.S };
    this.halb = [1, 1, 1].map((x) => x * this.S.groesse); this.radius = this.halb[1];
    this.koerper = null; this.netz = null; this.rb = null;
    this.box = { m: [0, 0, 0], halb: [...this.halb] };
    this.stamm = null;
    this.schnitte = []; this.vorStrahl = new Map(); this.gluehen = 1; this.getroffen = 0; this.wach = false; this.takt = 0; this.kuehlzeit = 0;
    this.teile = null;
    this.teilt = false; this.formAb = 0; this.festGeprueft = Infinity; this.gesetzt = null; this.tempoAlt = 0; this.stoss = null;
  }

  async baue(stueck) {
    const gpu = this.raum.gpu;
    this.g = this.raum.g;
    this.uF ??= uniform(gpu, 64, 'koerper.stoff');
    this.starr = this.raum.starr;
    let k;
    if (stueck) {
      k = await this.gitterAus(stueck.eltern, stueck.s);
      this.box = { m: stueck.s.zentrum, halb: stueck.s.halb };
      this.formAb = stueck.s.anzahl * 0.93; this.festGeprueft = stueck.s.anzahl;
      this.wach = true; this.getroffen = performance.now();
    } else {
      this.pos[1] = Math.max(this.pos[1], this.raum.boden + this.radius);
      const R = this.S.groesse;
      k = await FesterKoerper.erstellen(gpu, { n: this.raum.gitter, groesse: R * 2.3, radius: R, ort: this.pos, name: this.name, form: hier(FORM.datei) });
      this.box = { m: [0, 0, 0], halb: [R, R, R] };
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
    }
  }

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

  lageUebernehmen() {
    const k = this.koerper;
    this.pos = k.zuWelt(this.box.m);
    const a = [0, 1, 2].map((i) => { const e = [0, 0, 0]; e[i] = this.box.halb[i]; return drehe(k.dreh, e); });
    this.halb = [0, 1, 2].map((i) => Math.abs(a[0][i]) + Math.abs(a[1][i]) + Math.abs(a[2][i]));
    this.radius = this.halb[1];
    this.gesetzt = [...this.pos];
  }

  /** Strahl überstreicht (Weltpunkte): vorher e0→b0, jetzt e1→b1, Radius r */
  schneide(s) {
    if (!this.koerper) return false;
    for (let i = 0; i < 3; i++) {
      const lo = Math.min(s.e0[i], s.b0[i], s.e1[i], s.b1[i]) - s.r, hi = Math.max(s.e0[i], s.b0[i], s.e1[i], s.b1[i]) + s.r;
      if (hi < this.pos[i] - this.halb[i] || lo > this.pos[i] + this.halb[i]) return false;
    }
    const alt = this.schnitte.find((x) => x.von === s.von);
    if (alt) { alt.e1 = s.e1; alt.b1 = s.b1; } else this.schnitte.push({ ...s });
    this.gluehen = s.gluehen; this.stoss = { richtung: s.richtung, tempo: s.stoss };
    this.getroffen = performance.now(); this.wach = true; this.rb?.wakeUp();
    return true;
  }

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
      if (s.maske) k.abtrennen(s.maske);
      this.box = { m: s.zentrum, halb: s.halb };
      if (s.teile && this.rb) { this.teile = s.teile; this.starr.formen(this.rb, k.c0, s.teile); this.formAb = s.anzahl * 0.93; }
      return;
    }
    const frei = Math.max(0, HOECHSTENS - this.raum.andere().filter((i) => i.koerper).length - 1);
    const [haupt, ...rest] = e.stuecke;
    this.tauscht = true;
    for (const s of rest.slice(frei)) this.staub(k.zuWelt(s.zentrum), 60, 0.2);
    const kinder = [];
    for (const s of rest.slice(0, frei)) {
      const kind = await this.raum.teile(this, { pos: k.zuWelt(s.zentrum), S: { ...this.S }, stueck: { eltern: k, s } });
      if (kind) kinder.push([kind, s]);
      if (this.koerper !== k) return;
    }
    const hauptK = await this.gitterAus(k, haupt), hauptNetz = await Netz.erstellen(this.raum.gpu, hauptK);
    if (this.koerper !== k) { hauptK.frei(); hauptNetz.frei(); return; }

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
    await k.beenden(); await this.raum.gpu.device.queue.onSubmittedWorkDone(); k.frei(); netzAlt.frei();
  }

  nachbarn(k) {
    const aus = [];
    for (const i of this.raum.andere()) {
      const o = i !== this && i.koerper && i.teile ? i.koerper : null;
      if (!o || i.pos.some((x, a) => Math.abs(x - this.pos[a]) > i.halb[a] + this.halb[a])) continue;
      for (const t of i.teile) {
        const p = t.art === 1 ? t.punkte : [0, 1, 2, 3, 4, 5, 6, 7].flatMap((e) => [0, 1, 2].map((a) => t.m[a] + ((e >> a) & 1 ? 1 : -1) * t.halb[a]));
        const q = new Float32Array(p.length);
        for (let j = 0; j < p.length; j += 3) q.set(k.zuRuhelage(o.zuWelt([p[j], p[j + 1], p[j + 2]])).map((x) => x + (Math.random() - 0.5) * 0.004), j);
        aus.push(q);
      }
    }
    return aus;
  }

  staub(ort, anzahl, radius) { this.raum.teilchen().quelle({ art: 'staub', ort, anzahl, radius }); }

  zeichne(enc) {
    const k = this.koerper; if (!k) return;
    const dt = Math.min(this.raum.dt, 1 / 30), laeuft = this.raum.physik && dt > 0, rb = this.rb;
    if (rb) {
      if (laeuft) this.starr.schritt(this.raum.bildNr, dt, this.raum.schwerkraft());
      const c = rb.translation(), q = rb.rotation();
      k.c = [c.x, c.y, c.z]; k.dreh = [q.x, q.y, q.z, q.w];
      this.lageUebernehmen();
      const v = rb.linvel(), tempo = Math.hypot(v.x, v.y, v.z);
      if (this.tempoAlt - tempo > 1.3) {
        const n = Math.min(130, (this.tempoAlt - tempo) * 28 * Math.max(...this.halb));
        this.raum.staubQuelle([this.pos[0], Math.max(this.raum.boden + 0.05, this.pos[1] - this.halb[1]), this.pos[2]], n, Math.max(this.halb[0], this.halb[2]));
      }
      this.tempoAlt = tempo;
    }
    let geschrieben = false;
    if (laeuft) {
      const s = this.tauscht ? null : this.schnitte.shift();
      if (s) {
        k.uniformsSchreiben(0);
        const q0 = k.zuRuhelage(s.e1), q1 = k.zuRuhelage(s.b1), stand = [...s.e0, ...s.b0].join(), v = this.vorStrahl.get(s.von);
        const weiter = v && v.k === k && v.welt === stand;
        k.schneiden(enc, { p0: weiter ? v.p : k.zuRuhelage(s.e0), p1: weiter ? v.q : k.zuRuhelage(s.b0), q0, q1, r: Math.max(s.r, 0.85 * k.h), T: s.T, dt });
        this.vorStrahl.set(s.von, { k, welt: [...s.e1, ...s.b1].join(), p: q0, q: q1 });
      }
      if (this.wach) {
        const jetzt = performance.now();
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
  }
  nachAbgabe() { this.koerper?.nachAbgabeAusfuehren(); }

  zeichneFest(pass) {
    if (!this.koerper) return;
    const l = this.raum.licht;
    this.raum.gpu.device.queue.writeBuffer(this.uF, 0, new Float32Array([...l.richtung, 1.6 * l.staerke, ...FORM.farbton, 2.8e-5 * this.gluehen * (l.glut ?? 1), ...l.zenit, FORM.stoff, ...l.horizont, 0]));
    pass.setPipeline(this.g.bild); pass.setBindGroup(0, this.bg); pass.drawIndirect(this.netz.auftrag, 0);
  }
  zeichneSchatten(pass) {
    if (!this.koerper) return;
    pass.setPipeline(this.g.schatten); pass.setBindGroup(0, this.bgSchatten); pass.drawIndirect(this.netz.auftrag, 0);
  }
  get liter() { const k = this.koerper; return k ? k.fest * k.h ** 3 * 1000 : 0; }
  async vorFrei() { this.starr?.weg(this.rb); this.rb = null; await this.koerper?.beenden(); }
  frei() { this.netz?.frei(); this.koerper?.frei(); this.uF?.destroy(); this.koerper = null; }
}
