// Gas-Löser: ein 3D-Gasvolumen (Rauch, Feuer, Wolken, Dampf) als wiederverwendbare Klasse.
// Weiß nichts von Strahl, Planet oder Mond: andere Module schreiben nur in `rand` (Wände) und `quelleS/quelleV` (Raten).
// Ablauf je Schritt: Quellen/Phasen → Advektion (MacCormack) → Rotation → Kräfte → Divergenz → Mehrgitter → Projektion.
import { modul, rechnen, uniform, textur3d, binden, verteilen } from '../../kern/gpu.js';
import { v3 } from '../../kern/mathe.js';

const WG = [4, 4, 4];
const hier = (d) => new URL(d, import.meta.url).href;

// Physikalische Voreinstellungen in Welteinheiten (werden je Gitter in Zelleinheiten umgerechnet).
export const GAS_STANDARD = {
  g: 9.8, schwereModus: 'konstant', oben: [0, 1, 0], schwerezentrum: [0, 0, 0], r0: 1,
  T0: 290, gammaUmg: 0, gammaAd: 0, alpha: 0.08,
  wirbel: 0.35, newton: 0.05, strahlung: 0.6, wand: 6, abkuehlung: 0,
  zerfallKondensat: 0.02, zerfallStaub: 0.03, zerfallDampf: 0.0,
  Tref: 2800, LRv: 50000, qref: 1, tau: 0.08, latent: 400, ausdehnung: 1, Tmax: 6000,
  wolke: null, // { unten, oben, dichte, dampf } in Weltlänge über Grund
  vZyklen: 2, glaettung: 2,
  schwamm: 2.5,          // Ausklingen von Rauch am offenen Rand [1/s]
  vmax: 6,               // Geschwindigkeitsgrenze [Welt/s]
  komp: 1 / (24 * 24),   // Kompressibilität κ der gedämpften Druckgleichung [1/Zelle²] (Λ = 24 Zellen)
};

export class GasVolumen {
  static async erstellen(gpu, opt) {
    const g = new GasVolumen(gpu, opt);
    await g.bauen();
    return g;
  }

  constructor(gpu, { n = 96, groesse = 1, mitte = [0, 0, 0], achsen = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], name = 'gas', ...p } = {}) {
    this.gpu = gpu; this.name = name;
    this.n = Array.isArray(n) ? n : [n, n, n];
    this.mitte = mitte; this.achsen = achsen;
    this.h = groesse / this.n[0];               // würfelförmige Zellen
    this.p = { ...GAS_STANDARD, ...p };
    this.t = 0;
    this.neuStart = true;
  }

  async bauen() {
    const { gpu, n } = this, d = gpu.device;
    const T = (f, l) => textur3d(gpu, n, f, `${this.name}.${l}`);
    this.S = [T('rgba16float', 'S0'), T('rgba16float', 'S1')];
    this.V = [T('rgba16float', 'V0'), T('rgba16float', 'V1')];
    this.Sh = T('rgba16float', 'Shut'); this.Vh = T('rgba16float', 'Vhut');
    this.W = T('rgba16float', 'wirbel');
    this.rand = T('rgba16float', 'rand');
    this.quelleS = T('rgba32float', 'quelleS');   // Raten können 1e7 K/s erreichen: fp16 (max 65504) liefe über
    this.quelleV = T('rgba32float', 'quelleV');

    // Mehrgitter-Stufen bis mindestens 4 Zellen je Achse
    this.stufen = [];
    for (let l = 0, m = [...n]; l < 8 && (l === 0 || m.every((x) => x >= 4)); l++, m = m.map((x) => x >> 1)) {
      if (l > 0 && !this.stufen[l - 1].n.every((x) => x % 2 === 0)) break;
      const Tl = (lb) => textur3d(gpu, m, 'r32float', `${this.name}.${lb}${l}`);
      this.stufen.push({ n: m, p: Tl('p'), b: Tl('b'), r: Tl('r'),
        u: [0, 1].map((f) => { const u = uniform(gpu, 32, `stufe${l}.${f}`); return u; }) });
    }
    this.L = this.stufen.length;
    this.stufen.forEach((s, l) => s.u.forEach((u, f) => {
      const w = l === this.L - 1 ? 1.6 : 1.0;
      d.queue.writeBuffer(u, 0, new Uint32Array([...s.n, f]));
      d.queue.writeBuffer(u, 16, new Float32Array([2 ** l, 2 ** l, w, this.p.komp]));
    }));

    this.uP = uniform(gpu, 176, `${this.name}.P`);
    this.uA = uniform(gpu, 16, `${this.name}.A`);
    this.uVol = uniform(gpu, 80, `${this.name}.volumen`);

    const [mq, ma, mk, mp, mm, m0] = await Promise.all([
      modul(gpu, hier('gas_quellen.wgsl')), modul(gpu, hier('gas_advektion.wgsl')),
      modul(gpu, hier('gas_kraefte.wgsl')), modul(gpu, hier('gas_projektion.wgsl')),
      modul(gpu, hier('poisson_mehrgitter.wgsl')), modul(gpu, hier('gas_anfang.wgsl'))]);
    const pl = {
      quellen: rechnen(gpu, mq, 'quellen'), vor: rechnen(gpu, ma, 'vorwaerts'), korr: rechnen(gpu, ma, 'korrektur'),
      rot: rechnen(gpu, mk, 'rotation'), kraft: rechnen(gpu, mk, 'kraefte'),
      div: rechnen(gpu, mp, 'divergenz'), proj: rechnen(gpu, mp, 'projektion'),
      glatt: rechnen(gpu, mm, 'glaetten'), res: rechnen(gpu, mm, 'residuum'),
      restr: rechnen(gpu, mm, 'restriktion'), prol: rechnen(gpu, mm, 'prolongation'),
      anfang: rechnen(gpu, m0, 'anfang'),
    };
    this.pl = pl;
    const B = (p, l) => binden(gpu, p, 0, l);
    const { S, V, Sh, Vh, W, rand, quelleS, quelleV, uP } = this, lin = gpu.lineareSampler, s0 = this.stufen[0];
    this.bg = {
      anfang: B(pl.anfang, { 0: uP, 1: this.uA, 2: S[0], 3: V[0] }),
      quellen: B(pl.quellen, [uP, S[0], V[0], quelleS, quelleV, rand, S[1], V[1]]),
      vor: B(pl.vor, { 0: uP, 1: lin, 2: V[1], 3: S[1], 4: V[1], 8: Sh, 9: Vh }),
      korr: B(pl.korr, { 0: uP, 1: lin, 2: V[1], 3: S[1], 4: V[1], 5: Sh, 6: Vh, 7: rand, 8: S[0], 9: V[0] }),
      rot: B(pl.rot, { 0: uP, 1: V[0], 5: W }),
      kraft: B(pl.kraft, { 0: uP, 1: V[0], 2: S[0], 3: W, 4: rand, 6: V[1] }),
      div: B(pl.div, { 0: uP, 1: V[1], 2: rand, 3: S[0], 4: quelleS, 6: s0.b }),
      proj: B(pl.proj, { 0: uP, 1: V[1], 2: rand, 5: s0.p, 7: V[0] }),
    };
    this.mg = this.stufen.map((s, l) => {
      const o = this.stufen[l + 1];
      return {
        glatt: s.u.map((u) => B(pl.glatt, { 0: u, 1: rand, 2: s.p, 3: s.b })),
        res: B(pl.res, { 0: s.u[0], 1: rand, 2: s.p, 3: s.b, 4: s.r }),
        restr: o && B(pl.restr, { 0: o.u[0], 2: o.p, 3: s.r, 4: o.b }),
        prol: o && B(pl.prol, { 0: s.u[0], 1: rand, 2: s.p, 5: o.p }),
      };
    });
  }

  // Welt ↔ Gitter für andere Module (Struktur `Volumen` in kern/raum.wgsl)
  volumenDaten() {
    const [ax, ay, az] = this.achsen, h = this.h, n = this.n;
    const f = new Float32Array(20);
    f.set([...this.mitte, h, ...ax, n[0] * h / 2, ...ay, n[1] * h / 2, ...az, n[2] * h / 2]);
    new Uint32Array(f.buffer, 64, 4).set([...n, 0]);
    return f;
  }
  weltZuZelle(x) {
    const d = v3.sub(x, this.mitte);
    return this.achsen.map((a, i) => v3.dot(d, a) / this.h + this.n[i] / 2);
  }

  setzen(p) { Object.assign(this.p, p); }
  zuruecksetzen() { this.neuStart = true; }

  uniformsSchreiben(dt) {
    const p = this.p, h = this.h, d = this.gpu.device;
    const zentrum = this.weltZuZelle(p.schwerezentrum);
    const oben = v3.norm(this.achsen.map((a) => v3.dot(p.oben, a)));
    const f = new Float32Array(44);
    new Uint32Array(f.buffer, 0, 4).set([...this.n, 0]);
    f.set([dt, h, this.t, 0], 4);
    f.set([...zentrum, p.g / h], 8);
    f.set([p.r0 / h, p.schwereModus === 'radial' ? 1 : 0, 0, 0], 12);
    f.set([...oben, 0], 16);
    f.set([p.T0, p.gammaUmg * h, p.gammaAd * h, p.alpha], 20);
    f.set([p.wirbel, p.newton, p.strahlung, p.wand], 24);
    f.set([p.zerfallKondensat, p.zerfallStaub, p.zerfallDampf, p.schwamm], 28);
    f.set([p.Tref, p.LRv, p.qref, p.tau], 32);
    f.set([p.latent, p.ausdehnung, p.Tmax, p.vmax], 36);
    f.set([p.abkuehlung, 0, 0, 0], 40);
    d.queue.writeBuffer(this.uP, 0, f);
    d.queue.writeBuffer(this.uVol, 0, this.volumenDaten());
    if (this.neuStart) {
      const w = p.wolke;
      d.queue.writeBuffer(this.uA, 0, new Float32Array(w ? [w.unten / h, w.oben / h, w.dichte, w.dampf] : [0, -1, 0, 0]));
    }
  }

  // Rechengebiet um k ganze Zellen verschieben (folgt der Quelle): der Inhalt bleibt in der Welt an seinem Ort, neu hinzukommende
  // Zellen bekommen den Anfangszustand. Kopie über Teilquader (WebGPU copyTextureToTexture mit Ursprung).
  verschiebe(k) {
    const d = this.gpu.device, n = this.n;
    if (!this.leerS) {
      this.leerS = textur3d(this.gpu, n, 'rgba16float', `${this.name}.leerS`);
      this.leerV = textur3d(this.gpu, n, 'rgba16float', `${this.name}.leerV`);
      this.uniformsSchreiben(0);
      d.queue.writeBuffer(this.uA, 0, new Float32Array([0, -1, 0, 0]));
      const e = d.createCommandEncoder(), pass = e.beginComputePass();
      verteilen(pass, this.pl.anfang, [binden(this.gpu, this.pl.anfang, 0, { 0: this.uP, 1: this.uA, 2: this.leerS, 3: this.leerV })], n, WG);
      pass.end(); d.queue.submit([e.finish()]);
    }
    for (let i = 0; i < 3; i++) this.mitte[i] += k.reduce((s, x, a) => s + x * this.achsen[a][i], 0) * this.h;
    const enc = d.createCommandEncoder({ label: `${this.name}.verschiebe` });
    const rest = k.map((x, i) => n[i] - Math.abs(x));
    for (const [feld, hilf, leer] of [[this.S[0], this.Sh, this.leerS], [this.V[0], this.Vh, this.leerV]]) {
      enc.copyTextureToTexture({ texture: feld }, { texture: hilf }, n);
      enc.copyTextureToTexture({ texture: leer }, { texture: feld }, n);
      if (rest.every((x) => x > 0)) enc.copyTextureToTexture({ texture: hilf, origin: k.map((x) => Math.max(x, 0)) },
        { texture: feld, origin: k.map((x) => Math.max(-x, 0)) }, rest);
    }
    d.queue.submit([enc.finish()]);
  }

  // Ein Zeitschritt. `rand`, `quelleS`, `quelleV` müssen vorher für diesen Schritt geschrieben sein.
  schritt(enc, dt) {
    this.uniformsSchreiben(dt);
    const pass = enc.beginComputePass({ label: `${this.name}.schritt` });
    const n = this.n, bg = this.bg, pl = this.pl;
    if (this.neuStart) { verteilen(pass, pl.anfang, [bg.anfang], n, WG); this.neuStart = false; }
    verteilen(pass, pl.quellen, [bg.quellen], n, WG);
    verteilen(pass, pl.vor, [bg.vor], n, WG);
    verteilen(pass, pl.korr, [bg.korr], n, WG);
    verteilen(pass, pl.rot, [bg.rot], n, WG);
    verteilen(pass, pl.kraft, [bg.kraft], n, WG);
    verteilen(pass, pl.div, [bg.div], n, WG);
    for (let z = 0; z < this.p.vZyklen; z++) this.vZyklus(pass);
    verteilen(pass, pl.proj, [bg.proj], n, WG);
    pass.end();
    this.t += dt;
  }

  glaetten(pass, l, anzahl) {
    const s = this.stufen[l];
    for (let i = 0; i < anzahl; i++) for (const f of [0, 1]) verteilen(pass, this.pl.glatt, [this.mg[l].glatt[f]], s.n, WG);
  }

  vZyklus(pass) {
    const L = this.L, pl = this.pl, nu = this.p.glaettung;
    for (let l = 0; l < L - 1; l++) {
      this.glaetten(pass, l, nu);
      verteilen(pass, pl.res, [this.mg[l].res], this.stufen[l].n, WG);
      verteilen(pass, pl.restr, [this.mg[l].restr], this.stufen[l + 1].n, WG);
    }
    this.glaetten(pass, L - 1, 24);
    for (let l = L - 2; l >= 0; l--) {
      verteilen(pass, pl.prol, [this.mg[l].prol], this.stufen[l].n, WG);
      this.glaetten(pass, l, nu);
    }
  }

  // Prüfwerkzeug: Max/Summe je Kanal eines Feldes (rgba16float) – nur zum Nachsehen, nicht in der Bildschleife
  async statistik(tex = this.S[0]) {
    const d = this.gpu.device, [nx, ny, nz] = this.n, f32 = tex.format === 'rgba32float';
    const bpp = f32 ? 16 : 8, zeile = Math.ceil(nx * bpp / 256) * 256;
    const buf = d.createBuffer({ size: zeile * ny * nz, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const e = d.createCommandEncoder();
    e.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: zeile, rowsPerImage: ny }, [nx, ny, nz]);
    d.queue.submit([e.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const raw = buf.getMappedRange(), h = f32 ? new Float32Array(raw) : new Uint16Array(raw), per = zeile / (f32 ? 4 : 2);
    const f16 = (x) => { const s = x >> 15, ex = (x >> 10) & 31, m = x & 1023;
      return (s ? -1 : 1) * (ex === 0 ? m / 1024 * 2 ** -14 : ex === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (ex - 15)); };
    const max = [-1e9, -1e9, -1e9, -1e9], sum = [0, 0, 0, 0], px = new Array(nx).fill(0); let nan = 0, inf = 0;
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
      const o = (z * ny + y) * per;
      for (let x = 0; x < nx; x++) for (let k = 0; k < 4; k++) {
        const v = f32 ? h[o + x * 4 + k] : f16(h[o + x * 4 + k]);
        if (v !== v) { nan++; continue; } if (!isFinite(v)) { inf++; continue; }
        if (v > max[k]) max[k] = v; sum[k] += v; if (k === 0 || k === 3) px[x] += v;
      }
    }
    buf.unmap(); buf.destroy();
    return { nan, inf, max: max.map((v) => +v.toPrecision(4)), summe: sum.map((v) => +v.toPrecision(4)),
      profilX: px.filter((_, i) => i % 4 === 0).map((v) => Math.round(v)) };
  }

  // Für Darstellung: aktuelles Skalarfeld (Kondensat, T, Dampf, Staub) und Geschwindigkeit
  get skal() { return this.S[0]; }
  get vel() { return this.V[0]; }
}
