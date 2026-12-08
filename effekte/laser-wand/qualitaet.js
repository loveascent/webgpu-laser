// Qualität: Gitter des Gas-Lösers, Wandauflösung, Bildauflösung, Schrittweite der Rauch-Strahlverfolgung, Bildrate
// v3 08.12.: gasRaum/rauchraum = größerer Rauchraum (Kante 3,2 m statt 2 m) bei etwa gleicher Zellgröße wie die Urfassung
// (handy 4,2 → 5 cm, laptop 3,1 → 3,3 cm, pc 2,1 → 2,0 cm, highend 1,6 → 1,7 cm).
export const QUALI = {
  handy:   { name: 'Handy',    gas: [48, 48, 32],   gasRaum: [64, 64, 40],    rauchraum: 3.2, wand: 256, koerper: 64,  skala: 0.75, volSkala: 0.4,  schritt: 1.5, fps: 30,  zyklen: 1 },
  laptop:  { name: 'Laptop',   gas: [64, 64, 48],   gasRaum: [96, 96, 64],    rauchraum: 3.2, wand: 384, koerper: 80,  skala: 1.0,  volSkala: 0.5,  schritt: 1.0, fps: 30,  zyklen: 2 },
  pc:      { name: 'PC',       gas: [96, 96, 64],   gasRaum: [160, 160, 96],  rauchraum: 3.2, wand: 512, koerper: 112, skala: 1.0,  volSkala: 0.6,  schritt: 0.8, fps: 60,  zyklen: 2 },
  highend: { name: 'High-End', gas: [128, 128, 96], gasRaum: [192, 192, 128], rauchraum: 3.2, wand: 768, koerper: 144, skala: 1.0,  volSkala: 0.8,  schritt: 0.6, fps: 144, zyklen: 2 },
};
