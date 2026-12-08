// Licht: Schwarzkörper-Tabelle lesen (siehe schwarzkoerper.wgsl). Rückgabe: lineares sRGB in cd/m².
fn planck_rgb(tab: texture_1d<f32>, T: f32) -> vec3f {
  let n = f32(textureDimensions(tab));
  let x = clamp(T / 16000.0, 0.0, 1.0) * (n - 1.0);
  let i = u32(floor(x));
  let a = textureLoad(tab, i, 0).rgb;
  let b = textureLoad(tab, min(i + 1u, u32(n) - 1u), 0).rgb;
  return mix(a, b, fract(x));
}
