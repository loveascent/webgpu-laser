// Kern: ein Simulationsvolumen als orientierter Quader in der Welt (Gitter, das an seiner Quelle hängt).
// Zelle = Gitterkoordinate in Zelleinheiten (Zellmitte i + 0.5), Welt = Szenenkoordinaten.
struct Volumen {
  mitte: vec4f,  // xyz Weltmitte, w = h (Welt je Zelle)
  ax: vec4f,     // Achse x (Einheitsvektor), w = halbe Kantenlänge
  ay: vec4f,
  az: vec4f,
  n: vec4u,      // Zellen je Achse
};

fn welt_zu_zelle(V: Volumen, x: vec3f) -> vec3f {
  let d = x - V.mitte.xyz;
  let l = vec3f(dot(d, V.ax.xyz), dot(d, V.ay.xyz), dot(d, V.az.xyz));
  return l / V.mitte.w + 0.5 * vec3f(V.n.xyz);
}
fn zelle_zu_welt(V: Volumen, p: vec3f) -> vec3f {
  let l = (p - 0.5 * vec3f(V.n.xyz)) * V.mitte.w;
  return V.mitte.xyz + l.x * V.ax.xyz + l.y * V.ay.xyz + l.z * V.az.xyz;
}
// Weltrichtung → Zellrichtung (ohne Skalierung) und zurück
fn richtung_zu_zelle(V: Volumen, d: vec3f) -> vec3f { return vec3f(dot(d, V.ax.xyz), dot(d, V.ay.xyz), dot(d, V.az.xyz)); }
fn richtung_zu_welt(V: Volumen, d: vec3f) -> vec3f { return d.x * V.ax.xyz + d.y * V.ay.xyz + d.z * V.az.xyz; }

// Strahl gegen Quader: (t_ein, t_aus) in Weltlänge, t_ein > t_aus = verfehlt
fn quader_schnitt(V: Volumen, ro: vec3f, rd: vec3f) -> vec2f {
  let o = richtung_zu_zelle(V, ro - V.mitte.xyz);
  let d = richtung_zu_zelle(V, rd);
  let halb = vec3f(V.ax.w, V.ay.w, V.az.w);
  let inv = 1.0 / select(d, vec3f(1e-9), abs(d) < vec3f(1e-9));
  let t0 = (-halb - o) * inv;
  let t1 = (halb - o) * inv;
  let tn = min(t0, t1);
  let tf = max(t0, t1);
  return vec2f(max(max(tn.x, tn.y), tn.z), min(min(tf.x, tf.y), tf.z));
}
