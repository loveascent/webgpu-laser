// Kern: Kamera-Daten für alle Bild-Shader.
struct Kamera {
  pos: vec4f,     // xyz, w = tan(fov/2)
  vor: vec4f,
  rechts: vec4f,
  oben: vec4f,
  aufl: vec4f,    // Breite, Höhe, Zeit [s], Belichtung
};

// Bildschirm-uv (0..1, y nach unten) → Blickrichtung
fn blick(K: Kamera, uv: vec2f) -> vec3f {
  let a = K.aufl.x / K.aufl.y;
  let p = vec2f((uv.x * 2.0 - 1.0) * a, 1.0 - uv.y * 2.0) * K.pos.w;
  return normalize(K.vor.xyz + p.x * K.rechts.xyz + p.y * K.oben.xyz);
}

// Weltpunkt → Bildschirm-uv und Tiefe entlang der Blickachse
fn projizieren(K: Kamera, x: vec3f) -> vec3f {
  let d = x - K.pos.xyz;
  let z = dot(d, K.vor.xyz);
  let a = K.aufl.x / K.aufl.y;
  let px = dot(d, K.rechts.xyz) / (z * K.pos.w * a);
  let py = dot(d, K.oben.xyz) / (z * K.pos.w);
  return vec3f(px * 0.5 + 0.5, 0.5 - py * 0.5, z);
}

struct VollbildAus { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vollbild(@builtin(vertex_index) i: u32) -> VollbildAus {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VollbildAus;
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
