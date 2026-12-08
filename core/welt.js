// Die eine 3D-Karte: Effekte setzen, bewegen, entfernen; je Bild Reize sammeln, jede Instanz rechnen und zeichnen, zusammensetzen.
// Regel „nur was läuft, kostet“: der Code eines Effekts wird erst beim ersten Spawn geladen (import()), seine Pipelines entstehen in
// erzeuge() und beim Entfernen wird alles freigegeben. Bewegt sich nichts (keine laufende Physik, Kamera und Regler ruhig), geht
// KEINE Arbeit an die GPU.
import { gpuAusGeraet, bildSchleife } from '../lib/kern/gpu.js';
import { erstelleBildkette } from './bildkette.js';
import { OrbitKamera } from './kamera.js';
import { reizeFuer, beschreibe, abstand, windBei } from './reize.js';
import { erstelleTeilchen } from '../lib/teilchen/teilchen.js';

export const BODEN = 0, KARTE = 30000;   // halbe Kantenlänge (m): groß genug für Vulkan (24 km) und Pilzwolke im echten Maßstab
const MAX_MESSEN = 24;

export const LICHT = {
  // Atelier: heller Testraum (Fotostudio-Hohlkehle). Himmel pastell-blau, Boden mittelgrau-blau: Glühen UND dunkler Rauch bleiben lesbar.
  // Anzeigewerte nach Filmkurve + Gamma: Zenit kräftig blau, Horizont lavendel-weiß, Boden blau-lavendel (Werte linear, vor Filmkurve).
  Atelier: { farbe: [1.0, 0.97, 0.92], zenit: [0.16, 0.34, 1.15], horizont: [1.55, 1.3, 1.8] },
  Tag: { farbe: [1.0, 0.95, 0.86], zenit: [0.035, 0.07, 0.16], horizont: [0.14, 0.18, 0.26] },
  Abend: { farbe: [1.0, 0.55, 0.28], zenit: [0.02, 0.022, 0.06], horizont: [0.17, 0.07, 0.045] },
  Nacht: { farbe: [0.5, 0.62, 1.0], zenit: [0.0015, 0.0025, 0.007], horizont: [0.008, 0.012, 0.024] },
  Studio: { farbe: [1.0, 0.98, 0.96], zenit: [0.012, 0.014, 0.019], horizont: [0.042, 0.047, 0.058] },
};

export function weltStarten(geraet, canvas, katalog) {
  const d = geraet.device;
  const kette = erstelleBildkette({ device: d, format: geraet.format });
  const kam = new OrbitKamera();
  const instanzen = [];
  const module = new Map();          // art → geladenes Modul (nur was je gespawnt wurde)
  const einstellungen = { stufe: 'mittel', schwerkraft: 9.8, koppeln: true, maxFps: 60, skala: 1, pause: false,
    sonneAz: 55, sonneHoehe: 38, sonneStaerke: 1, licht: 'Atelier', leuchten: 1, massstab: true,
    echt: localStorage.getItem('vfx-massstab') !== 'kompakt' };   // echt: Effekte in Quellengröße (Meter), sonst kompakt wie bis 06.12.
  let teilchen = null, bildNr = 0;
  const licht = () => {
    const a = einstellungen.sonneAz * Math.PI / 180, h = einstellungen.sonneHoehe * Math.PI / 180, c = Math.cos(h);
    return { richtung: [c * Math.cos(a), Math.sin(h), -c * Math.sin(a)], staerke: einstellungen.sonneStaerke, ...LICHT[einstellungen.licht] };
  };
  const welt = { geraet, kam, instanzen, module, einstellungen, katalog, licht, gewaehlt: null, reize: [], schmutzig: true,
    fps: 0, uebergabenJeSekunde: 0, gpuMs: new Map(), zuhoerer: new Set(), zeiger: { x: 0.5, y: 0.5, vx: 0, vy: 0, strahl: null }, greift: false,
    zielen: { an: false, feuert: false }, laser: null, stand: 0,
    hand: { werkzeug: 'schneiden', druck: false } };   // Waffenleiste (Schneiden/Zeichnen/Angriff/Greifen); druck = Maus hält Feuer
     // stand: zählt Änderungen an festen Körpern (Fallen neu prüfen)
  const melde = (was) => welt.zuhoerer.forEach((f) => f(was));
  welt.schmutz = () => { welt.schmutzig = true; };

  let zaehler = 0, warteschlange = Promise.resolve();
  /** Das Gegenüber eines Effekts. Jede Instanz bekommt ihr eigenes `gpu` (verfolgte Ressourcen). */
  function raumFuer(huelle) {
    const gpu = gpuAusGeraet(d, geraet.format);
    gpu.name = geraet.name; gpu.fehler = geraet.fehler;
    return { gpu, kam, BODEN, KARTE, kette, zeiger: welt.zeiger, dt: 1 / 60,
      get stufe() { return einstellungen.stufe; }, get sonne() { return licht().richtung; }, get licht() { return licht(); },
      get greift() { return welt.greift && welt.gewaehlt === huelle.ref; },
      schwerkraft: () => einstellungen.schwerkraft,
      get bildNr() { return bildNr; },
      /** gemeinsame Funken und Staub (entstehen beim ersten Gebrauch) */
      teilchen: () => (teilchen ??= erstelleTeilchen(geraet, kette)),
      get hand() { return welt.hand; },
      andere: () => instanzen.filter((i) => i.id !== huelle.id),
      reizeFuer(mitte, halb, max) {
        const l = einstellungen.koppeln ? reizeFuer(welt.reize, huelle.id, mitte, halb, max) : [];
        if (huelle.ref) huelle.ref.empfangen = l;
        return l;
      },
      menueNeu: () => melde('panel'),
      get zielen() { return welt.zielen; },
      get stand() { return welt.stand; },
      geaendert: () => { welt.stand++; welt.schmutz(); },
      /** der Laser, den die Maus im Zielmodus führt: der zuletzt gewählte, sonst der erste */
      aktiverLaser: () => (instanzen.includes(welt.laser) ? welt.laser : instanzen.find((i) => i.istLaser)),
      teile: (eltern, vorgabe) => welt.teile(eltern, vorgabe),
      weg: (b) => welt.entferne(b) };
  }

  /** Effekt aus dem Katalog setzen. Lädt seinen Code erst jetzt. Spawns laufen nacheinander. */
  welt.spawn = (art, pos, werte, opt = {}) => {
    const auftrag = warteschlange.then(() => spawnJetzt(art, pos, werte, opt));
    warteschlange = auftrag.catch(() => {});
    return auftrag;
  };
  async function spawnJetzt(art, pos, werte, opt = {}) {
    const eintrag = katalog.find((k) => k.art === art);
    if (!eintrag) throw new Error('Unbekannter Effekt: ' + art);
    const v = await welt.version(eintrag, opt.version);
    melde({ laedt: eintrag.name });
    let modul = module.get(art + '@' + v.id);
    if (!modul) { modul = await v.laden(); module.set(art + '@' + v.id, modul); }
    const id = ++zaehler, huelle = { id, ref: null };
    const raum = raumFuer(huelle);
    const platz = einstellungen.echt && eintrag.echt ? eintrag.echt * 0.55 : modul.platz ?? modul.radius * 1.3;
    const ort = pos ? [...pos] : opt.ort ? [...opt.ort] : freierOrt(platz);
    let b;
    d.pushErrorScope('validation');
    const groesse = einstellungen.echt && eintrag.echt && !(werte && 'groesse' in werte) ? { groesse: eintrag.echt } : {};
    try { b = await modul.erzeuge(raum, { id, name: `${eintrag.name} ${id}`, pos: [ort[0], 0, ort[2]], ...(eintrag.vorgabe ?? {}), S: { ...eintrag.vorgabe?.S, ...groesse, ...werte } }); }
    finally { const f = await d.popErrorScope(); if (f) geraet.fehler.push(`${eintrag.name}: ${f.message.split('\n')[0]}`); }
    huelle.ref = b;
    Object.assign(b, { id, art, eintrag, modul, raum, version: v, begleiter: [], empfaengt: '', empfangen: [], msCpu: 0 });
    b.name ??= `${eintrag.name} ${id}`; b.vel ??= [0, 0, 0]; b.physik ??= true; b.stufe ??= 'global';
    b.pos[1] = pos ? Math.max(pos[1], BODEN + b.radius) : BODEN + b.radius + (eintrag.hoehe ?? modul.hoehe ?? 0);
    b.start = [...b.pos];
    instanzen.push(b); welt.gewaehlt = b; if (b.istLaser) welt.laser = b; welt.stand++; welt.schmutz(); melde('liste');
    // Katalogeinträge mit Gegenstück (Laser + Körper): nur beim Setzen aus dem Katalog (ohne Ort und Werte)
    if (!pos && !werte && v.dazu?.length) {
      let erstes = null;
      for (const z of v.dazu) {
        const c = await spawnJetzt(z.art, [b.pos[0] + z.versatz[0], z.versatz[1], b.pos[2] + z.versatz[2]], z.werte ?? {}, { version: v.id });
        b.begleiter.push(c); erstes ??= c;
      }
      welt.gewaehlt = b;
      if (eintrag.blick && erstes) {   // Szene gleich ins Bild rücken; nichts ausgewählt, damit keine Karte davorliegt
        kam.loese(); Object.assign(kam, eintrag.blick, { ziel: [erstes.pos[0] - 0.4, erstes.pos[1] * 0.8, erstes.pos[2] + 1] }); welt.gewaehlt = null;
      }
      melde('liste');
    }
    return b;
  }
  /** Version eines Katalogeintrags: Wunsch, sonst gemerkte Wahl, sonst Standard; fehlt sie (nur lokal), die jüngste vorhandene */
  const da = new Map();
  const vorhanden = (v) => !v.nurLokal ? true : (da.has(v.nurLokal) ? da.get(v.nurLokal)
    : da.set(v.nurLokal, fetch(new URL(v.nurLokal, new URL('../vfx/katalog.js', import.meta.url)), { method: 'HEAD' }).then((r) => r.ok, () => false)).get(v.nurLokal));
  welt.versionWahl = () => { try { return JSON.parse(localStorage.getItem('vfx-versionen') ?? '{}'); } catch { return {}; } };
  welt.version = async (eintrag, wunsch) => {
    const vs = (eintrag.versionen ?? [{ id: '-', name: '', laden: eintrag.laden, dazu: eintrag.dazu }]).filter((x) => !x.seite);   // Urseiten öffnen nur einen Tab, sie setzen nichts auf die Karte
    const ziel = wunsch ?? welt.versionWahl()[eintrag.art] ?? eintrag.standardVersion;
    const v = vs.find((x) => x.id === ziel);
    if (v && await vorhanden(v)) return v;
    for (const x of [...vs].reverse()) if (await vorhanden(x)) return x;
    throw new Error(`${eintrag.name}: keine Version vorhanden`);
  };
  welt.versionVorhanden = vorhanden;
  /** Version wechseln: Wahl merken, Effekt samt Begleitern entfernen und am selben Ort in der gewählten Version neu setzen */
  welt.wechsleVersion = async (b, id) => {
    localStorage.setItem('vfx-versionen', JSON.stringify({ ...welt.versionWahl(), [b.art]: id }));
    const ort = [b.pos[0], 0, b.pos[2]];
    for (const c of [b, ...(b.begleiter ?? [])]) if (instanzen.includes(c)) await welt.entferne(c);
    return welt.spawn(b.art, undefined, undefined, { version: id, ort });
  };
  /** Abgetrenntes Stück eines Körpers als eigene Instanz (gleiche Art, Auswahl bleibt) */
  welt.teile = (eltern, vorgabe) => {
    const auftrag = warteschlange.then(async () => {
      if (!instanzen.includes(eltern)) return null;
      const id = ++zaehler, huelle = { id, ref: null }, raum = raumFuer(huelle);
      const b = await eltern.modul.erzeuge(raum, { ...vorgabe, id, name: `${eltern.eintrag.name} ${id} (Stück)` });
      huelle.ref = b;
      Object.assign(b, { id, art: eltern.art, eintrag: eltern.eintrag, modul: eltern.modul, raum, version: eltern.version, empfaengt: '', empfangen: [], msCpu: 0 });
      b.vel ??= [0, 0, 0]; b.physik = eltern.physik; b.stufe = eltern.stufe; b.start = [...b.pos];
      instanzen.push(b); welt.stand++; welt.schmutz(); melde('liste');
      return b;
    });
    warteschlange = auftrag.catch(() => {});
    return auftrag;
  };
  function freierOrt(platz) {
    const z = [kam.ziel[0], kam.ziel[2]];
    const schritt = Math.max(2.2, platz);   // große Effekte (echter Maßstab) in größeren Ringen
    for (let ring = 0; ring < 10; ring++) for (let n = 0; n < Math.max(1, ring * 6); n++) {
      const w = n / Math.max(1, ring * 6) * Math.PI * 2 + 0.4, x = z[0] + Math.cos(w) * ring * schritt, y = z[1] + Math.sin(w) * ring * schritt;
      if (Math.abs(x) > KARTE - 2 || Math.abs(y) > KARTE - 2) continue;
      if (instanzen.every((i) => Math.hypot(i.pos[0] - x, i.pos[2] - y) > Math.max(i.modul.platz ?? 0, i.radius * 1.3) + platz)) return [x, 0, y];
    }
    return [z[0], 0, z[1]];
  }
  welt.entferne = async (b) => {
    const n = instanzen.indexOf(b); if (n < 0) return;
    instanzen.splice(n, 1); if (welt.gewaehlt === b) welt.gewaehlt = null; welt.stand++;
    welt.reize = welt.reize.filter((z) => z.von !== b.id); welt.gpuMs.delete(b.id); welt.schmutz(); melde('liste');
    try { await b.vorFrei?.(); await d.queue.onSubmittedWorkDone(); b.frei(); } catch (e) { console.warn('frei:', e); }
    await d.queue.onSubmittedWorkDone();
    for (const r of b.raum.gpu.verfolgt) { try { r.destroy(); } catch { /* schon weg */ } }
    b.raum.gpu.verfolgt.clear();
  };
  welt.leeren = async () => { for (const b of [...instanzen]) await welt.entferne(b); teilchen?.leeren(); };
  welt.waehle = (b) => { welt.gewaehlt = b; if (b?.istLaser) welt.laser = b; welt.schmutz(); melde('liste'); };

  // ---------- GPU-Zeit je Effekt (timestamp-query): Marken vor und nach der Arbeit jeder Instanz ----------
  let mess = null;
  if (geraet.zeitstempel) {
    mess = { satz: d.createQuerySet({ type: 'timestamp', count: MAX_MESSEN * 2 }),
      auf: d.createBuffer({ size: MAX_MESSEN * 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
      lesen: d.createBuffer({ size: MAX_MESSEN * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), frei: true, takt: 0 };
  }
  const marke = (index, ende) => {
    const e = d.createCommandEncoder();
    e.beginComputePass({ timestampWrites: { querySet: mess.satz, [ende ? 'endOfPassWriteIndex' : 'beginningOfPassWriteIndex']: index } }).end();
    d.queue.submit([e.finish()]);
  };

  // ---------- Bild ----------
  const tasten = welt.tasten = new Set();
  let letzte = performance.now(), bilderGezaehlt = 0, tFps = performance.now(), groesseAlt = '';
  welt.bild = (jetzt, erzwungen = false) => {
    const dt = Math.min(0.05, Math.max(0, (jetzt - letzte) / 1000)) || 1 / 60; letzte = jetzt;
    kam.bewege(tasten, dt);
    const dpr = Math.min(devicePixelRatio, 1.5) * einstellungen.skala;
    const W = Math.max(16, Math.round(canvas.clientWidth * dpr)), H = Math.max(16, Math.round(canvas.clientHeight * dpr));
    const neuGross = `${W}x${H}` !== groesseAlt;
    // ruht(): ein Effekt, der gerade nichts zu rechnen hat (kalter Körper, ausgeschalteter Laser ohne Rauch), hält die Karte nicht wach
    const bewegt = !einstellungen.pause && (instanzen.some((i) => i.physik && !i.ruht?.()) || !!teilchen?.lebt());
    if (bewegt) bildNr++;
    const kamNeu = kam.geaendert();
    if (!erzwungen && !bewegt && !kamNeu && !neuGross && !welt.schmutzig && !welt.greift) return false;   // Ruhe: keine GPU-Arbeit
    welt.schmutzig = false;
    if (neuGross) { canvas.width = W; canvas.height = H; groesseAlt = `${W}x${H}`; }
    kette.groesse(W, H);

    // Bewegung fallender Körper (Schwerkraft, Boden, Kartenrand)
    if (bewegt) for (const b of instanzen) {
      if (!b.physik || !b.modul.faellt || (welt.greift && b === welt.gewaehlt)) continue;
      b.vel[1] -= einstellungen.schwerkraft * dt;
      const daempf = Math.exp(-dt * 0.4);
      for (let k = 0; k < 3; k++) { b.vel[k] *= daempf; b.pos[k] += b.vel[k] * dt; }
      if (b.pos[1] < BODEN + b.radius) {
        b.pos[1] = BODEN + b.radius; if (b.vel[1] < 0) b.vel[1] *= -0.35; if (Math.abs(b.vel[1]) < 0.5) b.vel[1] = 0;
        const reib = Math.exp(-dt * 2.5); b.vel[0] *= reib; b.vel[2] *= reib;
      }
      for (const k of [0, 2]) if (Math.abs(b.pos[k]) > KARTE) { b.pos[k] = Math.sign(b.pos[k]) * KARTE; b.vel[k] *= -0.5; }
    }

    // Reize sammeln: nur bei eingeschalteter Wechselwirkung und mindestens zwei Effekten
    welt.reize = [];
    if (einstellungen.koppeln && instanzen.length > 1 && !einstellungen.pause) for (const b of instanzen) {
      if (!b.physik || !b.reize) continue;
      for (const z of b.reize()) welt.reize.push({ ...z, von: b.id, art: z.art ?? b.name });
    }
    for (const b of instanzen) b.empfangen = [];
    for (const z of welt.reize) if (z.druck) for (const b of instanzen) {          // Druckwellen schieben fallende Körper
      if (b.id === z.von || !b.modul.faellt || !b.physik || abstand(b.pos, z) > b.radius) continue;
      const w = windBei(b.pos, z); for (let i = 0; i < 3; i++) b.vel[i] += (w[i] * dt * 0.9) / Math.max(b.radius, 0.3);   // Fläche/Masse sinkt mit der Größe
    }

    const k = { auge: kam.pos, pos: kam.pos, rechts: kam.rechts, oben: kam.oben, vor: kam.vor, tanHalbFov: kam.tanHalbFov, aspekt: W / H, fov: kam.fov * Math.PI / 180 };
    const abst = (b) => Math.hypot(...b.pos.map((x, i) => x - k.pos[i]));
    const sortiert = [...instanzen].sort((a, c) => abst(c) - abst(a));
    const messen = mess && mess.frei && sortiert.length > 0 && ++mess.takt % 12 === 0;
    const schichten = [], ids = [];
    const fehlschlag = (b, e) => { console.error(b.name, e); geraet.fehler.push(`${b.name}: ${e.message}`); b.physik = false; welt.entferne(b); };
    // 1. rechnen (und eigene Effektbilder zeichnen)
    sortiert.forEach((b, i) => {
      const mit = messen && i < MAX_MESSEN;
      if (mit) { marke(i * 2, false); ids.push(b.id); }
      b.raum.dt = einstellungen.pause ? 0 : dt;
      const gemerkt = b.physik; if (einstellungen.pause) b.physik = false;
      const t0 = performance.now();
      try {
        const enc = d.createCommandEncoder({ label: b.name });
        const tex = b.zeichne(enc, k, W, H);
        d.queue.submit([enc.finish()]);
        b.nachAbgabe?.();
        if (tex) schichten.push({ tex, anzeige: !!b.anzeigeWerte, mitte: b.pos, radius: b.halb ? Math.max(...b.halb) : b.radius });
        if (einstellungen.pause) b.physik = gemerkt;
      } catch (e) { fehlschlag(b, e); }
      b.msCpu += (performance.now() - t0 - b.msCpu) * 0.1;
      if (mit) marke(i * 2 + 1, true);
    });

    // 2. gemeinsame Ebene: Himmel und Raster, dann alle festen Gegenstände mit Abstand je Bildpunkt
    const strahlen = instanzen.flatMap((b) => b.strahlen?.() ?? []);
    const grund = d.createCommandEncoder({ label: 'Grund und Festkörper' });
    kette.bildbeginn(k, strahlen);
    const werfer = instanzen.filter((b) => b.zeichneSchatten);
    kette.schatten(grund, licht().richtung, kam.ziel, werfer.length > 0, (pass) => { for (const b of werfer) b.zeichneSchatten(pass, kette); });
    kette.himmel(grund, k, licht());
    kette.fest(grund, (pass) => { for (const b of instanzen) b.zeichneFest?.(pass, kette); });
    d.queue.submit([grund.finish()]);
    // 3. Bilder, die an festen Gegenständen enden müssen (Rauch der Laser)
    for (const b of sortiert) {
      if (!b.zeichneNach) continue;
      try {
        const e = d.createCommandEncoder({ label: b.name + ' Rauchbild' });
        schichten.push(...b.zeichneNach(e, kette, W, H));
        d.queue.submit([e.finish()]);
      } catch (f) { fehlschlag(b, f); }
    }

    // 4. Effekte von fern nach nah darüber, dann die Laserstrahlen
    const enc = d.createCommandEncoder({ label: 'zusammensetzen' });
    const fern = (s) => Math.hypot(...s.mitte.map((x, i) => x - k.pos[i]));
    for (const s of schichten.sort((a, c) => fern(c) - fern(a))) kette.einblenden(enc, s);
    if (strahlen.length) kette.strahlen(enc);
    teilchen?.bild(enc, einstellungen.pause ? 0 : dt, einstellungen.schwerkraft, licht());
    kette.ausgeben(enc, geraet.ctx.getCurrentTexture().createView(), einstellungen.leuchten);
    if (messen) { enc.resolveQuerySet(mess.satz, 0, ids.length * 2, mess.auf, 0); enc.copyBufferToBuffer(mess.auf, 0, mess.lesen, 0, ids.length * 16); }
    d.queue.submit([enc.finish()]);
    if (messen) {
      mess.frei = false;
      mess.lesen.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(mess.lesen.getMappedRange().slice(0));
        ids.forEach((id, i) => {
          const ms = Number(t[i * 2 + 1] - t[i * 2]) / 1e6;
          if (ms >= 0 && ms < 2000) { const alt = welt.gpuMs.get(id); welt.gpuMs.set(id, alt === undefined ? ms : alt * 0.6 + ms * 0.4); }
        });
        mess.lesen.unmap(); mess.frei = true;
      });
    }
    bilderGezaehlt++;
    return true;
  };

  let uebergabenAlt = 0;
  setInterval(() => {
    const jt = performance.now();
    welt.fps = bilderGezaehlt * 1000 / (jt - tFps); bilderGezaehlt = 0; tFps = jt;
    welt.uebergabenJeSekunde = geraet.zaehler.uebergaben - uebergabenAlt; uebergabenAlt = geraet.zaehler.uebergaben;
    for (const b of instanzen) b.empfaengt = einstellungen.koppeln ? beschreibe(b.empfangen) : '';
    melde('status');
  }, 1000);

  // Bremse: höchstens ein Bild auf der GPU in Arbeit (sonst stauen sich Aufträge und der Rechner hängt)
  welt.schleife = bildSchleife({ device: d }, (jetzt) => welt.bild(jetzt), { maxFps: einstellungen.maxFps });
  return welt;
}
