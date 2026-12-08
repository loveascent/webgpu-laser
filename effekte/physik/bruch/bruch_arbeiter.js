// Arbeiter-Thread für den Bruch: Zusammenhang prüfen, knappe Gitter für die Stücke festlegen und ihre Stoßkörper bauen – so
// stockt das Bild nicht, während geschnitten wird.
// Stoßkörper: angenäherte konvexe Zerlegung von oben nach unten (Maß: Hüllvolumen gegen Materialvolumen, wie in V-HACD,
// Mamou & Ghorbel 2009): passt ein Quader oder die konvexe Hülle eng, bleibt es dabei, sonst wird entlang der längsten Achse geteilt.
import { stuecke } from './bruch.js';
import { rapierLaden } from '../starr/rapier.js';

let R = null, welt = null;
const bereit = (async () => {
  try {
    R = await rapierLaden();
    welt = new R.World({ x: 0, y: 0, z: 0 });
  } catch (e) { R = null; console.warn('Rapier nicht geladen (lokal und jsDelivr):', e.message); }
})();

// 154 Blickrichtungen (Fibonacci-Kugel + Achsen und Diagonalen): die Hülle behält je Richtung ihren äußersten Punkt
const RICHTUNGEN = (() => {
  const r = [];
  for (let i = 0; i < 128; i++) { const y = 1 - 2 * (i + 0.5) / 128, s = Math.sqrt(1 - y * y), a = i * 2.399963229728653; r.push([Math.cos(a) * s, y, Math.sin(a) * s]); }
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) r.push([x, y, z]);
  return r;
})();

function huellPunkte(zellen, g) {
  const [nx, ny] = g.n, nxy = nx * ny, zeilen = new Map();
  for (const i of zellen) {
    const x = i % nx, k = (i / nx) | 0;           // Zeile (y, z)
    const z = zeilen.get(k);
    if (!z) zeilen.set(k, [x, x]); else { if (x < z[0]) z[0] = x; if (x > z[1]) z[1] = x; }
  }
  const roh = [], d = 0.42;
  for (const [k, [a, b]] of zeilen) {
    const y = k % ny, z = (k / ny) | 0;
    for (const x of [a - d, b + d]) for (const dy of [-d, d]) for (const dz of [-d, d]) roh.push([x, y + dy, z + dz]);
  }
  const wahl = new Set();
  for (const r of RICHTUNGEN) {
    let beste = 0, w = -Infinity;
    for (let i = 0; i < roh.length; i++) { const v = roh[i][0] * r[0] + roh[i][1] * r[1] + roh[i][2] * r[2]; if (v > w) { w = v; beste = i; } }
    wahl.add(beste);
  }
  const p = new Float32Array(wahl.size * 3);
  let o = 0;
  // „Joggle“ (Qhull, Option QJ): die Punkte liegen im Zellraster exakt in Ebenen, daran scheitert Rapiers Hüllbau – gemessen gab
  // eine solche Hülle einer 47-t-Platte in einem Schritt 1662 m/s mit; 2 mm Versatz (fest aus der Reihenfolge) beheben das.
  let z = 1;
  for (const i of wahl) for (let k = 0; k < 3; k++) { z = (z * 16807) % 2147483647; p[o++] = g.mitte[k] + (roh[i][k] + 0.5 - g.n[k] / 2) * g.h + (z / 2147483647 - 0.5) * 0.004; }
  return p;
}

/** Lücken innerhalb der Zeilen des Teils: [Achse, Teilungsstelle = mittlere Lückenlage] oder null */
function lueckeSuchen(zellen, g, min, gr) {
  const [nx, ny] = g.n, nxy = nx * ny, [bx, by, bz] = gr, da = new Uint8Array(bx * by * bz);
  for (const i of zellen) da[(i % nx - min[0]) + bx * (((i / nx) | 0) % ny - min[1] + by * (((i / nxy) | 0) - min[2]))] = 1;
  const schritt = [1, bx, bx * by];
  let beste = null, meiste = Math.max(10, zellen.length * 0.002);
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, c = (a + 2) % 3, lagen = new Int32Array(gr[a]);
    let summe = 0;
    for (let v = 0; v < gr[b]; v++) for (let w = 0; w < gr[c]; w++) {
      const start = v * schritt[b] + w * schritt[c];
      let letzte = -1;
      for (let u = 0; u < gr[a]; u++) {
        if (!da[start + u * schritt[a]]) continue;
        if (letzte >= 0 && u - letzte > 1) { lagen[(letzte + u + 1) >> 1]++; summe++; }
        letzte = u;
      }
    }
    if (summe > meiste) {
      let n = 0, u = 0;
      while (u < gr[a] && (n += lagen[u]) < summe / 2) u++;
      meiste = summe; beste = [a, min[a] + u];
    }
  }
  return beste;
}

// Ein Teil = Zellmenge mit ihrer Form (Quader oder konvexe Hülle). `huelle` ist das Hüllvolumen (null beim Quader).
function formVon(zellen, g, tiefe) {
  const [nx, ny] = g.n, nxy = nx * ny, h = g.h;
  const min = [1e9, 1e9, 1e9], max = [-1, -1, -1];
  for (const i of zellen) {
    const c = [i % nx, ((i / nx) | 0) % ny, (i / nxy) | 0];
    for (let k = 0; k < 3; k++) { if (c[k] < min[k]) min[k] = c[k]; if (c[k] > max[k]) max[k] = c[k]; }
  }
  const gr = [0, 1, 2].map((k) => max[k] - min[k] + 1), t = { zellen, tiefe, min, gr };
  const quader = () => { t.form = { art: 0, m: [0, 1, 2].map((k) => g.mitte[k] + (min[k] + gr[k] / 2 - g.n[k] / 2) * h), halb: gr.map((v) => (v / 2 - 0.08) * h) }; return t; };
  if (gr[0] * gr[1] * gr[2] <= zellen.length * 1.06 || zellen.length < 24) return quader();
  const punkte = huellPunkte(zellen, g);
  const desc = R.ColliderDesc.convexHull(punkte);
  if (!desc) return quader();
  const c = welt.createCollider(desc);
  t.huelle = c.volume(); t.form = { art: 1, punkte };
  welt.removeCollider(c, false);
  return t;
}

/** Zwei Hälften: an der Lücke, sonst mittig entlang der längsten Achse; null, wenn nicht teilbar */
function halbiere(t, g, luecke = lueckeSuchen(t.zellen, g, t.min, t.gr)) {
  const [nx, ny] = g.n, nxy = nx * ny, lang = t.gr.indexOf(Math.max(...t.gr));
  const [a, grenze] = luecke ?? [lang, t.min[lang] + (t.gr[lang] >> 1)];
  const links = [], rechts = [];
  for (const i of t.zellen) ((a === 0 ? i % nx : a === 1 ? ((i / nx) | 0) % ny : (i / nxy) | 0) < grenze ? links : rechts).push(i);
  return links.length && rechts.length ? [formVon(links, g, t.tiefe + 1), formVon(rechts, g, t.tiefe + 1)] : null;
}

function zerlege(t, g, aus) {
  // Das Volumenmaß allein übersieht schmale Fugen (eine Hülle überbrückt sie und das Stück darin würde weggeschleudert):
  // Lücken in den Gitterzeilen zeigen sie an, und genau dort wird geteilt.
  if (t.form.art === 0) return aus.push(t);
  const luecke = t.tiefe < 7 && t.zellen.length >= 120 ? lueckeSuchen(t.zellen, g, t.min, t.gr) : null;
  if (!luecke && (t.huelle <= t.zellen.length * g.h ** 3 * 1.1 || t.tiefe >= 5 || t.zellen.length < 160)) return aus.push(t);
  const paar = halbiere(t, g, luecke);
  if (!paar) return aus.push(t);
  for (const x of paar) zerlege(x, g, aus);
}

const collider = (form) => {
  const d = form.art === 0 ? R.ColliderDesc.cuboid(...form.halb).setTranslation(...form.m) : R.ColliderDesc.convexHull(form.punkte);
  return d && welt.createCollider(d);
};

/**
 * Sicherung gegen Wegschleudern: Hüllen verschiedener Stücke (und der Nachbarkörper `fremd`) dürfen sich nicht durchdringen.
 * Gemessen mit Rapiers Abstandsabfrage (Collider.contactCollider). Geteilt wird die Hülle mit dem meisten Hohlraum (sie ist die,
 * die um eine Ecke greift); was danach noch überlappt, wird zur eigenen Mitte hin geschrumpft, zuletzt weggelassen.
 */
function entflechte(gruppen, fremd, g) {
  const tief = -Math.max(0.3 * g.h, 0.012), zelle = g.h ** 3;
  const fest = fremd.map((punkte) => collider({ art: 1, punkte })).filter(Boolean);
  const hohl = (t) => (t.form.art === 1 ? (t.huelle ?? 0) - t.zellen.length * zelle : 0);
  /** Menge der eigenen Teile, die für eine Überlappung verantwortlich gemacht werden */
  const suche = (teilbar) => {
    const alle = [];
    gruppen.forEach((teile, stueck) => teile.forEach((t) => { const c = collider(t.form); if (c) alle.push({ t, c, stueck }); }));
    const schuld = new Set();
    const pruefe = (a, b) => {
      const k = a.c.contactCollider(b.c, 0);
      if (!k || k.distance > tief) return;
      const w = [a.t, b.t].filter((t) => t && teilbar(t)).sort((x, y) => hohl(y) - hohl(x));
      if (w.length) schuld.add(w[0]);
    };
    for (let i = 0; i < alle.length; i++) {
      for (let j = i + 1; j < alle.length; j++) if (alle[i].stueck !== alle[j].stueck) pruefe(alle[i], alle[j]);
      for (const c of fest) pruefe(alle[i], { c, t: null });
    }
    for (const x of alle) welt.removeCollider(x.c, false);
    return schuld;
  };
  for (let runde = 0; runde < 12; runde++) {
    const schuld = suche((t) => t.zellen.length >= 60 && t.tiefe < 14);
    if (!schuld.size) break;
    gruppen.forEach((teile, i) => { gruppen[i] = teile.flatMap((t) => (schuld.has(t) && halbiere(t, g)) || [t]); });
  }
  for (let runde = 0; runde < 5; runde++) {
    const schuld = suche(() => true);
    if (!schuld.size) break;
    for (const t of schuld) {
      const f = t.form, k = runde < 3 ? 0.72 : 0;
      if (!k) { gruppen.forEach((teile, i) => { gruppen[i] = teile.filter((x) => x !== t); }); continue; }
      if (f.art === 0) { f.halb = f.halb.map((x) => x * k); continue; }
      const m = [0, 0, 0], n = f.punkte.length / 3;
      for (let i = 0; i < f.punkte.length; i++) m[i % 3] += f.punkte[i] / n;
      for (let i = 0; i < f.punkte.length; i++) f.punkte[i] = m[i % 3] + (f.punkte[i] - m[i % 3]) * k;
    }
  }
  for (const c of fest) welt.removeCollider(c, false);
}
const RAND = 3;
function ausschnitt(s, g) {
  const ecke = [0, 0, 0], n = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    let lo = Math.max(0, s.min[k] - RAND), len = Math.min(g.n[k] - 1, s.max[k] + RAND) - lo + 1;
    len = Math.min(g.n[k], Math.ceil(len / 4) * 4);
    lo = Math.min(lo, g.n[k] - len);
    ecke[k] = lo; n[k] = len;
  }
  const [nx, ny] = g.n, nxy = nx * ny, bits = new Uint32Array(Math.ceil(n[0] * n[1] * n[2] / 32));
  for (const i of s.zellen) {
    const x = (i % nx) - ecke[0], y = (((i / nx) | 0) % ny) - ecke[1], z = ((i / nxy) | 0) - ecke[2];
    const j = x + n[0] * (y + n[1] * z);
    bits[j >>> 5] |= 1 << (j & 31);
  }
  return { ecke, n, bits };
}

// Hauchdünne Splitter kann das Gitter nicht darstellen (Sägezahnrand): mittlere Wandstärke 2·V/A in Zellen, A = freie Zellflächen.
// Unter 1,6 liegt kein gedrungener Brocken ab 150 Zellen (Würfel: Kante/3 ≥ 1,7); die Schwelle ist eine eigene Wahl.
function splitter(s, bits, [nx, ny, nz]) {
  if (s.anzahl >= 6000) return false;
  const nxy = nx * ny, leer = (j) => !(bits[j >>> 5] & (1 << (j & 31)));
  let frei = 0;
  for (const i of s.zellen) {
    const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / nxy) | 0;
    frei += (x === 0 || leer(i - 1)) + (x === nx - 1 || leer(i + 1)) + (y === 0 || leer(i - nx)) + (y === ny - 1 || leer(i + nx))
      + (z === 0 || leer(i - nxy)) + (z === nz - 1 || leer(i + nxy));
  }
  return 2 * s.anzahl < 1.6 * frei;
}

onmessage = async (e) => {
  const { id, bits, n, mitte, h, klein, formAb, fremd = [] } = e.data;
  await bereit;
  const g = { n, mitte, h };
  const alle = stuecke(bits, n);
  const groesstes = alle.reduce((a, s) => (!a || s.anzahl > a.anzahl ? s : a), null);   // das größte Stück bleibt immer
  const gross = alle.filter((s) => s.anzahl >= klein && (s === groesstes || !splitter(s, bits, n))), summe = alle.reduce((a, s) => a + s.anzahl, 0);
  const zentrum = (s) => [0, 1, 2].map((k) => mitte[k] + ((s.min[k] + s.max[k] + 1) / 2 - n[k] / 2) * h);
  const form = gross.length > 1 || summe <= formAb;
  const gruppen = gross.map((s) => { const teile = []; if (form && R) zerlege(formVon(s.zellen, g, 0), g, teile); return teile; });
  if (form && R) entflechte(gruppen, fremd, g);
  const stueckListe = gross.map((s, i) => ({ anzahl: s.anzahl, zentrum: zentrum(s), halb: [0, 1, 2].map((k) => (s.max[k] - s.min[k] + 1) / 2 * h),
    teile: form ? gruppen[i].map((t) => t.form) : null, ...(gross.length > 1 ? ausschnitt(s, g) : {}) }));
  // Bleibt ein Stück übrig und daneben Krümel, braucht es seine Maske, sonst blieben die Krümel in der Luft hängen
  if (gross.length === 1 && alle.length > 1) {
    const maske = new Uint32Array(bits.length);
    for (const i of gross[0].zellen) maske[i >>> 5] |= 1 << (i & 31);
    stueckListe[0].maske = maske;
  }
  const kruemel = alle.filter((s) => !gross.includes(s)).slice(0, 8).map((s) => ({ anzahl: s.anzahl, zentrum: zentrum(s) }));
  postMessage({ id, stuecke: stueckListe, kruemel, summe });
};