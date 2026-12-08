// Kern: Ganzzahl-Streufunktion für Zufallszahlen in Shadern (eigene Fassung mit selbst gewählten ungeraden Konstanten:
// Versatz, dann dreimal multiplizieren, dazwischen die oberen Bits per XOR nach unten falten).

fn streu_u32(v: u32) -> u32 {
  var h = (v + 0x2f8d5b17u) * 0x7d2b9a4fu;
  h = (h ^ (h >> 15u)) * 0x4e91c6a3u;
  h = (h ^ (h >> 13u)) * 0xb36a8f2du;
  return h ^ (h >> 16u);
}
fn streu_3u(p: vec3u) -> u32 { return streu_u32(p.x + streu_u32(p.y + streu_u32(p.z))); }
fn streu_01(h: u32) -> f32 { return f32(h >> 8u) / 16777216.0; }   // obere 24 Bit → [0, 1), in f32 exakt
fn streu_zelle(z: vec3f) -> u32 { return streu_3u(bitcast<vec3u>(vec3i(round(z)))); }   // ganzzahlige Gitterzelle (auch negativ)
