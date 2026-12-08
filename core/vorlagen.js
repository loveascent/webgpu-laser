// Fertige Anordnungen, die die Wechselwirkung zeigen. Jede nutzt nur die normalen Spawns; die Effekte kennen sich nicht.
async function neu(welt, ziel, gier, neigung, abstand) {
  await welt.leeren();
  Object.assign(welt.kam, { ziel, gier, neigung, abstand, flug: null });
  welt.einstellungen.koppeln = true; welt.schmutz();
}

export const VORLAGEN = [
  { id: 'brand', name: 'Brand heizt Rauch', info: 'Brennendes Gras heizt den Rauch daneben; die Graskugel ist im Gas ein Hindernis.',
    async bauen(welt) {
      await neu(welt, [0.8, 1.6, 0], 0.1, 0.22, 10);
      (await welt.spawn('gras', [0, 1.5, 0])).anzuenden();
      await welt.spawn('rauch', [2.9, 1, 0]);
    } },
  { id: 'laser', name: 'Laser zündet Gras', info: 'Der Laser beschießt den nächsten Effekt: das Gras entzündet sich, die Flammen wandern.',
    async bauen(welt) {
      await neu(welt, [0, 1.5, 0], 0.05, 0.18, 11);
      await welt.spawn('gras', [2.4, 1.5, 0]);
      await welt.spawn('laser', [-1.8, 1.9, 0], { ziel: 'naechster', an: 1 });
    } },
  { id: 'druck', name: 'Explosion trifft alles', info: 'Druckwelle biegt und stößt das Gras, bläst den Rauch zur Seite; die Hitze zündet.',
    async bauen(welt) {
      await neu(welt, [0, 1.8, 0], 0.2, 0.22, 15);
      await welt.spawn('gras', [-2.35, 1.5, 0.3]);
      await welt.spawn('rauch', [3.2, 1, 0.3]);
      await welt.spawn('explosion', [0, 3.5, 0], { wiederholen: 9 });
    } },
];
