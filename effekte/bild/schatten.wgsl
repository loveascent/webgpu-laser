// Schattenkarte der Sonne (Williams 1978): rechtwinklige Projektion um den Blickpunkt, Nachschlagen mit 3×3 Vergleichsproben (PCF,
// Reeves u. a. 1987). Wird vom Boden (Himmel-Durchgang) und von den Körpernetzen benutzt.
struct Schatten {
  mitte: vec4f,   // Mitte des erfassten Gebiets, w = Kantenlänge eines Texels [m]
  u: vec4f,       // Achse / halbe Breite
  v: vec4f,
  l: vec4f,       // Richtung zur Sonne / ganze Tiefe
};
// Weltpunkt → (x, y in −1..1, Tiefe 0..1; kleiner = näher an der Sonne)
fn schatten_ort(S: Schatten, p: vec3f) -> vec3f {
  let d = p - S.mitte.xyz;
  return vec3f(dot(d, S.u.xyz), dot(d, S.v.xyz), 0.5 - dot(d, S.l.xyz));
}
// Gegen Streifen auf streifend beschienenen Flächen („Schattenakne“): Abfragepunkt längs der Normale versetzt (Normal-Offset,
// Holbert 2011) und Tiefenversatz nach der Neigung (slope-scaled bias); ganz flach einfallendes Licht wird weich ausgeblendet.
fn schatten_licht(S: Schatten, karte: texture_depth_2d, vgl: sampler_comparison, p: vec3f, n: vec3f) -> f32 {
  let c = clamp(dot(n, normalize(S.l.xyz)), 0.0, 1.0);
  let schraeg = sqrt(1.0 - c * c);
  let o = schatten_ort(S, p + n * S.mitte.w * (1.0 + 3.5 * schraeg));
  if (max(abs(o.x), abs(o.y)) >= 1.0 || o.z >= 1.0) { return 1.0; }
  let uv = vec2f(o.x * 0.5 + 0.5, 0.5 - o.y * 0.5);
  let t = 1.0 / f32(textureDimensions(karte).x);
  let versatz = 0.0005 + S.mitte.w * min(schraeg / max(c, 0.05), 8.0) * length(S.l.xyz);
  var s = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      s += textureSampleCompareLevel(karte, vgl, uv + vec2f(f32(i), f32(j)) * t * 1.3, o.z - versatz);
    }
  }
  return s / 9.0 * smoothstep(0.03, 0.22, c);
}
