// Qualität: Gitter des Gas-Lösers, Wandauflösung, Bildauflösung, Schrittweite der Rauch-Strahlverfolgung, Bildrate
export const QUALI = {
  handy:   { name: 'Handy',    gas: [48, 48, 32],   wand: 256, koerper: 64,  skala: 0.75, volSkala: 0.4,  schritt: 1.5, fps: 30,  zyklen: 1 },
  laptop:  { name: 'Laptop',   gas: [64, 64, 48],   wand: 384, koerper: 80,  skala: 1.0,  volSkala: 0.5,  schritt: 1.0, fps: 30,  zyklen: 2 },
  pc:      { name: 'PC',       gas: [96, 96, 64],   wand: 512, koerper: 112, skala: 1.0,  volSkala: 0.6,  schritt: 0.8, fps: 60,  zyklen: 2 },
  highend: { name: 'High-End', gas: [128, 128, 96], wand: 768, koerper: 144, skala: 1.0,  volSkala: 0.8,  schritt: 0.6, fps: 144, zyklen: 2 },
};
