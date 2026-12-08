// Rapier (Dimforge, Apache-2.0) laden: lokal lib/extern/rapier (gitignored), sonst dieselbe Fassung 0.12.0 von jsDelivr.
// Fehler 08.12.2026: online fehlte lib/extern → Körper zerfielen auf GitHub Pages nicht.
export const RAPIER_CDN = 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.12.0/rapier.es.js';
const LOKAL = new URL('../../extern/rapier/rapier.es.js', import.meta.url).href;
let laden = null;
export function rapierLaden() {
  return (laden ??= (async () => {
    const wege = ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname) ? [LOKAL, RAPIER_CDN] : [RAPIER_CDN];
    let fehler = null;
    for (const url of wege) { try { const R = (await import(url)).default; await R.init(); return R; } catch (e) { fehler = e; } }
    throw fehler;
  })());
}
