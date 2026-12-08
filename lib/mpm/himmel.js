// Himmel-Würfel für Spiegelungen: die sechs Bilder „Industrial Sunset 02 (Pure Sky)“ (Jarod Guest, Sergej Majboroda, CC0; lib/mlsmpm/cubemap/README.md).
// Die Bilder sind sRGB; die Ansicht dekodiert beim Abtasten nach linear.
const SEITEN = ['posx', 'negx', 'posy', 'negy', 'posz', 'negz'];     // Schichten: +X, −X, +Y, −Y, +Z, −Z

// Die CC0-Bilder sind fremde Dateien und liegen nur lokal (nicht im Repo, siehe .gitignore). Fehlen sie, baut ersatzWuerfel einen
// eigenen Himmel aus den Farben der Lichtstimmung „Atelier“ (core/welt.js), als sRGB-Bytes nach Filmkurve und Gamma der Karte:
// Zenit (104, 138, 198), Horizont (212, 204, 219), Boden (125, 130, 170).
const ZENIT = [104, 138, 198], HORIZONT = [212, 204, 219], BODEN = [125, 130, 170], N = 32;
function ersatzWuerfel(device) {
  const tex = device.createTexture({ label: 'MPM: Himmel (eigen)', size: [N, N, 6], format: 'rgba8unorm', viewFormats: ['rgba8unorm-srgb'],
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const mische = (a, b, t) => a.map((x, k) => Math.round(x + (b[k] - x) * t));
  for (let s = 0; s < 6; s++) {
    const d = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      const t = y / (N - 1);                                             // Seitenflächen: Zeile 0 zeigt nach +Y
      const f = s === 2 ? ZENIT : s === 3 ? BODEN : t < 0.5 ? mische(ZENIT, HORIZONT, t * 2) : mische(HORIZONT, BODEN, (t - 0.5) * 2);
      for (let x = 0; x < N; x++) d.set([...f, 255], (y * N + x) * 4);
    }
    device.queue.writeTexture({ texture: tex, origin: [0, 0, s] }, d, { bytesPerRow: N * 4 }, [N, N, 1]);
  }
  return { tex, ansicht: tex.createView({ dimension: 'cube', format: 'rgba8unorm-srgb' }) };
}

export async function himmelWuerfel(device) {
  let bilder;
  try {
    bilder = await Promise.all(SEITEN.map(async (n) => {
      const r = await fetch(new URL(`../mlsmpm/cubemap/${n}.png`, import.meta.url)); if (!r.ok) throw new Error(r.status);
      return createImageBitmap(await r.blob());
    }));
  } catch { return ersatzWuerfel(device); }
  const tex = device.createTexture({ label: 'MPM: Himmel', size: [bilder[0].width, bilder[0].height, 6], format: 'rgba8unorm', viewFormats: ['rgba8unorm-srgb'],
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  bilder.forEach((b, i) => { device.queue.copyExternalImageToTexture({ source: b }, { texture: tex, origin: [0, 0, i] }, [b.width, b.height]); b.close(); });
  return { tex, ansicht: tex.createView({ dimension: 'cube', format: 'rgba8unorm-srgb' }) };
}
