// Szene „Todesstern → Mond“: Strahl schwenkt über einen Gesteinsmond, schneidet ihn (Pegelmengen-Abtrag) bis er in zwei Hälften bricht;
// Rauch/Feuer im Gasgitter um den Mond mit radialer Schwere. Nutzt die allgemeinen Module unter effekte/physik.
//
// Zwei Betriebsarten:
//  • Seite (laser-wand): Himmel, Gasplanet, Todesstern, Mond; zeichnet direkt auf den Bildschirm.
//  • eingebettet (opt.kopflos): nur Mond, Todesstern, Strahl, Rauch/Feuer; liefert premultipliziertes RGBA + Tiefe als Texturen.
//    opt.strahlHell: Strahl in der Luft selbst zeichnen (Standard 0: die Welt zeichnet ihn). opt.nurSpuren: Körper deckt nur geschmolzen/heiß
//    (für einen Körper, der das Gelände eines echten Planeten nachbildet, der sich selbst zeichnet).
//    Die Welt-Schicht (src/welt) legt das Ergebnis mit Tiefenvergleich über ihre Szene. Alle Längen sind „lokal“: Mondradius 0.8,
//    Ursprung = Mondmitte; die Welt rechnet Kamera, Todesstern und Sonne in diese Einheiten um (Maßstab = Mondradius der Welt / 0.8).
import { modul, uniform } from '../kern/gpu.js';
import { v3, basis } from '../kern/mathe.js';
import { FesterKoerper } from '../physik/koerper/koerper.js';
import { Strahl } from '../physik/strahl/strahl.js';
import { Kopplung } from '../physik/kopplung/kopplung.js';
import { GasVolumen } from '../physik/gas/gas.js';
import { VolumenBild } from '../licht/volumen.js';
import { rayleigh, linieRGB, RHO, CP, SIGMA_SB } from './werte.js';

// Dynamischer Aufruf (kein Literal), damit der Bündler die Shader-Dateien nicht in umbenannte Assets verwandelt: die Welt lädt sie aus dem WGSL-Paket.
const hier = (d) => new URL(d, import.meta.url).href;

const SEITE = { ts: { mitte: [-9, 1, 4], r: 1 }, planet: { mitte: [10, -1, -6], r: 6 }, mond: { mitte: [3, 0.5, 2], r: 0.8 } };
const EINGEBETTET = { ts: { mitte: [-12, 0.5, 2], r: 1 }, planet: { mitte: [0, -1e4, 0], r: 1 }, mond: { mitte: [0, 0, 0], r: 0.8 } };

const SCHWENK_ENDE = 9;   // Schwenkparameter am Ende (Strahl 1,25 Radien hinter der Mondmitte)

export const name = 'Mond';
export const kamera = { ziel: [...SEITE.mond.mitte], abstand: 4.2, yaw: -0.9, pitch: 0.2 };
export const vorgaben = { P: 1e8, w0: 0.03, schwenk: 1.2, dampf: 10, staub: 5 };
export const MOND_RADIUS = 0.8;

export async function erstellen(gpu, Q_, planck, uKam, opt = {}) {
  const d = gpu.device;
  const kopflos = !!opt.kopflos;
  const Ort = kopflos ? EINGEBETTET : SEITE;
  const TS = { mitte: [...(opt.ts?.mitte ?? Ort.ts.mitte)], r: opt.ts?.r ?? Ort.ts.r };
  const MUENDUNG = opt.ts?.muendung ?? TS.r * 1.3;   // Abstand des Strahlaustritts vom Mittelpunkt des Todessterns
  const OHNE_KOERPER = !!opt.ts?.ohneKoerper;      // eingebettet zeichnet die Welt das Modell des Todessterns selbst
  const PLANET = { mitte: [...Ort.planet.mitte], r: Ort.planet.r }, MOND = Ort.mond;
  let PS = [0, 0, 0, 0];   // Planetenschein: Farbe rgb, Stärke (relativ zum Sonnenlicht); eingebettet setzt ihn die Welt
  let SONNE = v3.norm(opt.sonne ?? [-0.35, 0.45, 0.82]);
  let TINT = opt.tint ?? (kopflos ? [1, 1, 1] : [0.45, 0.6, 1.0]);   // eingebettet: Farbton des Gesteins (passend zur gebackenen Kugel der Welt)
  if (kopflos && !uKam) uKam = uniform(gpu, 80, 'kamera');

  const koerper = await FesterKoerper.erstellen(gpu, { n: Q_.koerper, groesse: MOND.r * 2.3, mitte: MOND.mitte, radius: MOND.r });
  const strahl = await Strahl.erstellen(gpu, {});
  koerper.verbinden(strahl); strahl.verbinden(koerper); koerper.pruefen = true;
  const n = Q_.gas[0];
  const gas = await GasVolumen.erstellen(gpu, { n: [n, n, Q_.gas[2]], groesse: MOND.r * (opt.gasR ?? (kopflos ? 4 : 3.2)), mitte: MOND.mitte, name: 'mondrauch',
    schwereModus: 'radial', schwerezentrum: MOND.mitte, r0: MOND.r, g: 9.8, T0: 290, alpha: 0.05, newton: 0.06, strahlung: 0.02,   // Werte der Szene „Wand“ (dort abgestimmt): Rauch steigt und quillt, statt rasch zu zerfallen
    zerfallKondensat: 0.2, zerfallStaub: 0.25, Tref: 2600, LRv: 40000, tau: 0.05, latent: 300, Tmax: 5000, vZyklen: Q_.zyklen });
  const kopplung = await Kopplung.erstellen(gpu, gas, strahl, koerper, { Tdampf: 3200 });
  const vol = await VolumenBild.erstellen(gpu, gas, koerper, strahl, planck);

  const uZ = uniform(gpu, 160, 'szene');
  const [mSz, mZg] = await Promise.all([modul(gpu, hier('../bild/szene.wgsl')),
    modul(gpu, hier('../bild/zeigen.wgsl'))]);
  const plSz = d.createRenderPipeline({ layout: 'auto', vertex: { module: mSz, entryPoint: 'vollbild' },
    fragment: { module: mSz, entryPoint: 'bild', targets: [{ format: 'rgba16float' }, { format: 'r32float' }] } });
  const plZg = d.createRenderPipeline({ layout: 'auto', vertex: { module: mZg, entryPoint: 'vollbild' },
    fragment: kopflos
      ? { module: mZg, entryPoint: 'zeigen_kopflos', targets: [{ format: 'rgba8unorm' }, { format: 'r32float' }] }
      : { module: mZg, entryPoint: 'zeigen', targets: [{ format: gpu.format }] } });
  const bg = (pl, liste) => d.createBindGroup({ layout: pl.getBindGroupLayout(0), entries: liste.map((r, i) =>
    ({ binding: i, resource: r instanceof GPUBuffer ? { buffer: r } : r instanceof GPUTexture ? r.createView() : r })) });
  const bgSz = bg(plSz, [uKam, uZ, koerper.uK, koerper.anzeige, gpu.lineareSampler, planck, strahl.uS, strahl.treffer]);

  let rauchAus = false;   // v2: Haken Rauch
  let ziele = null, volZiele = null, bgZg = null, groesse = [0, 0], schwenk = 0, zeit = 0, durchZaehler = 9, verweil = 0;
  let ausgabe = null;   // eingebettet: [premultipliziertes RGBA (rgba8unorm), Abstand (r32float)]
  const zieleBauen = (w, h) => {
    ziele?.forEach((t) => t.destroy()); volZiele?.forEach((t) => t.destroy()); ausgabe?.forEach((t) => t.destroy());
    const T = (f) => d.createTexture({ size: [w, h], format: f, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
    ziele = [T('rgba16float'), T('r32float')];
    // Volumen (Rauch, Feuer) in kleinerer Auflösung rechnen, kantenerhaltend hochrechnen: Szene und Strahl bleiben scharf
    const vw = Math.max(16, Math.round(w * Q_.volSkala)), vh = Math.max(16, Math.round(h * Q_.volSkala));
    const TV = (f) => d.createTexture({ size: [vw, vh], format: f, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    volZiele = [TV('rgba16float'), TV('r32float')];
    if (kopflos) ausgabe = [T('rgba8unorm'), T('r32float')];
    vol.ziele(uKam, ziele[1]);
    bgZg = bg(plZg, [uKam, ziele[0], ziele[1], strahl.uS, strahl.treffer, volZiele[0], volZiele[1]]);
  };

  // Bruch melden: Lage, Geschwindigkeit und Massenanteil der beiden Hälften (lokale Einheiten)
  koerper.beiBruch = (k) => {
    const z = k.letzteZaehlung, M = (z?.[1] ?? 1) + (z?.[5] ?? 1);
    szene.beiBruch?.(k.teile.map((t, i) => ({ c: [...t.c], v: [...t.v], w: [...t.w], q: [...t.q], seite: t.seite, anteil: (z?.[i === 0 ? 1 : 5] ?? 1) / M, c0: [...t.c0] })));
  };

  const szene = {
    beiBruch: null,
    feststehend: false,
    strahlRichtung: [1, 0, 0],
    gas, koerper, strahl, kopplung, vol, TS, MOND,
    neu() { schwenk = 0; },   // neuer Mond: Szene neu laden (Knopf „Neu“ in main lädt neu, wenn neuLaden gesetzt)
    neuLaden: true,
    /** eingebettet: Sonnenrichtung (lokal) */
    setzeSonne(r) { SONNE = v3.norm(r); },
    /** eingebettet: Lage des Planeten (lokal) und sein zurückgeworfenes Licht auf dem Mond (Farbe rgb, Stärke relativ zum Sonnenlicht) */
    setzePlanet(mitte, r, rgb, staerke) { PLANET.mitte = [...mitte]; PLANET.r = r; PS = [...rgb, staerke]; },
    /** eingebettet: Farbton des Gesteins (multipliziert die Albedo) */
    setzeTint(rgb) { TINT = [...rgb]; },
    /** eingebettet: Kamera (lokal) – die Welt schreibt sie vor jedem Bild */
    setzeKamera({ pos, vor, rechts, oben, tanHalbFov, breite, hoehe, zeit: t, belichtung }) {
      d.queue.writeBuffer(uKam, 0, new Float32Array([...pos, tanHalbFov, ...vor, 0, ...rechts, 0, ...oben, 0, breite, hoehe, t, belichtung]));
    },
    zielen(ro, rd) {
      const oc = v3.sub(ro, MOND.mitte), b = v3.dot(oc, rd), c = v3.dot(oc, oc) - MOND.r * MOND.r, D = b * b - c;
      return D > 0 ? v3.add(ro, v3.mul(rd, -b - Math.sqrt(D))) : null;
    },
    get ausgabe() { return ausgabe; },
    /** Fortschritt 0…1 des Schwenks */
    get fortschritt() { return koerper.geteilt ? 1 : Math.min(schwenk / SCHWENK_ENDE, 1); },
    get geteilt() { return koerper.geteilt; },
    status: () => (koerper.geteilt ? 'Mond GETEILT' : `Schnitt ${Math.min(schwenk / SCHWENK_ENDE * 100, 100).toFixed(0)} %${schwenk > 0 && !koerper.geteilt ? (durchZaehler >= 2 ? ' · durch' : ' · brennt') : ''}`)
      + (koerper.letzteZaehlung ? ` · Festzellen in Schnittebene ${koerper.letzteZaehlung[0]}` : ''),
    /** eingebettet: nach dem Bruch gibt die Welt die Lage der beiden Hälften vor (lokal); Bewegung und Schwerkraft rechnet die Welt. */
    setzeTeile(teile) {
      koerper.extern = true;
      teile.forEach((t, i) => { const k = koerper.teile[i]; if (!k) return; k.c = [...t.c]; if (t.q) k.q = [...t.q]; k.v = [0, 0, 0]; k.w = [0, 0, 0]; });
    },
    schritt(enc, dt, R, an, mausZiel) {
      zeit += dt;
      // Schwenk mit Regelung: der Strahl wandert erst weiter, wenn er an der aktuellen Stelle durchgebrannt ist (kein Festkörper mehr
      // im Weg). Dadurch wird jede Stelle sauber durchtrennt – unabhängig von Auflösung, Leistung und Werkstoff.
      const ti = strahl.treffInfo;
      if (ti.art < 0.5 || ti.art > 1.5) durchZaehler = Math.min(durchZaehler + 1, 9); else durchZaehler = 0;
      const durch = durchZaehler >= 2;
      // Hängt der Strahl an einem Rest fest (grobes Gitter, schräger Rand), kriecht er nach 2 s trotzdem langsam weiter; Reste räumt die Teilung auf.
      verweil = durch ? 0 : verweil + dt;
      const tempo = durch ? 1 : verweil > 2 ? 0.2 : 0;
      // `feststehend`: Strahl steht fest im Raum, der Mond fliegt hindurch (eingebettet, siehe Todesstern-Szene) – dann gibt es keinen Schwenk und keine erzwungene Teilung
      if (an && !koerper.geteilt && !this.feststehend) schwenk = Math.min(SCHWENK_ENDE, schwenk + dt * R.schwenk * tempo);
      // Ganz durchgeschwenkt und frei: Teilung erzwingen (bleibt in grober Auflösung ein dünner Rest in der Schnittschicht, würde er sonst nie brechen)
      if (an && !koerper.geteilt && !this.feststehend && schwenk >= SCHWENK_ENDE && durch) koerper.erzwingen = true;
      const quer = v3.norm(v3.cross(v3.norm(v3.sub(MOND.mitte, TS.mitte)), [0.15, 1, 0]));
      const ziel = mausZiel ?? v3.add(MOND.mitte, v3.mul(quer, (Math.min(schwenk / SCHWENK_ENDE, 1) * 2 - 1) * MOND.r * 1.25));
      const dir = v3.norm(v3.sub(ziel, TS.mitte));
      const quelle = v3.add(TS.mitte, v3.mul(dir, MUENDUNG));
      this.strahlRichtung = dir;
      const abstand = v3.len(v3.sub(ziel, quelle));
      // Todesstern so drehen, dass die Schüsselachse (0, sin α, cos α) aufs Ziel zeigt
      const [b1, b2] = basis(dir), al = Math.atan2(0.57, 0.82);
      const ay = v3.add(v3.mul(dir, Math.sin(al)), v3.mul(b2, Math.cos(al)));
      const az = v3.sub(v3.mul(dir, Math.cos(al)), v3.mul(b2, Math.sin(al)));
      strahl.zielen(quelle, ziel); strahl.aktiv = an && !koerper.geteilt;   // nach dem Schnitt feuert der Todesstern nicht weiter
      strahl.setzen({ leistung: R.P, rayleigh: rayleigh(R), taillenAbstand: R.fokus * abstand, farbe: linieRGB(R.lambda), helligkeit: kopflos ? (opt.strahlHell ?? 0) : 4,   // eingebettet zeichnet die Station den Strahl in der Luft selbst; hier nur die Wirkung im Mond
        taille: Math.max(R.w0, 1.5 * koerper.h) });   // schmaler als 1,5 Zellen kann das Gitter nicht schneiden
      if (!koerper.geteilt && !mausZiel) koerper.ebeneSetzen(v3.cross(dir, quer), quelle);
      // Gestein: q = A I e^(−s/δ)/δ, ρc ∂T/∂t = q; Abtrag Δφ = h c (T − T_v)/L; Abstrahlung εσ T⁴ · (1/h)/(ρc)
      koerper.setzen({ Tverdampfen: R.Tv, abtrag: CP / (R.Lv * 1e6), waermeleitung: R.alpha, absorption: R.delta * 1e-3,
        heizung: R.A / (RHO * CP), strahlung: R.eps * SIGMA_SB / (RHO * CP) * 1e9, haut: R.haut * 1e-3, bohrMax: R.bohr, Tumgebung: 120 });
      rauchAus = !!((R.__schalter ?? 0) & 4);
      kopplung.setzen({ dampfJeAbtrag: R.dampf, staubJeAbtrag: R.staub, strahlGeschw: R.jet, Tdampf: R.Tv });
      gas.setzen({ wirbel: R.wirbel, strahlung: R.kuehl, newton: R.mischen });
      vol.setzen({ planckSkala: 2.8e-5 * R.gluehen, sigmaKond: 40, sigmaStaub: 50, umgebung: R.umgebung ?? 0.02, dampfGluehen: R.dampfGluehen ?? 4,
        kond: [R.albedo, R.albedo * 0.95, R.albedo * 0.9], staub: [R.albedo * 0.85, R.albedo * 0.68, R.albedo * 0.5] });
      d.queue.writeBuffer(uZ, 0, new Float32Array([...SONNE, 1.6 * R.sonne, ...(((R.__schalter ?? 0) & 32) ? EINGEBETTET.planet.mitte : PLANET.mitte), PLANET.r, 0, 1, 0, zeit * 0.01,   /* v2: Haken Gasplanet */
        ...TINT, 0.25, ...TS.mitte, OHNE_KOERPER ? 0 : TS.r, ...b1, 0, ...ay, 0, ...az, 0, 2.8e-5 * R.gluehen, 0.05, kopflos ? 1 : 0, opt.nurSpuren ? 1 : 0, ...PS]));
      strahl.schritt(enc, dt);
      koerper.schritt(enc, dt);
      kopplung.schritt(enc);
      gas.schritt(enc, dt);
      vol.lichtRechnen(enc, [...SONNE, 1.6 * R.sonne]);
      this.belichtung = R.belichtung;
    },
    /** Seite: zeichnet auf `ansicht` (Bildschirm). Eingebettet: zeichnet in die eigenen Texturen und gibt sie zurück. */
    zeichnen(enc, ansicht, w, h) {
      if (w !== groesse[0] || h !== groesse[1]) { groesse = [w, h]; zieleBauen(w, h); }
      const p1 = enc.beginRenderPass({ colorAttachments: [
        { view: ziele[0].createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, kopflos ? 0 : 1] },
        { view: ziele[1].createView(), loadOp: 'clear', storeOp: 'store', clearValue: [1e6, 0, 0, 0] }] });
      p1.setPipeline(plSz); p1.setBindGroup(0, bgSz); p1.draw(3); p1.end();
      if (rauchAus) {   // v2: Haken Rauch aus → Volumen leer (rgb 0, Durchlass 1), sonst wie v1
        enc.beginRenderPass({ colorAttachments: [{ view: volZiele[0].createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
          { view: volZiele[1].createView(), loadOp: 'clear', storeOp: 'store', clearValue: [1e6, 0, 0, 0] }] }).end();
      } else vol.zeichnen(enc, volZiele);
      const p2 = enc.beginRenderPass({ colorAttachments: kopflos
        ? ausgabe.map((t) => ({ view: t.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }))
        : [{ view: ansicht, loadOp: 'clear', storeOp: 'store' }] });
      p2.setPipeline(plZg); p2.setBindGroup(0, bgZg); p2.draw(3); p2.end();
      return ausgabe;
    },
    nachAbgabe() { koerper.nachAbgabeAusfuehren(); strahl.nachAbgabeAusfuehren(); },
    beenden: async () => { await koerper.beenden(); await strahl.beenden(); },   // Freigeben aller Texturen/Puffer übernimmt der Aufrufer (gpu.verfolgt)
  };
  return szene;
}
