// Schneidbarer Körper (Mond, Betonwand, Würfel) als eigener Gegenstand der Karte: Abstandsfeld im Gitter (lib/physik/koerper).
// Jeder Laser trifft ihn. Er rechnet nur, solange er getroffen wird oder noch glüht; danach liegt das verformte Material
// unverändert im Speicher. Er zerfällt nur, wenn sein Material wirklich nicht mehr zusammenhängt (lib/physik/koerper/bruch.js).
import { FesterKoerper } from '../../lib/physik/koerper/koerper.js';
import { stuecke, istFest } from '../../lib/physik/koerper/bruch.js';
import { Strahl } from '../../lib/physik/strahl/strahl.js';
import { modul as shader, uniform, binden } from '../../lib/kern/gpu.js';
import { schwarzkoerperTabelle } from '../../lib/licht/schwarzkoerper.js';

const hier = (d) => new URL(d, import.meta.url).href;
const GITTER = { niedrig: 64, mittel: 80, hoch: 112, ultra: 144 };
const DRAPER = 798;           // K: ab hier leuchtet ein fester Körper sichtbar (Draper-Punkt); darunter darf er ruhen
const HOECHSTENS = 12;        // Körper und Stücke gleichzeitig (je Stück ein eigenes Gitter)

const pipelines = new WeakMap();
function bildPipeline(gpu) {
  const schluessel = gpu.device.queue;
  let p = pipelines.get(schluessel);
  if (!p) {
    p = (async () => {
      const m = await shader(gpu, hier('../../lib/bild/fest.wgsl'));
      return gpu.device.createRenderPipeline({ label: 'Körperbild', layout: 'auto', vertex: { module: m, entryPoint: 'vollbild' },
        fragment: { module: m, entryPoint: 'koerper', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' } });
    })();
    pipelines.set(schluessel, p);
  }
  return p;
}

function form({ datei, farbton, radius, hoehe, halb, fallen }) {
  const standard = { groesse: radius, fallen: fallen ? 1 : 0 };
  return {
    radius: halb[1] * radius, hoehe, platz: radius * 1.6, faellt: false, standard,
    erzeuge: async (raum, vorgabe) => {
      const k = new Koerper(raum, vorgabe, { datei, farbton, halb, standard });
      await k.baue(vorgabe.stueck);
      return k;
    },
  };
}
export const MOND = form({ datei: '../../lib/objekte/mond.wgsl', farbton: [1, 1, 1], radius: 0.9, hoehe: 0.7, halb: [1, 1, 1], fallen: false });
export const WAND = form({ datei: '../../lib/objekte/wand.wgsl', farbton: [1.3, 1.22, 1.1], radius: 1.2, hoehe: 0, halb: [0.12, 0.9, 1], fallen: true });
export const WUERFEL = form({ datei: '../../lib/objekte/wuerfel.wgsl', farbton: [1.25, 1.0, 0.85], radius: 0.6, hoehe: 0, halb: [1, 1, 1], fallen: true });

class Koerper {
  constructor(raum, vorgabe, art) {
    this.raum = raum; this.name = vorgabe.name; this.pos = [...vorgabe.pos]; this.vel = [0, 0, 0];
    this.art_ = art; this.standard = art.standard; this.S = { ...art.standard, ...vorgabe.S };
    this.halb = art.halb.map((x) => x * this.S.groesse); this.radius = this.halb[1];
    this.koerper = null; this.strahl = null; this.strahlVon = null; this.gluehen = 1; this.getroffen = 0;
    this.wach = false; this.drift = null; this.liegt = false; this.standGeprueft = -1; this.teilt = false; this.takt = 0;
    this.unten = []; this.festGeprueft = Infinity;
  }

  async baue(stueck) {
    const gpu = this.raum.gpu, R = this.S.groesse;
    this.planck ??= await schwarzkoerperTabelle(gpu);
    this.pipeline ??= await bildPipeline(gpu);
    this.uF ??= uniform(gpu, 48, 'koerper.fest');
    this.kalt ??= await Strahl.erstellen(gpu, {});     // Strahl „aus“: Abkühlen nach dem Beschuss
    const stufe = this.stufe && this.stufe !== 'global' ? this.stufe : this.raum.stufe;
    const n = stueck ? stueck.quelle.n[0] : GITTER[stufe];
    const k = await FesterKoerper.erstellen(gpu, { n, groesse: R * 2.3, radius: R, ort: this.pos, name: this.name,
      form: hier(this.art_.datei), quelle: stueck?.quelle });
    if (stueck) {
      k.c0 = [...stueck.c0]; k.abtrennen(stueck.maske);
      this.wach = true; this.getroffen = performance.now(); this.drift = stueck.drift;
    }
    k.beiBelegung = () => this.neuBelegt(k);
    const enc = gpu.device.createCommandEncoder();
    k.belegungLesen(enc); gpu.device.queue.submit([enc.finish()]); k.nachAbgabeAusfuehren();
    await k.abfrage;
    this.koerper = k; this.neuBelegt(k);
    this.bg = binden(gpu, this.pipeline, 0, [this.raum.kette.kameraPuffer, this.uF, k.uK, k.anzeige, gpu.lineareSampler, this.planck]);
    this.geschrieben = null; this.liegt = false;
    this.raum.geaendert();
  }

  async neu() {
    const alt = this.koerper; if (!alt || this.baut) return;
    this.baut = true; this.koerper = null;
    try {
      await alt.beenden(); await this.raum.gpu.device.queue.onSubmittedWorkDone(); alt.frei();
      this.strahl = null; this.wach = false; this.drift = null; this.festGeprueft = Infinity; this.vel = [0, 0, 0];
      this.halb = this.art_.halb.map((x) => x * this.S.groesse); this.radius = this.halb[1];
      this.pos[1] = Math.max(this.pos[1], this.radius);
      await this.baue();
    } finally { this.baut = false; }
  }

  /** Ein Laser trifft: ab jetzt rechnen, mit seinem Strahl */
  beschiessen(strahl, von, gluehen) {
    this.strahl = strahl; this.strahlVon = von; this.gluehen = gluehen;
    this.getroffen = performance.now(); this.wach = true;
  }

  /** Neue Belegung von der GPU: Ausdehnung, Unterseite (fürs Fallen) und – falls Material fehlt – die Trennprüfung */
  neuBelegt(k) {
    if (!k.bits) return;
    const n = k.n[0], h = k.h, bits = k.bits, unten = [];
    let min = [n, n, n], max = [-1, -1, -1];
    for (let w = 0; w < bits.length; w++) {
      if (!bits[w]) continue;
      for (let b = 0; b < 32; b++) {
        if (!((bits[w] >>> b) & 1)) continue;
        const i = w * 32 + b, x = i % n, y = ((i / n) | 0) % n, z = (i / (n * n)) | 0;
        if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
        if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
        if ((y === 0 || !istFest(bits, i - n)) && (x + z) % 2 === 0) unten.push([(x + 0.5 - n / 2) * h, (y - n / 2) * h, (z + 0.5 - n / 2) * h]);
      }
    }
    if (max[0] < 0) { if (this.koerper === k) this.raum.weg(this); return; }   // nichts mehr da: Körper entfernen
    this.halb = [0, 1, 2].map((a) => Math.max(Math.abs((min[a] - n / 2) * h - k.c0[a]), Math.abs((max[a] + 1 - n / 2) * h - k.c0[a])));
    this.radius = this.halb[1];
    this.unten = unten.length > 1500 ? unten.filter((_, i) => i % Math.ceil(unten.length / 1500) === 0) : unten;
    if (this.festGeprueft === Infinity) { this.festGeprueft = k.fest; return; }
    if (k.fest < this.festGeprueft && !this.teilt && this.koerper === k) { this.festGeprueft = k.fest; this.pruefeTrennung(k).catch((e) => console.error(this.name, e)); }
  }

  async pruefeTrennung(k) {
    this.teilt = true;
    try {
      const liste = stuecke(k.bits, k.n[0]);
      const klein = Math.round(150 * (k.n[0] / 80) ** 3);      // Krümel darunter gelten als Staub
      const gross = liste.filter((s) => s.anzahl >= klein);
      if (!gross.length) { await this.raum.weg(this); return; }
      if (liste.length === 1) return;
      const mitte = (s) => k.zelleZuRuhe(s.summe.map((x) => x / s.anzahl));
      const haupt = mitte(gross[0]);
      const anzahl = this.raum.andere().filter((i) => i.koerper).length + 1;
      for (const s of gross.slice(1, 1 + Math.max(0, HOECHSTENS - anzahl))) {
        const c0 = mitte(s), richtung = c0.map((x, i) => x - haupt[i]), l = Math.hypot(...richtung) || 1;
        await this.raum.teile(this, { pos: k.zuWelt(c0), S: { ...this.S }, stueck: { quelle: k, maske: s.bits, c0,
          drift: this.S.fallen ? null : richtung.map((x) => x / l * 0.25) } });
      }
      if (this.koerper !== k) return;
      k.abtrennen(gross[0].bits);
      const welt = k.zuWelt(haupt);
      k.c0 = haupt; k.c = welt; this.pos = [...welt]; this.geschrieben = null;
      this.festGeprueft = gross[0].anzahl; this.liegt = false;
      if (!this.S.fallen && gross.length > 1) {
        const r = mitte(gross[1]).map((x, i) => haupt[i] - x), l = Math.hypot(...r) || 1;
        this.drift = r.map((x) => x / l * 0.12);
      }
      this.neuBelegt(k);
      this.raum.geaendert(); this.raum.menueNeu?.();
    } finally { this.teilt = false; }
  }

  zeichne(enc) {
    const k = this.koerper; if (!k) return null;
    k.c = [...this.pos];
    const dt = Math.min(this.raum.dt, 1 / 30);
    if (!this.physik || dt <= 0) return null;
    if (this.wach) {
      const jetzt = performance.now(), trifft = this.strahl && jetzt - this.getroffen < 150;
      k.schritt(enc, dt, trifft ? this.strahl : this.kalt);
      if (++this.takt % 8 === 0) k.belegungLesen(enc);
      if (jetzt - this.getroffen > 600 && !k.liest && k.tmax < DRAPER) this.wach = false;
    }
    if (this.drift) {
      this.pos = this.pos.map((x, i) => x + this.drift[i] * dt);
      this.pos[1] = Math.max(this.pos[1], this.radius);
      this.drift = this.drift.map((x) => x * Math.exp(-dt * 1.5));
      if (Math.hypot(...this.drift) < 0.01) this.drift = null;
      k.c = [...this.pos]; this.raum.geaendert();
    }
    if (+this.S.fallen && !this.raum.greift) this.falle(dt);
    return null;
  }
  nachAbgabe() { this.koerper?.nachAbgabeAusfuehren(); }

  /** Fallen ohne Kippen: Punkte der Unterseite gegen Boden und das Material der anderen Körper */
  falle(dt) {
    if (!this.unten.length || (this.liegt && this.standGeprueft === this.raum.stand)) return;
    const k = this.koerper, andere = this.raum.andere().filter((i) => i.koerper);
    const stoesst = (y) => this.unten.some((p) => {
      const w = [p[0] - k.c0[0] + this.pos[0], p[1] - k.c0[1] + y, p[2] - k.c0[2] + this.pos[2]];
      return w[1] < -0.5 * k.h || andere.some((i) => i.koerper.festBei(w));
    });
    this.vel[1] -= this.raum.schwerkraft() * dt;
    let weg = this.vel[1] * dt, bewegt = false;
    while (Math.abs(weg) > 1e-4 && stoesst(this.pos[1] + weg)) weg *= 0.5;
    if (Math.abs(weg) > 1e-3) { this.pos[1] += weg; bewegt = true; }
    if (Math.abs(weg) < Math.abs(this.vel[1] * dt)) this.vel[1] = 0;
    k.c = [...this.pos];
    this.liegt = !bewegt;
    if (bewegt) this.raum.geaendert();
    this.standGeprueft = this.raum.stand;
  }

  ruht() { return !this.wach && !this.drift && !this.teilt && (!+this.S.fallen || (this.liegt && this.standGeprueft === this.raum.stand)); }

  zeichneFest(pass) {
    const k = this.koerper; if (!k) return;
    k.c = [...this.pos];
    const stand = k.c.join();
    if (stand !== this.geschrieben) { k.uniformsSchreiben(0); this.geschrieben = stand; }
    const l = this.raum.licht;
    this.raum.gpu.device.queue.writeBuffer(this.uF, 0, new Float32Array([...l.richtung, 1.6 * l.staerke, ...this.art_.farbton, 2.8e-5 * this.gluehen, 0.75, 0.8, 0.95, 0.45]));
    pass.setPipeline(this.pipeline); pass.setBindGroup(0, this.bg); pass.draw(3);
  }

  reize() { return [{ a: [...this.pos], r: Math.max(0.1, Math.min(...this.halb)), fest: true }]; }

  get gruppen() {
    return [{ id: 'koerper', titel: 'Effekt', offen: true,
      wahl: [{ k: 'fallen', name: 'Schwerkraft', optionen: [[0, 'schwebt'], [1, 'fällt']], wert: this.S.fallen }],
      regler: [{ k: 'groesse', name: 'Größe: halbe Breite (m)', min: 0.3, max: 2, schritt: 0.05, wert: this.standard.groesse, info: 'baut den Körper neu auf' }] }];
  }
  set(k, v) {
    this.S[k] = +v; this.liegt = false; this.vel = [0, 0, 0];
    if (k === 'groesse') { clearTimeout(this.bauTakt); this.bauTakt = setTimeout(() => this.neu(), 250); }
  }
  get aktionen() { return [{ name: 'Unversehrt', tat: () => this.neu() }]; }
  neuAufsetzen() { this.pos = [...this.start]; this.neu(); }
  stats() {
    const k = this.koerper; if (!k) return 'baut …';
    return `${(k.fest * k.h ** 3 * 1000).toFixed(0)} Liter Material · ${this.wach ? `rechnet (${Math.round(k.tmax)} K)` : 'ruht (keine Rechenzeit)'}`;
  }
  async vorFrei() { clearTimeout(this.bauTakt); await this.koerper?.beenden(); }
  frei() { this.koerper = null; }
}
