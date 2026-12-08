// Objekt: Todesstern als Abstandsfeld (Beispiel einer Strahlquelle). Kugel, Äquatorgraben, konkave Schüssel
// (Kugel minus Kugel), Paneelraster als Flächenhöhe. Lokale Achse z = Blickrichtung der Schüssel.
// Die Schüssel-Geometrie bestimmt den Strahl: 8 Zubringerstrahlen vom Schüsselrand treffen sich im Brennpunkt.

#include "../kern/streu.wgsl"

struct Todesstern {
  mitte: vec4f,  // xyz, w = Radius
  ax: vec4f,     // lokale Achsen in Welt
  ay: vec4f,
  az: vec4f,     // Schüssel-Richtung
};

fn ts_lokal(T: Todesstern, x: vec3f) -> vec3f {
  let d = (x - T.mitte.xyz) / T.mitte.w;
  return vec3f(dot(d, T.ax.xyz), dot(d, T.ay.xyz), dot(d, T.az.xyz));
}

// Schüssel: Mittelpunkt auf Achse in Richtung (sin 35°·y + cos 35°·z) gekippt – wie im Film nördlich des Äquators
fn ts_schuessel_achse() -> vec3f { return normalize(vec3f(0.0, 0.57, 0.82)); }

fn ts_sdf_lokal(p: vec3f) -> f32 {
  var d = length(p) - 1.0;
  // Äquatorgraben
  d = max(d, -(abs(p.y) - 0.012));
  // Schüssel
  let a = ts_schuessel_achse();
  let s = length(p - a * 1.18) - 0.42;
  d = max(d, -s);
  return d;
}

fn todesstern_sdf(T: Todesstern, x: vec3f) -> f32 {
  return ts_sdf_lokal(ts_lokal(T, x)) * T.mitte.w;
}

// Paneel-Muster als Helligkeit (für die Darstellung): Breiten-/Längenraster mit zufälliger Tönung
fn ts_paneel(p: vec3f) -> f32 {
  let n = normalize(p);
  let br = asin(clamp(n.y, -1.0, 1.0));
  let la = atan2(n.x, n.z);
  let g = vec2f(la * 40.0, br * 40.0);
  let z = floor(g);
  let f = fract(g);
  let kante = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  let ton = streu_01(streu_zelle(vec3f(z, 0.0)));
  return mix(0.55, 1.0, ton) * mix(0.6, 1.0, smoothstep(0.0, 0.06, kante));
}
