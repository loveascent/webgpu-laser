// Körper: fester, schneidbarer Körper als Abstandsfeld in einem Ruhegitter. Wiederverwendbar für jede Form
// (Objektdatei mit form_sdf). Das Gitter IST das gespeicherte (verformte) Material: gerechnet wird nur, solange ein Strahl trifft
// oder etwas noch glüht – sonst liegt es unverändert im Speicher und kostet keine Rechenzeit (der Aufrufer ruft schritt() nicht).
// Trennung: Die GPU meldet, welche Zellen fest sind; die CPU sucht zusammenhängende Stücke (bruch.js).
import { modul, rechnen, uniform, speicher, textur3d, binden, verteilen, wgslLaden } from '../../kern/gpu.js';
import { istFest } from './bruch.js';

const WG = [4, 4, 4];
const hier = (d) => new URL(d, import.meta.url).href;

export const GESTEIN = {
  Tverdampfen: 3200, abtrag: 1 / 900, waermeleitung: 0.0004, strahlung: 2.5,
  absorption: 0.02, Tumgebung: 290, Tschmelz: 1500, heizung: 0.5, haut: 1.5e-4, bohrMax: 1.5,
};

const pipelines = new WeakMap();   // je GPU-Gerät (Zähler der Übergaben als Schlüssel) einmal übersetzen
async function pipelinesFuer(gpu) {
  const schluessel = gpu.device.queue;
  let p = pipelines.get(schluessel);
  if (!p) {
    p = (async () => {
      const m = await modul(gpu, hier('koerper.wgsl'));
      return { schritt: rechnen(gpu, m, 'schritt'), belegung: rechnen(gpu, m, 'belegung'), abtrennen: rechnen(gpu, m, 'abtrennen') };
    })();
    pipelines.set(schluessel, p);
  }
  return p;
}

export class FesterKoerper {
  static async erstellen(gpu, opt) { const k = new FesterKoerper(gpu, opt); await k.bauen(opt); return k; }

  // Platzhalter ohne Körper (für Gas ohne festen Gegenstand)
  static async leer(gpu) {
    const k = new FesterKoerper(gpu, { n: 4, groesse: 1, vorhanden: false });
    await k.bauen({});
    return k;
  }

  constructor(gpu, { n = 128, groesse = 2, radius = 0.5, ort = [0, 0, 0], vorhanden = true, name = 'koerper', ...p }) {
    this.gpu = gpu; this.name = name;
    this.n = [n, n, n]; this.groesse = groesse; this.mitte = [0, 0, 0]; this.radius = radius;   // mitte = Ursprung des Ruhegitters
    this.h = groesse / n; this.vorhanden = vorhanden;
    this.p = { ...GESTEIN, ...p };
    this.c = [...ort];          // Weltlage des Bezugspunkts …
    this.c0 = [0, 0, 0];        // … und dieser Punkt in Ruhelage
    this.t = 0; this.schritte = 0; this.liest = false; this.tmax = 0; this.fest = 0; this.bits = null;
    this.aktuell = 0;
    this.bgStrahl = new WeakMap();
  }

  async bauen({ form, quelle } = {}) {
    const { gpu, n } = this, d = gpu.device;
    this.Z = [textur3d(gpu, n, 'rgba32float', `${this.name}.Z0`), textur3d(gpu, n, 'rgba32float', `${this.name}.Z1`)];
    this.anzeige = textur3d(gpu, n, 'rgba16float', `${this.name}.anzeige`);
    this.uK = uniform(gpu, 320, `${this.name}.K`);
    this.uniformsSchreiben(0);
    if (!this.vorhanden) return;

    this.pl = await pipelinesFuer(gpu);
    const worte = this.worte = Math.ceil(n[0] * n[1] * n[2] / 32);
    this.belegt = speicher(gpu, 8 + worte * 4, `${this.name}.belegt`);
    this.maske = speicher(gpu, worte * 4, `${this.name}.maske`);
    this.lesen = d.createBuffer({ size: this.belegt.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

    const enc = d.createCommandEncoder();
    if (quelle) {
      // Abgetrenntes Stück: Material des Elternkörpers übernehmen (Verformung, Temperatur, Schlacke)
      enc.copyTextureToTexture({ texture: quelle.Z[quelle.aktuell] }, { texture: this.Z[0] }, n);
      enc.copyTextureToTexture({ texture: quelle.anzeige }, { texture: this.anzeige }, n);
    } else {
      const formCode = (await wgslLaden(form)) + '\n' + (await wgslLaden(hier('koerper_anfang.wgsl')));
      const mForm = d.createShaderModule({ label: 'koerper_anfang', code: formCode });
      const info = await mForm.getCompilationInfo();
      const err = info.messages.filter((m) => m.type === 'error');
      if (err.length) throw new Error('Körperform: ' + err.map((m) => `Z.${m.lineNum}: ${m.message}`).join('\n'));
      const plForm = rechnen(gpu, mForm, 'form');
      const pass = enc.beginComputePass();
      verteilen(pass, plForm, [binden(gpu, plForm, 0, { 0: this.uK, 4: this.Z[0], 5: this.anzeige })], n, WG);
      pass.end();
    }
    d.queue.submit([enc.finish()]);
    this.bgBelegung = [0, 1].map((i) => binden(gpu, this.pl.belegung, 0, { 0: this.uK, 3: this.Z[i], 6: this.belegt }));
    this.bgAbtrennen = [0, 1].map((i) => binden(gpu, this.pl.abtrennen, 0, { 0: this.uK, 3: this.Z[i], 4: this.Z[1 - i], 5: this.anzeige, 7: this.maske }));
  }

  setzen(p) { Object.assign(this.p, p); }

  // Weltpunkt → Ruhelage und zurück (Stücke werden verschoben, nicht gedreht)
  zuRuhelage(x) { return [x[0] - this.c[0] + this.c0[0], x[1] - this.c[1] + this.c0[1], x[2] - this.c[2] + this.c0[2]]; }
  zuWelt(x0) { return [x0[0] - this.c0[0] + this.c[0], x0[1] - this.c0[1] + this.c[1], x0[2] - this.c0[2] + this.c[2]]; }
  zelleZuRuhe(z) { return z.map((v, i) => (v + 0.5 - this.n[i] / 2) * this.h); }

  /** Liegt der Weltpunkt im Material? (aus der zuletzt gelesenen Belegung) */
  festBei(x) {
    if (!this.bits) return false;
    const n = this.n[0], r = this.zuRuhelage(x);
    const a = Math.floor(r[0] / this.h + n / 2), b = Math.floor(r[1] / this.h + n / 2), c = Math.floor(r[2] / this.h + n / 2);
    if (a < 0 || b < 0 || c < 0 || a >= n || b >= n || c >= n) return false;
    return !!istFest(this.bits, a + n * (b + n * c));
  }

  /** Erster Materialtreffer entlang ro + t·rd (rd normiert): t oder null. Gitter in halben Zellschritten durchlaufen. */
  treffer(ro, rd, tmax = 200) {
    if (!this.bits) return null;
    const halb = this.groesse / 2, o = this.zuRuhelage(ro);
    let ein = 0, aus = tmax;
    for (let k = 0; k < 3; k++) {
      const inv = 1 / (Math.abs(rd[k]) < 1e-9 ? 1e-9 : rd[k]), a = (-halb - o[k]) * inv, b = (halb - o[k]) * inv;
      ein = Math.max(ein, Math.min(a, b)); aus = Math.min(aus, Math.max(a, b));
    }
    for (let t = ein; t <= aus; t += this.h * 0.5) if (this.festBei([ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t])) return t;
    return null;
  }

  uniformsSchreiben(dt) {
    const f = new Float32Array(80), h = this.h, n = this.n, p = this.p;
    f.set([...this.mitte, h, 1, 0, 0, n[0] * h / 2, 0, 1, 0, n[1] * h / 2, 0, 0, 1, n[2] * h / 2], 0);
    new Uint32Array(f.buffer, 64, 4).set([...n, 0]);
    f.set([...this.c, 1, ...this.c0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], 20);
    f.set([p.Tverdampfen, p.abtrag, p.waermeleitung, p.strahlung], 64);
    f.set([p.absorption, p.Tumgebung, p.Tschmelz, this.vorhanden ? 1 : 0], 68);
    f.set([p.heizung, dt, this.t, this.radius], 72);
    f.set([p.haut, 0, 0, 0], 76);
    this.gpu.device.queue.writeBuffer(this.uK, 0, f);
  }

  bindungenFuer(strahl) {
    let b = this.bgStrahl.get(strahl);
    if (!b) {
      b = [0, 1].map((i) => binden(this.gpu, this.pl.schritt, 0, { 0: this.uK, 1: strahl.uS, 2: strahl.treffer, 3: this.Z[i], 4: this.Z[1 - i], 5: this.anzeige }));
      this.bgStrahl.set(strahl, b);
    }
    return b;
  }

  // Teilschritte: Die Fläche kann je Schritt höchstens eine Zelle zurückweichen (Abstandsfeld). Damit die Bohrgeschwindigkeit
  // weder von der Bildrate noch von der Zellgröße abhängt, werden n = ⌈v_max·dt/h⌉ Teilschritte gerechnet (v_max = `bohrMax`).
  schritt(enc, dt, strahl) {
    const bg = this.bindungenFuer(strahl);
    const m = Math.min(6, Math.max(1, Math.ceil(this.p.bohrMax * dt / this.h)));
    this.uniformsSchreiben(dt / m);
    const pass = enc.beginComputePass({ label: `${this.name}.schritt` });
    for (let i = 0; i < m; i++) {
      verteilen(pass, this.pl.schritt, [bg[this.aktuell]], this.n, WG);
      this.aktuell = 1 - this.aktuell;
    }
    pass.end();
    this.t += dt; this.schritte += m;
  }

  /** Belegung und Höchsttemperatur anfordern; nach dem Absenden `nachAbgabeAusfuehren()` rufen */
  belegungLesen(enc) {
    if (this.liest || !this.vorhanden) return;
    this.liest = true;
    this.gpu.device.queue.writeBuffer(this.belegt, 0, new Uint32Array(this.belegt.size / 4));
    const pass = enc.beginComputePass({ label: `${this.name}.belegung` });
    verteilen(pass, this.pl.belegung, [this.bgBelegung[this.aktuell]], this.n, WG);
    pass.end();
    enc.copyBufferToBuffer(this.belegt, 0, this.lesen, 0, this.belegt.size);
    this.nachAbgabe = () => { this.abfrage = this._lesen(); };
  }
  async _lesen() {
    try {
      await this.lesen.mapAsync(GPUMapMode.READ);
      if (this.tot) return;
      const z = new Uint32Array(this.lesen.getMappedRange().slice(0));
      this.lesen.unmap();
      this.tmax = z[0]; this.fest = z[1]; this.bits = z.subarray(2, 2 + this.worte);   // der Puffer ist auf 16 Byte aufgerundet
      this.beiBelegung?.(this);
    } finally { this.liest = false; }
  }
  nachAbgabeAusfuehren() { if (this.nachAbgabe) { const f = this.nachAbgabe; this.nachAbgabe = null; f(); } }

  /** Nur die Zellen der Maske behalten, der Rest wird leer */
  abtrennen(maske) {
    const d = this.gpu.device;
    d.queue.writeBuffer(this.maske, 0, maske);
    this.uniformsSchreiben(0);
    const enc = d.createCommandEncoder({ label: `${this.name}.abtrennen` });
    const pass = enc.beginComputePass();
    verteilen(pass, this.pl.abtrennen, [this.bgAbtrennen[this.aktuell]], this.n, WG);
    pass.end();
    d.queue.submit([enc.finish()]);
    this.aktuell = 1 - this.aktuell;
    this.bits = maske.slice();
  }

  /** Texturen und Puffer dieses Körpers freigeben (nach beenden() und fertiger GPU-Arbeit) */
  frei() { for (const r of [...(this.Z ?? []), this.anzeige, this.uK, this.belegt, this.maske, this.lesen]) r?.destroy(); }

  /** Vor dem Freigeben: laufende Rücklesung zu Ende bringen. */
  async beenden() { this.tot = true; if (this.abfrage) { try { await this.abfrage; } catch { /* Puffer schon weg */ } } }
}
