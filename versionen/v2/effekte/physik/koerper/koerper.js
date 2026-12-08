// Körper: fester, schneidbarer Körper als Abstandsfeld in einem Ruhegitter. Wiederverwendbar für jede Form
// (Objektdatei mit form_sdf). Bruch: Ist die Schnittschicht frei von Festzellen, zerfällt der Körper in zwei
// starre Teile; Masse und Schwerpunkt jeder Seite zählt die GPU, die Bewegung integriert die CPU
// (Newton-Euler: ẋ = v, q̇ = ½ ω ⊗ q; Trennimpuls aus dem Dampfdruck im Schnittspalt).
import { modul, rechnen, uniform, speicher, textur3d, binden, verteilen, wgslLaden } from '../../kern/gpu.js';
import { v3, q as Q } from '../../kern/mathe.js';

const WG = [4, 4, 4];
const hier = (d) => new URL(d, import.meta.url).href;

export const GESTEIN = {
  Tverdampfen: 3200, abtrag: 1 / 900, waermeleitung: 0.0004, strahlung: 2.5,
  absorption: 0.02, Tumgebung: 120, Tschmelz: 1500, heizung: 0.5,
  trennGeschw: 0.05, trennDrehung: 0.03, haut: 1.5e-4, bohrMax: 1.5,
};

export class FesterKoerper {
  static async erstellen(gpu, opt) { const k = new FesterKoerper(gpu, opt); await k.bauen(opt); return k; }

  // Platzhalter ohne Körper (für Ziele ohne festen Grund, z. B. Gasplanet)
  static async leer(gpu) {
    const k = new FesterKoerper(gpu, { n: 4, groesse: 1, vorhanden: false });
    await k.bauen({});
    return k;
  }

  constructor(gpu, { n = 128, groesse = 2, mitte = [0, 0, 0], radius = 0.5, vorhanden = true, name = 'koerper', ...p }) {
    this.gpu = gpu; this.name = name;
    this.n = [n, n, n]; this.groesse = groesse; this.mitte = mitte; this.radius = radius;
    this.h = groesse / n; this.vorhanden = vorhanden;
    this.p = { ...GESTEIN, ...p };
    this.teile = [{ c: [...mitte], c0: [...mitte], q: Q.ident(), v: [0, 0, 0], w: [0, 0, 0], aktiv: true, seite: 0 }];
    this.ebene = [0, 1, 0, 0];
    this.geteilt = false; this.zaehltGerade = false; this.bild = 0; this.t = 0;
  }

  async bauen({ form = hier('../../objekte/mond.wgsl') }) {
    const { gpu, n } = this, d = gpu.device;
    this.Z = [textur3d(gpu, n, 'rgba32float', `${this.name}.Z0`), textur3d(gpu, n, 'rgba32float', `${this.name}.Z1`)];
    this.anzeige = textur3d(gpu, n, 'rgba16float', `${this.name}.anzeige`);
    this.uK = uniform(gpu, 320, `${this.name}.K`);
    this.zaehler = speicher(gpu, 36, `${this.name}.zaehler`);
    this.lesen = d.createBuffer({ size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.uniformsSchreiben(0);
    if (!this.vorhanden) return;

    const formCode = (await wgslLaden(form)) + '\n' + (await wgslLaden(hier('koerper_anfang.wgsl')));
    const mForm = d.createShaderModule({ label: 'koerper_anfang', code: formCode });
    const info = await mForm.getCompilationInfo();
    const err = info.messages.filter((m) => m.type === 'error');
    if (err.length) throw new Error('Körperform: ' + err.map((m) => `Z.${m.lineNum}: ${m.message}`).join('\n'));
    const plForm = rechnen(gpu, mForm, 'form');
    const m = await modul(gpu, hier('koerper.wgsl'));
    this.plSchritt = rechnen(gpu, m, 'schritt');
    this.plZaehlen = rechnen(gpu, m, 'zaehlen');

    const enc = d.createCommandEncoder();
    const pass = enc.beginComputePass();
    verteilen(pass, plForm, [binden(gpu, plForm, 0, { 0: this.uK, 4: this.Z[0], 5: this.anzeige })], n, WG);
    pass.end();
    d.queue.submit([enc.finish()]);
  }

  // Nach Erstellen des Strahls: Bindgruppen, die Strahl/Treffer brauchen
  verbinden(strahl) {
    if (!this.vorhanden) return;
    const B = (pl, l) => binden(this.gpu, pl, 0, l);
    this.bgSchritt = [0, 1].map((i) => B(this.plSchritt, { 0: this.uK, 1: strahl.uS, 2: strahl.treffer, 3: this.Z[i], 4: this.Z[1 - i], 5: this.anzeige }));
    this.bgZaehlen = [0, 1].map((i) => B(this.plZaehlen, { 0: this.uK, 3: this.Z[i], 6: this.zaehler }));
    this.aktuell = 0;
  }

  setzen(p) { Object.assign(this.p, p); }

  // Bruchebene in Ruhelage (Normale, Punkt) – z. B. die vom Strahl überstrichene Ebene
  ebeneSetzen(normale, punkt) {
    const nn = v3.norm(normale);
    this.ebene = [...nn, v3.dot(nn, punkt)];
  }

  // Weltpunkt → Ruhelage (für Teil 0, vor dem Bruch identisch bis auf Verschiebung)
  zuRuhelage(x, i = 0) {
    const t = this.teile[i], R = Q.matrix(t.q), d = v3.sub(x, t.c);
    return v3.add(t.c0, R.map((s) => v3.dot(s, d)));
  }

  uniformsSchreiben(dt) {
    const f = new Float32Array(80), h = this.h, n = this.n, p = this.p;
    f.set([...this.mitte, h, 1, 0, 0, n[0] * h / 2, 0, 1, 0, n[1] * h / 2, 0, 0, 1, n[2] * h / 2], 0);
    new Uint32Array(f.buffer, 64, 4).set([...n, 0]);
    for (let i = 0; i < 2; i++) {
      const t = this.teile[i], o = 20 + i * 20;
      if (!t) continue;
      const R = Q.matrix(t.q);   // Spalten = Körperachsen in Welt → Zeilen von M (Welt → Ruhelage)
      f.set([...t.c, t.aktiv ? 1 : 0, ...t.c0, t.seite, ...R[0], 0, ...R[1], 0, ...R[2], 0], o);
    }
    f.set(this.ebene, 60);
    f.set([p.Tverdampfen, p.abtrag, p.waermeleitung, p.strahlung], 64);
    f.set([p.absorption, p.Tumgebung, p.Tschmelz, this.vorhanden ? 1 : 0], 68);
    f.set([p.heizung, dt, this.t, this.radius], 72);
    f.set([p.haut, this.geteilt ? this.bruchZeit + 1e-3 : 0, 0, 0], 76);
    this.gpu.device.queue.writeBuffer(this.uK, 0, f);
  }

  // Teilschritte: Die Fläche kann je Schritt höchstens eine Zelle zurückweichen (Abstandsfeld). Damit die Bohrgeschwindigkeit
  // weder von der Bildrate noch von der Zellgröße abhängt, werden n = ⌈v_max·dt/h⌉ Teilschritte gerechnet (v_max = `bohrMax`).
  schritt(enc, dt) {
    this.bewegen(dt);
    const n = Math.min(6, Math.max(1, Math.ceil(this.p.bohrMax * dt / this.h)));
    this.uniformsSchreiben(dt / n);
    if (!this.vorhanden) return;
    const pass = enc.beginComputePass({ label: `${this.name}.schritt` });
    for (let i = 0; i < n; i++) {
      verteilen(pass, this.plSchritt, [this.bgSchritt[this.aktuell]], this.n, WG);
      this.aktuell = 1 - this.aktuell;
    }
    pass.end();
    this.t += dt;
    if (!this.geteilt && this.pruefen && (++this.bild % 20 === 0 || (this.erzwingen && this.bild % 4 === 0)) && !this.zaehltGerade) this.zaehlen(enc);
  }

  // GPU zählt Festzellen in der Schnittschicht und je Seite (asynchron zurückgelesen)
  zaehlen(enc) {
    this.zaehltGerade = true;
    this.gpu.device.queue.writeBuffer(this.zaehler, 0, new Uint32Array(9));
    const pass = enc.beginComputePass();
    verteilen(pass, this.plZaehlen, [this.bgZaehlen[this.aktuell]], this.n, WG);
    pass.end();
    enc.copyBufferToBuffer(this.zaehler, 0, this.lesen, 0, 36);
    this.nachAbgabe = () => { this.abfrage = this._lesen(); };
  }
  async _lesen() {
    await this.lesen.mapAsync(GPUMapMode.READ);
    if (this.tot) return;
    const z = new Uint32Array(this.lesen.getMappedRange().slice(0, 36));
    this.lesen.unmap();
    this.zaehltGerade = false;
    this.letzteZaehlung = z;
    if ((z[0] === 0 || this.erzwingen) && z[1] > 50 && z[5] > 50 && !this.geteilt) this.teilen(z);
  }
  /** Vor dem Freigeben: laufende Rücklesung zu Ende bringen. */
  async beenden() { this.tot = true; if (this.abfrage) { try { await this.abfrage; } catch { /* Puffer schon weg */ } } }
  nachAbgabeAusfuehren() { if (this.nachAbgabe) { const f = this.nachAbgabe; this.nachAbgabe = null; f(); } }

  teilen(z) {
    const zelleZuWelt = (sx, sy, sz, anz) => {
      const c = [sx / anz + 0.5, sy / anz + 0.5, sz / anz + 0.5].map((x, i) => (x - this.n[i] / 2) * this.h);
      return v3.add(this.mitte, c);
    };
    const t0 = this.teile[0];
    const R = Q.matrix(t0.q);
    const zuWelt = (x0) => { const d = v3.sub(x0, t0.c0); return v3.add(t0.c, v3.add(v3.add(v3.mul(R[0], d[0]), v3.mul(R[1], d[1])), v3.mul(R[2], d[2]))); };
    const m = [z[1], z[5]], M = m[0] + m[1];
    const nW = v3.norm(v3.add(v3.add(v3.mul(R[0], this.ebene[0]), v3.mul(R[1], this.ebene[1])), v3.mul(R[2], this.ebene[2])));
    this.teile = [1, -1].map((seite, i) => {
      const o = 1 + i * 4;
      const c0 = zelleZuWelt(z[o + 1], z[o + 2], z[o + 3], z[o]);
      const anteil = m[1 - i] / M;   // Impulserhaltung: leichteres Teil fliegt schneller
      const ach = v3.norm(v3.cross(nW, [0.3, 1, 0.2]));
      return {
        c: zuWelt(c0), c0, q: [...t0.q], aktiv: true, seite,
        v: v3.add(t0.v, v3.mul(nW, seite * this.p.trennGeschw * 2 * anteil)),
        w: v3.add(t0.w, v3.mul(ach, seite * this.p.trennDrehung * 2 * anteil)),
      };
    });
    this.geteilt = true; this.bruchZeit = this.t;
    this.beiBruch?.(this);
  }

  bewegen(dt) {
    if (this.extern) return;   // eingebettet: die Welt gibt die Lage der Teile vor
    for (const t of this.teile) {
      if (!t.aktiv) continue;
      t.c = v3.add(t.c, v3.mul(t.v, dt));
      t.q = Q.integrieren(t.q, t.w, dt);
    }
  }
}
