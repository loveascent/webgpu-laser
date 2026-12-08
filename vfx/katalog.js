// Katalog aller Effekte. `laden` ist ein dynamischer Import: der Code (und seine Shader) kommt erst beim ersten Spawn.
const pyro = (szene) => () => import('./pyro/modul.js').then((m) => m.pyroModul(szene));
const fest = (pfad, name = 'default') => () => import(pfad).then((m) => m[name]);

const ALLE = [
  { art: 'feuer', name: 'Feuer', gruppe: 'Feuer und Rauch', info: '3D-Gas mit Planck-Glühen', laden: fest('./feuer/modul.js', 'FEUERBALL') },
  { art: 'rauch', name: 'Rauch', gruppe: 'Feuer und Rauch', info: '3D-Gas mit Mehrfachstreuung', laden: fest('./feuer/modul.js', 'RAUCHBALL') },
  { art: 'flammenwerfer', name: 'Flammenwerfer', gruppe: 'Feuer und Rauch', info: 'PyroLiquid-Gitter', laden: pyro('flammenwerfer') },
  { art: 'napalm', name: 'Napalm', gruppe: 'Feuer und Rauch', info: 'PyroLiquid-Gitter', laden: pyro('napalm') },
  { art: 'explosion', name: 'Explosion', gruppe: 'Explosion und Wetter', info: 'Zündung mit Druckwelle', laden: pyro('explosion') },
  { art: 'rakete', name: 'Raketenstart', gruppe: 'Explosion und Wetter', info: 'PyroLiquid-Gitter', laden: pyro('rakete') },
  { art: 'atompilz', name: 'Atompilz', gruppe: 'Explosion und Wetter', info: 'Pilzwolke an der Tropopause', laden: pyro('atompilz') },
  { art: 'vulkan', name: 'Vulkan', gruppe: 'Explosion und Wetter', info: 'Eruptionssäule', laden: pyro('vulkan') },
  { art: 'nebel', name: 'Bodennebel', gruppe: 'Explosion und Wetter', info: 'mit laufender Figur', laden: pyro('nebel') },
  { art: 'wolkenplanet', name: 'Wolkenplanet', gruppe: 'Explosion und Wetter', info: 'Atmosphäre mit Wolken', laden: pyro('planet') },
  { art: 'angriff', verborgen: true, name: 'Laser + 4-m-Würfel', gruppe: 'Energie', info: 'schneiden, zeichnen, angreifen: Brocken kippen und fallen', laden: fest('./laser/modul.js'), hoehe: 3.2, dazu: [{ art: 'wuerfel', versatz: [3.5, 0, -6], werte: { groesse: 2 } }], blick: { abstand: 13, gier: 0.55, neigung: 0.24 } },
  { art: 'laser', name: 'Laser', gruppe: 'Energie', info: 'eine Laser-Bühne: Wand oder Mond, alle Fassungen unter Version', laden: fest('./laser/modul.js'), dazu: [{ art: 'mond', versatz: [2.8, 1.6, 0] }] },
  { art: 'mond', name: 'Mond', gruppe: 'Schneidbare Körper', info: 'Gestein, schwebt', laden: fest('./koerper/modul.js', 'MOND') },
  { art: 'wand', name: 'Betonwand', gruppe: 'Schneidbare Körper', info: 'abgetrennte Teile fallen', laden: fest('./koerper/modul.js', 'WAND') },
  { art: 'wuerfel', name: 'Würfel', gruppe: 'Schneidbare Körper', info: 'abgetrennte Teile fallen', laden: fest('./koerper/modul.js', 'WUERFEL') },
  { art: 'ereignis', name: 'Vulkan, Bombe, Einschlag', gruppe: 'Planet', info: 'Ereignisse auf der Planetenkugel', laden: fest('./ereignis/modul.js') },
  { art: 'gasriese', name: 'Gasriese + Argh', gruppe: 'Planet', info: 'Strömung auf der Kugel, Argh-Volumen schaltbar', laden: fest('./gasriese/modul.js') },
  { art: 'laserwand', verborgen: true, name: 'Laser trifft Wand', gruppe: 'Energie', info: 'Todesstern und Betonwand; L = zielen', laden: fest('./laser/modul.js'), dazu: [{ art: 'wand', versatz: [2.8, 0, 0] }] },
  { art: 'gitterfrei', name: 'PyroLiquid gitterfrei', gruppe: 'Feuer und Rauch', info: 'Wirbelteilchen ohne Gitter', laden: fest('./gitterfrei/modul.js') },
  { art: 'milch', name: 'Milch in Tee', gruppe: 'Natur und Flüssigkeit', info: 'PyroLiquid als Flüssigkeit', laden: pyro('tee') },
  // Meer v1–v8 (07.12., Ninja-Verfahren) aus der Plattenkopie übernommen; v1 heißt jetzt wasser1/meer_v1.js, weil „wasser“ online der WaterBall ist
  { art: 'wasser1', name: 'Meer (Ninja-Verfahren)', gruppe: 'Natur und Flüssigkeit', info: '2D-Sim am Ball, passive Wellen, 1000 Bälle', laden: fest('./wasser/meer_v1.js') },
  { art: 'wasser2', name: 'Meer v2 (Seegang + Ninja)', gruppe: 'Natur und Flüssigkeit', info: 'FFT-Seegang bis zum Horizont, Ninja-Spur am Ball', laden: fest('./wasser/modul_v2.js') },
  { art: 'wasser3', name: 'Meer v3 (Küste mit Brechern)', gruppe: 'Natur und Flüssigkeit', info: 'Strand, Brandung nach Fournier & Reeves, Seegang, Ninja-Spur', laden: fest('./wasser/modul_v3.js') },
  { art: 'wasser4', name: 'Meer v4 (Brandung treibt Ninja-Sim)', gruppe: 'Natur und Flüssigkeit', info: 'Wie v3, aber die Sim wird von Wellen und Ufer angetrieben, Schaum fließt im Löser; Ufer fest', laden: fest('./wasser/modul_v4.js') },
  { art: 'wasser5', name: 'Meer v5 (Ninja-Kachel echt)', gruppe: 'Natur und Flüssigkeit', info: 'v1-Löser unverändert; Wellenhöhe und Detailnormalen aus Ninjas echter Wellenkachel 23890 statt Rauschen', laden: fest('./wasser/modul_v5.js') },
  { art: 'wasser6', name: 'Meer v6 (Ninja-Brücke: Schaum, Farbe, Horizont)', gruppe: 'Natur und Flüssigkeit', info: 'v1-Löser; Wellen aus Ninjas Kachel, Schaumfäden aus Ninjas Flow-Map, Farbe aus Absorption, Meer bis zum Horizont', laden: fest('./wasser/modul_v6.js') },
  { art: 'wasser7', name: 'Meer v7 (Ninja-Schaummenge echt)', gruppe: 'Natur und Flüssigkeit', info: 'v1-Löser; Wellen aus Ninjas Kachel, Schaummenge nach Ninjas Formel (Dichte + Kachelhöhe, Flow-Map-Fäden), Farbe aus Absorption, Meer bis zum Horizont', laden: fest('./wasser/modul_v7.js') },
  { art: 'wasser8', name: 'Meer v8 (Ninja-Gitter B: die See als Flüssigkeit)', gruppe: 'Natur und Flüssigkeit', info: 'Zwei Gitter wie Water Windy: A 256² Spur am Ball + B 2048² fest über 80 m mit Wind, Wirbelkachel und Zusatzdichte; Höhe, Strömung, Schaum aus der Sim', laden: fest('./wasser/modul_v8.js') },
  { art: 'gras', name: 'Gras', gruppe: 'Natur und Flüssigkeit', info: 'Wind, Brand, Löschen', laden: fest('./gras/modul.js') },
  { art: 'euler', name: 'Wasserkugel (Euler-Gas)', gruppe: 'Natur und Flüssigkeit', info: 'Gitterströmung mit Glas', laden: fest('./euler/modul.js') },
  { art: 'formelbuehne', name: 'Formel-Bühne', gruppe: 'Energie', info: 'Formeln als Bausteine, 5 Szenen', laden: fest('./formelbuehne/modul.js') },
  { art: 'wasser', name: 'Wasser (WaterBall)', gruppe: 'Natur und Flüssigkeit', info: 'MLS-MPM-Wasserball (eigener Code)', laden: fest('./wasser/modul.js') },
  { art: 'ozean', name: 'Ozean', gruppe: 'Natur und Flüssigkeit', info: 'MLS-MPM-Wasserbecken (eigener Code)', laden: fest('./ozean/modul.js') },
  { art: 'partikel', name: 'Particles4All', gruppe: 'Natur und Flüssigkeit', info: 'Teilchenphysik (MIT, matsuoka-601)', laden: fest('./partikel/modul.js'), nurLokal: './partikel/modul.js' },
  { art: 'wasserkugel', name: 'Wasserkugel (Teilchen)', gruppe: 'Natur und Flüssigkeit', info: 'Flüssigkeit auf dem Planeten', laden: fest('./wasserkugel/modul.js') },
  { art: 'flow', name: 'Flow', gruppe: 'Natur und Flüssigkeit', info: 'MLS-MPM-Fluss aus Metallquadern (eigener Code)', laden: fest('./flow/modul.js') },
  { art: 'feuerstrahl', name: 'Feuerstrahl', gruppe: 'Feuer und Rauch', info: 'Düse und Körper per Maus: Gasstrahl mit Verbrennung', laden: fest('./feuerstrahl/modul.js') },
  { art: 'tasse', name: 'Tasse (Kaffee und Sahne)', gruppe: 'Natur und Flüssigkeit', info: 'befüllbare Tasse, 3D-Strömung', laden: fest('./tasse/modul.js') },
  { art: 'nebelstroemung', name: 'Nebelströmung', gruppe: 'Natur und Flüssigkeit', info: 'Strömungs-Nebel, folgt dem Zeiger, transparent', laden: fest('./nebelstroemung/modul.js') },
  { art: 'felsplanet', name: 'Felsplanet', gruppe: 'Planet', info: 'Gestein, Eis, Lava, Mond aus dem Seed', laden: fest('./felsplanet/modul.js') },
  { art: 'ninja-spuren', name: 'Spuren (Sand, Schnee, Matsche)', gruppe: 'Ninja-Kern 2D', info: '2D-Maler: Tritte mit Wulst, Spur erholt sich', laden: fest('./ninja2d/modul.js', 'SPUREN') },
  { art: 'ninja-wasser', name: 'Bach im Gelände', gruppe: 'Ninja-Kern 2D', info: '2D-Strömung im Gelände, Felsen, Beine, Fließrauschen', laden: fest('./ninja2d/modul.js', 'WASSER') },
  { art: 'ninja-feuer', name: 'Feuer (Kamerafläche)', gruppe: 'Ninja-Kern 2D', info: '2D-Gas als Kamerafläche, Planck-Farbe', laden: fest('./ninja2d/modul.js', 'FEUER') },
];

// ECHTER MASSSTAB („Welt & Grafik → Maßstab: echt“, Standard): Größe in Metern, wie sie die Quelle selbst rechnet.
// PyroLiquid: Rechengebiet = szenen.js „breite“ (Meter der Physik). Feuerstrahl: Quelleneinheit = 1 m (modul.js), Kasten 24 m → Maßstab 10.
// „kompakt“ = die alten Kartengrößen (alles auf wenige Meter verkleinert). Effekte ohne Meterangabe in der Quelle behalten ihre Größe.
const ECHT = { milch: 0.08, nebel: 12, flammenwerfer: 8, napalm: 16, explosion: 30, rakete: 60, vulkan: 24000, atompilz: 12000, feuerstrahl: 10 };
for (const k of ALLE) if (ECHT[k.art]) k.echt = ECHT[k.art];
// Modelle: auch im echten Maßstab nicht in Originalgröße (Planeten, Todesstern, Mond). Kompakt zusätzlich Pilzwolke, Vulkan, Rakete.
const MODELLE = new Set(['wolkenplanet', 'ereignis', 'gasriese', 'felsplanet', 'mond', 'laser']), KOMPAKT_MODELLE = new Set(['atompilz', 'vulkan', 'rakete']);
for (const k of ALLE) { if (MODELLE.has(k.art)) k.modell = true; if (KOMPAKT_MODELLE.has(k.art)) k.modellKompakt = true; }

// VERSIONEN: jeder Stand eines Effekts, der schon einmal auf der Karte war, bleibt wählbar (Auswahl im Kopf der Feintuning-Karte).
// Die alten Stände liegen unverändert unter alt/<Datum>/ (01.12.: letzter Commit vom 01.12., 05.12.: Sicherung vor dem Physik-Umbau).
// Nichts wird mehr stillschweigend ersetzt: ein neuer Stand kommt als weitere Version dazu, der alte bleibt.
// nurLokal: fremder Code (MIT), liegt nur auf der Platte; online fehlt die Version und die Karte nimmt die nächste.
const A1 = '../alt/2026-12-01/vfx/', A5 = '../alt/2026-12-05/vfx/';
const V = (id, name, laden, extra = {}) => ({ id, name, laden, ...extra });
// URFASSUNGEN (08.12.): die eigenständigen Laborseiten, Datei für Datei unverändert kopiert nach alt/original/ (seite = öffnet sie in einem neuen Tab)
//   Laser trifft Wand: Fluid-Gas-Planet/effekte/laser-wand (05./06.10.2026, Rauch, Schwenkbahn, ohne Funken)
//   Feuerstrahl: PyroLiquid/public/strahl.html (25.11.2026, WGSL-Port von force-field-vfx-threejs, MIT → nur lokal)
const URSEITE = {
  laser: [V('08.12.', '08.12. Laser-Bühne v2 – Haken + Version je Funktion (neuer Tab)', null, { seite: '../versionen/v2/effekte/laser-wand/' }),
    V('06.10.', '06.10. Urfassung Laser-Bühne (Wand + Todesstern/Mond) – unverändert (neuer Tab)', null, { seite: '../versionen/v1/effekte/laser-wand/' })],
  rakete: [V('21.11.', '21.11. Gas-Kern Raketenstart – eigene Seite (aus Epic-HLSL, nur lokal)', null, { seite: '../alt/original/gas-kern/web/index.html?preset=rakete', nurLokal: '../alt/original/gas-kern/web/index.html' })],
  explosion: [V('21.11.', '21.11. Gas-Kern Explosion – eigene Seite (aus Epic-HLSL, nur lokal)', null, { seite: '../alt/original/gas-kern/web/index.html?preset=explosion', nurLokal: '../alt/original/gas-kern/web/index.html' })],
  laserwand: V('06.10.', '06.10. Urfassung – eigene Seite, unverändert (neuer Tab)', null, { seite: '../versionen/v1/effekte/laser-wand/' }),
  feuerstrahl: V('25.11.', '25.11. Urfassung – eigene Seite, unverändert (neuer Tab, MIT, nur lokal)', null, { seite: '../alt/original/strahl/strahl.html', nurLokal: '../alt/original/strahl/strahl.html' }) };
const ALT = {
  laser: [V('01.12.', '01.12. Mond – Urfassung als Kartenmodul', fest(A1 + 'laser/modul.js'), { dazu: [] }),
    V('05.12.', '05.12. Mond – Schnitt mit Auseinanderdriften', fest(A5 + 'laser/modul.js'), { dazu: [{ art: 'mond', versatz: [2.8, 1.6, 0] }] })],
  laserwand: [V('01.12.', '01.12. Original (Wand im Laser)', fest(A1 + 'laserwand/modul.js'), { dazu: [] }),
    V('05.12.', '05.12. Schnitt mit Auseinanderdriften', fest(A5 + 'laser/modul.js'), { dazu: [{ art: 'wand', versatz: [2.8, 0, 0] }] })],
  mond: [V('05.12.', '05.12. treibt auseinander', fest(A5 + 'koerper/modul.js', 'MOND'))],
  wand: [V('05.12.', '05.12. Teile fallen ohne Physik-Bibliothek', fest(A5 + 'koerper/modul.js', 'WAND'))],
  wuerfel: [V('05.12.', '05.12. Teile fallen ohne Physik-Bibliothek', fest(A5 + 'koerper/modul.js', 'WUERFEL'))],
  feuerstrahl: [V('01.12.', '01.12. Original mit eigenem Menü (MIT, nur lokal)', fest(A1 + 'feuerstrahl/modul.js'), { nurLokal: A1 + 'feuerstrahl/modul.js' })],
  wasser: [V('01.12.', '01.12. WaterBall-Original (MIT, nur lokal)', fest(A1 + 'wasser/modul.js'), { nurLokal: A1 + 'wasser/modul.js' })],
  ozean: [V('01.12.', '01.12. Ocean-Original (MIT, nur lokal)', fest(A1 + 'ozean/modul.js'), { nurLokal: A1 + 'ozean/modul.js' })],
  flow: [V('01.12.', '01.12. Flow-Original (MIT, nur lokal)', fest(A1 + 'flow/modul.js'), { nurLokal: A1 + 'flow/modul.js' })],
  partikel: [V('01.12.', '01.12. Original', fest(A1 + 'partikel/modul.js'), { nurLokal: A1 + 'partikel/modul.js' })],
  gasriese: [V('01.12.', '01.12. Original', fest(A1 + 'gasriese/modul.js'))],
  milch: [V('25.11.', '25.11. mit Glas (Liquid)', () => import('./pyro-glas/modul.js').then((m) => m.pyroModul('tee')))],
};
// Laser trifft Wand: Standard 01.12. = Urfassung vom 06.10. als Kartenmodul (Rauch wie damals, ohne Funken des 06.12.); Wunsch des Auftraggebers 08.12.
// EIN LASER (08.12., Wunsch des Auftraggebers: „1x Laser und 10 Versionen und paar Objekte“): Wand- und Würfel-Fassungen hängen als Versionen
// am Eintrag „Laser“; ihre eigenen Karten sind verborgen (?vfx=laserwand / angriff gehen weiter).
const DAZU_VERSIONEN = { laser: [
  V('01.12. Wand', '01.12. Wand – Urfassung als Kartenmodul', fest(A1 + 'laserwand/modul.js'), { dazu: [] }),
  V('05.12. Wand', '05.12. Wand – Schnitt mit Auseinanderdriften', fest(A5 + 'laser/modul.js'), { dazu: [{ art: 'wand', versatz: [2.8, 0, 0] }] }),
  V('06.12. Wand', '06.12. Wand (Funken, Sofortschnitt)', fest('./laser/modul.js'), { dazu: [{ art: 'wand', versatz: [2.8, 0, 0] }] }),
  V('06.12. Würfel', '06.12. 4-m-Würfel (Angriff)', fest('./laser/modul.js'), { dazu: [{ art: 'wuerfel', versatz: [3.5, 0, -6], werte: { groesse: 2 } }] })] };
// Standard: der Stand vor dem ungefragten Umschreiben (Laser: 05.12., Wasser/Feuerstrahl: Original, Milch: mit Glas); sonst der jüngste
const STANDARD_VERSION = { milch: '25.11.', laser: '05.12.', laserwand: '01.12.', mond: '05.12.', wand: '05.12.', feuerstrahl: '01.12.', wasser: '01.12.', ozean: '01.12.', flow: '01.12.' };
for (const k of ALLE) {
  k.versionen = [...[URSEITE[k.art] ?? []].flat(), ...(ALT[k.art] ?? []), ...(DAZU_VERSIONEN[k.art] ?? []), V('06.12.', k.art === 'laser' ? '06.12. Mond (Funken, Sofortschnitt)' : '06.12. aktuell', k.laden, { dazu: k.dazu, ...(k.nurLokal ? { nurLokal: k.nurLokal } : {}) })];
  k.standardVersion = STANDARD_VERSION[k.art] ?? '06.12.';
}

// Laser-Repo 08.12.2026: nur Laser und schneidbare Körper aus der VFX-Karte
const NUR = new Set(['angriff', 'laser', 'laserwand', 'mond', 'wand', 'wuerfel']);
export const KATALOG = ALLE.filter((e) => NUR.has(e.art));
// Laser-Repo: die Kachel mit dem Wandbild setzt Laser + Betonwand; der Mond-Laser ist eine eigene Kachel
for (const e of KATALOG) {
  if (e.art === 'laserwand') { e.verborgen = false; e.name = 'Laser → Betonwand'; e.info = 'Laser schneidet die Betonwand; L = zielen'; }
  if (e.art === 'laser') { e.name = 'Laser → Mond'; }
}
