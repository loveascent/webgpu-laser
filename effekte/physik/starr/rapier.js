// Rapier laden (Starrkörper-Löser von Dimforge, Apache-2.0): Der fremde Code liegt NICHT in diesem Repo.
// Reihenfolge: lokale Kopie unter effekte/extern/rapier/ (gitignored, nur auf dem eigenen Rechner), sonst dieselbe Fassung
// 0.12.0 von jsDelivr (npm-Paket @dimforge/rapier3d-compat, Datei rapier.es.js; am 08.12.2026 byteweise mit der lokalen Kopie
// verglichen: gleich). Fehler 08.12.2026: Vorher gab es nur die lokale Kopie – auf GitHub Pages fehlte sie, deshalb zerfielen die
// Körper dort nicht (die Seite lief „ohne Starrkörper“ weiter).
export const RAPIER_CDN = 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.12.0/rapier.es.js';
const LOKAL = new URL('../../extern/rapier/rapier.es.js', import.meta.url).href;

let laden = null;
export function rapierLaden() {
  return (laden ??= (async () => {
    const lokal = ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);
    const wege = lokal ? [LOKAL, RAPIER_CDN] : [RAPIER_CDN];
    let fehler = null;
    for (const url of wege) {
      try {
        const R = (await import(/* @vite-ignore */ url)).default;
        await R.init();
        return R;
      } catch (e) { fehler = e; }
    }
    throw fehler;
  })());
}
