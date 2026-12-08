// Kern: GPU-Verbindung, Shader-Lader mit #include, kleine Helfer für Puffer und Pipelines.
// Unabhängig von jeder Szene – jedes Effekt-Modul bekommt nur `gpu` übergeben.

export async function gpuStarten(canvas) {
  if (!navigator.gpu) throw new Error('Kein WebGPU in diesem Browser.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('Kein WebGPU-Adapter.');
  const features = [];
  if (adapter.features.has('float32-filterable')) features.push('float32-filterable');
  const device = await adapter.requestDevice({
    requiredFeatures: features,
    requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageTexturesPerShaderStage: Math.min(8, adapter.limits.maxStorageTexturesPerShaderStage),
      maxComputeInvocationsPerWorkgroup: Math.min(512, adapter.limits.maxComputeInvocationsPerWorkgroup),
    },
  });
  device.lost.then((i) => { console.error('GPU verloren:', i.message); gpu.verloren = i.message; });
  // Alle Texturen und Puffer merken, damit eine Szene beim Wechsel vollständig und erst nach Ende der GPU-Arbeit freigegeben wird
  const verfolgt = new Set();
  const ct = device.createTexture.bind(device), cb = device.createBuffer.bind(device);
  device.createTexture = (d) => { const t = ct(d); verfolgt.add(t); return t; };
  device.createBuffer = (d) => { const b = cb(d); verfolgt.add(b); return b; };
  const format = navigator.gpu.getPreferredCanvasFormat();
  const ctx = canvas.getContext('webgpu');
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const groesse = (skala = 1) => {
    const dpr = Math.min(devicePixelRatio, 2) * skala;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return [w, h];
  };
  // Welche GPU? Chrome/Electron ignorieren powerPreference unter Windows – die Wahl trifft Windows
  // (Einstellungen → System → Anzeige → Grafik). Darum zeigen wir sie an und warnen bei integrierter GPU.
  const ai = adapter.info || {};
  const name = [ai.vendor, ai.architecture, ai.description].filter(Boolean).join(' ') || 'unbekannt';
  const diskret = /nvidia/i.test(name) && !adapter.isFallbackAdapter;
  const gpu = { device, format, ctx, groesse, fehler: [], name, diskret, verfolgt, verloren: null };
  device.addEventListener('uncapturederror', (e) => {
    if (gpu.fehler.length < 5) gpu.fehler.push(e.error.message.split('\n').slice(0, 3).join('\n'));
    console.error(e.error.message);
  });
  gpu.lineareSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' });
  return gpu;
}

// Eingebettet (Welt-Schicht): das Gerät der Welt benutzen, nicht selbst eines anfordern. Texturen und Puffer werden gemerkt (über einen
// Stellvertreter des Geräts, das Gerät selbst bleibt unverändert), damit die Instanz beim Beenden vollständig freigegeben werden kann.
export function gpuAusGeraet(device, format = 'rgba8unorm') {
  const verfolgt = new Set();
  const proxy = new Proxy(device, {
    get(z, k) {
      if (k === 'createTexture') return (d) => { const t = z.createTexture(d); verfolgt.add(t); return t; };
      if (k === 'createBuffer') return (d) => { const b = z.createBuffer(d); verfolgt.add(b); return b; };
      const v = z[k];
      return typeof v === 'function' ? v.bind(z) : v;
    },
  });
  const gpu = { device: proxy, format, ctx: null, groesse: () => [1, 1], fehler: [], name: 'Welt-Gerät', diskret: true, verfolgt, verloren: null };
  gpu.lineareSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' });
  return gpu;
}

// Shader laden: Dateien relativ zur aufrufenden Modul-URL, `#include "pfad"` wird rekursiv (einmalig) eingesetzt.
const cache = new Map();
async function textLaden(url) {
  // Eingebettet in die Welt-Schicht gibt es keine einzelnen Dateien: `globalThis.__wgslPaket` bildet Dateiname → Quelltext ab
  // (erzeugt von werkzeug/effekte/wgsl_paket.mjs; Dateinamen sind in diesem Teil eindeutig).
  const paket = globalThis.__wgslPaket;
  if (paket) { const b = url.split('?')[0].split('/').pop(); if (b in paket) return paket[b]; }
  if (!cache.has(url)) cache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.text(); }));
  return cache.get(url);
}
export async function wgslLaden(url, schonDa = new Set()) {
  const abs = new URL(url, location.href).href;
  if (schonDa.has(abs)) return '';
  schonDa.add(abs);
  const roh = await textLaden(abs);
  const teile = await Promise.all(roh.split('\n').map(async (z) => {
    const m = z.match(/^\s*#include\s+"([^"]+)"/);
    return m ? wgslLaden(new URL(m[1], abs).href, schonDa) : z;
  }));
  return teile.join('\n');
}

export async function modul(gpu, url, label = url) {
  const code = await wgslLaden(url);
  const m = gpu.device.createShaderModule({ label, code });
  const info = await m.getCompilationInfo();
  const fehler = info.messages.filter((x) => x.type === 'error');
  if (fehler.length) {
    const zeilen = code.split('\n');
    const text = fehler.map((x) => `${label} Z.${x.lineNum}: ${x.message}\n  > ${zeilen[x.lineNum - 1]?.trim()}`).join('\n');
    gpu.fehler.push(text);
    throw new Error(text);
  }
  return m;
}

// Compute-Pipelines: ein Modul, mehrere Einstiegspunkte, automatisches Layout.
export function rechnen(gpu, m, eintrag) {
  return gpu.device.createComputePipeline({ label: eintrag, layout: 'auto', compute: { module: m, entryPoint: eintrag } });
}

export function uniform(gpu, bytes, label) {
  return gpu.device.createBuffer({ label, size: Math.ceil(bytes / 16) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
}
export function speicher(gpu, bytes, label, extra = 0) {
  return gpu.device.createBuffer({ label, size: Math.max(16, Math.ceil(bytes / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | extra });
}

export function textur3d(gpu, n, format, label) {
  return gpu.device.createTexture({
    label, dimension: '3d', size: n, format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
  });
}

// Bindgruppe: Liste (Index = binding) oder Objekt {binding: Ressource}. Puffer → {buffer}, Textur → view.
// Mit layout 'auto' enthält das Layout nur die vom Einstiegspunkt benutzten Bindings – darum Lücken erlaubt.
export function binden(gpu, pipeline, gruppe, liste) {
  const eintraege = Object.entries(liste).filter(([, r]) => r != null);
  return gpu.device.createBindGroup({
    layout: pipeline.getBindGroupLayout(gruppe),
    entries: eintraege.map(([i, r]) => ({ binding: +i, resource: r instanceof GPUBuffer ? { buffer: r } : r instanceof GPUTexture ? r.createView() : r })),
  });
}

// Bildschleife mit Bremse: höchstens EIN Bild auf der GPU in Arbeit (nächstes erst nach onSubmittedWorkDone),
// Bildrate gedeckelt, Pause bei verstecktem Tab. Verhindert, dass sich Aufträge stauen und der Rechner hängt.
export function bildSchleife(gpu, bild, { maxFps = 60 } = {}) {
  const s = { laeuft: true, maxFps, ms: 0 };
  let inArbeit = false, letzte = 0;
  const tick = (jetzt) => {
    if (!s.laeuft) return;
    requestAnimationFrame(tick);
    if (inArbeit || document.hidden || jetzt - letzte < 1000 / s.maxFps - 1) return;
    letzte = jetzt;
    inArbeit = true;
    const t0 = performance.now();
    bild(jetzt);
    gpu.device.queue.onSubmittedWorkDone().then(() => { s.ms += (performance.now() - t0 - s.ms) * 0.1; inArbeit = false; });
  };
  requestAnimationFrame(tick);
  s.stopp = () => { s.laeuft = false; };
  return s;
}

// Vor dem Start: GPU nennen; auf integrierter GPU erst nach Klick starten.
export function startFreigabe(gpu, kasten) {
  if (gpu.diskret) return Promise.resolve();
  return new Promise((ok) => {
    kasten.innerHTML = `<b>Achtung: Diese Seite läuft auf „${gpu.name}“, nicht auf der NVIDIA-Karte.</b><br>`
      + 'Die Simulation würde die integrierte GPU auslasten. In Windows unter Einstellungen → System → Anzeige → Grafik '
      + 'den Browser auf „Hohe Leistung“ stellen und die Seite neu laden.<br><button>Trotzdem starten (gedrosselt)</button>';
    kasten.style.display = 'block';
    kasten.querySelector('button').onclick = () => { kasten.style.display = 'none'; ok(); };
  });
}

export function verteilen(pass, pipeline, gruppen, n, wg) {
  pass.setPipeline(pipeline);
  gruppen.forEach((g, i) => pass.setBindGroup(i, g));
  pass.dispatchWorkgroups(Math.ceil(n[0] / wg[0]), Math.ceil(n[1] / wg[1]), Math.ceil(n[2] / wg[2]));
}
