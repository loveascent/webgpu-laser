// Licht: erzeugt einmalig die Planck-Tabelle (2048 Stützstellen, 0–16000 K) als 1D-Textur.
import { modul, rechnen, binden } from '../kern/gpu.js';

// Dynamischer Aufruf (kein Literal), damit der Bündler die Shader-Dateien nicht in umbenannte Assets verwandelt: die Welt lädt sie aus dem WGSL-Paket.
const hier = (d) => new URL(d, import.meta.url).href;

export async function schwarzkoerperTabelle(gpu, n = 2048) {
  const tex = gpu.device.createTexture({ label: 'planck', dimension: '1d', size: [n], format: 'rgba32float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const m = await modul(gpu, hier('schwarzkoerper.wgsl'));
  const pl = rechnen(gpu, m, 'tabelle');
  const enc = gpu.device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pl);
  pass.setBindGroup(0, binden(gpu, pl, 0, [tex]));
  pass.dispatchWorkgroups(Math.ceil(n / 64));
  pass.end();
  gpu.device.queue.submit([enc.finish()]);
  return tex;
}
