// Zugang zum Bruch-Arbeiter (ein Thread für alle Körper)
let arbeiter = null, zaehler = 0;
const offen = new Map();

export function pruefeBruch(auftrag) {
  if (!arbeiter) {
    arbeiter = new Worker(new URL('./bruch_arbeiter.js', import.meta.url), { type: 'module' });
    arbeiter.onmessage = (e) => { offen.get(e.data.id)?.ok(e.data); offen.delete(e.data.id); };
    arbeiter.onerror = (e) => { for (const a of offen.values()) a.nein(new Error('Bruch-Arbeiter: ' + e.message)); offen.clear(); arbeiter = null; };
  }
  return new Promise((ok, nein) => { const id = ++zaehler; offen.set(id, { ok, nein }); arbeiter.postMessage({ ...auftrag, id }); });
}