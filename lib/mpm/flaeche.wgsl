// Screen-Space-Fluid-Rendering (eigener Code): van der Laan, Green, Sainz 2009, „Screen Space Fluid Rendering with Curvature Flow“ (Tiefen-Splat der
// Teilchenkugeln, Glättung der Tiefe, Normalen aus der Tiefe) mit zwei Bausteinen aus Green 2010 (GDC, „Screen Space Fluid Rendering for Games“):
// Dicke durch additives Splatten und Beer-Lambert-Absorption. Glättung hier als trennbarer bilateraler Filter (Tomasi und Manduchi 1998) mit
// Radius nach der Teilchengröße im Bild. Schlick-Fresnel (Schlick 1994). Alles im Sichtraum der Kamera: x rechts, y oben, z nach vorn (Zellen).

struct Ansicht {
  auge: vec4f,       // xyz Kameraort (Löser-Zellen), w tan(Halbwinkel) senkrecht
  rechts: vec4f,     // xyz Richtung, w Seitenverhältnis
  oben: vec4f,       // xyz Richtung, w nahe Ebene
  vor: vec4f,        // xyz Richtung, w ferne Ebene
  groesse: vec4f,    // x Breite, y Höhe (Pixel), z Radius Tiefenkugel, w Radius Dickenkugel (Zellen)
  sonne: vec4f,      // xyz Richtung (zur Sonne), w Stärke
  sonneFarbe: vec4f, // rgb Farbe, w Absorptionsdichte
  wasser: vec4f,     // rgb Wasserfarbe, w 1 = Teilchen als Kugeln zeigen
  glaett: vec4f,     // x Filterbreite (Faktor auf Teilchenradius im Bild), y Bereichsbreite (Faktor auf Radius), z Himmelshelligkeit, w Ambient
}
@group(0) @binding(0) var<uniform> a: Ansicht;
@group(0) @binding(1) var<storage, read> ort: array<vec4f>;
@group(0) @binding(2) var tiefe: texture_2d<f32>;
@group(0) @binding(3) var dicke: texture_2d<f32>;
@group(0) @binding(4) var himmel: texture_cube<f32>;
@group(0) @binding(5) var smp: sampler;
@group(0) @binding(6) var ziel: texture_storage_2d<r32float, write>;

const FERN: f32 = 1.0e3;   // Tiefenwert für „kein Wasser“

// ---------- Splat: Teilchenkugeln als Billboards, Tiefe und Dicke ----------
struct VA { @builtin(position) pos: vec4f, @location(0) punkt: vec2f, @location(1) @interpolate(flat) mitte: vec3f }

fn billboard(vi: u32, ii: u32, r: f32) -> VA {
  var ecken = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let e = ecken[vi];
  let d = ort[ii].xyz - a.auge.xyz;
  let c = vec3f(dot(d, a.rechts.xyz), dot(d, a.oben.xyz), dot(d, a.vor.xyz));
  var o: VA;
  o.mitte = c;
  if (c.z < a.oben.w + r) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); o.punkt = vec2f(0.0); return o; }   // hinter oder in der nahen Ebene
  let q = c.xy + e * r * 1.4;
  o.punkt = q;
  let tx = a.auge.w * a.rechts.w;
  o.pos = vec4f(q.x / tx, q.y / a.auge.w, a.vor.w * (c.z - a.oben.w) / (a.vor.w - a.oben.w), c.z);
  return o;
}
@vertex fn vsTiefe(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VA { return billboard(vi, ii, a.groesse.z); }
@vertex fn vsDicke(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VA { return billboard(vi, ii, a.groesse.w); }

// Strahl durch den Bildpunkt (Ebene z = Mitte.z) gegen die Kugel: x = Abstand entlang des Strahls (Eintritt), y = halbe Sehne; z = Tiefe z des Treffpunkts
fn kugel(v: VA, r: f32) -> vec3f {
  let rd = normalize(vec3f(v.punkt, v.mitte.z));
  let b = dot(v.mitte, rd);
  let disc = b * b - dot(v.mitte, v.mitte) + r * r;
  if (disc < 0.0) { return vec3f(-1.0); }
  let w = sqrt(disc);
  return vec3f(b - w, w, (b - w) * rd.z);
}
struct TiefeOut { @location(0) z: f32, @builtin(frag_depth) d: f32 }
@fragment fn fsTiefe(v: VA) -> TiefeOut {
  let k = kugel(v, a.groesse.z);
  if (k.x < 0.0) { discard; }
  var o: TiefeOut;
  o.z = k.z;
  o.d = a.vor.w * (k.z - a.oben.w) / (k.z * (a.vor.w - a.oben.w));
  return o;
}
@fragment fn fsDicke(v: VA) -> @location(0) f32 {
  let k = kugel(v, a.groesse.w);
  if (k.x < 0.0) { discard; }
  return 2.0 * k.y;   // Länge der Sehne durch die Kugel
}

// ---------- Glättung der Tiefe: trennbarer bilateraler Filter ----------
fn glatt(gid: vec3u, richtung: vec2i) {
  let p = vec2i(gid.xy);
  let dim = vec2i(textureDimensions(tiefe));
  if (p.x >= dim.x || p.y >= dim.y) { return; }
  let z0 = textureLoad(tiefe, p, 0).x;
  if (z0 >= FERN) { textureStore(ziel, p, vec4f(z0)); return; }
  // Halbmesser eines Teilchens im Bild (Pixel) bei dieser Tiefe; Fenster und Gewichte folgen ihm
  let px = a.groesse.z / (z0 * a.auge.w) * 0.5 * a.groesse.y;
  let ss = clamp(px * a.glaett.x, 1.0, 12.0);
  let sr = a.groesse.z * a.glaett.y;
  let halb = i32(ceil(ss * 2.0));
  var summe = 0.0;
  var gew = 0.0;
  for (var i = -halb; i <= halb; i++) {
    let q = p + richtung * i;
    if (q.x < 0 || q.y < 0 || q.x >= dim.x || q.y >= dim.y) { continue; }
    let z = textureLoad(tiefe, q, 0).x;
    if (z >= FERN) { continue; }
    let dz = (z - z0) / sr;
    let w = exp(-0.5 * (f32(i * i) / (ss * ss) + dz * dz));
    summe += w * z;
    gew += w;
  }
  textureStore(ziel, p, vec4f(summe / max(gew, 1e-6)));
}
@compute @workgroup_size(8, 8) fn glattX(@builtin(global_invocation_id) gid: vec3u) { glatt(gid, vec2i(1, 0)); }
@compute @workgroup_size(8, 8) fn glattY(@builtin(global_invocation_id) gid: vec3u) { glatt(gid, vec2i(0, 1)); }

// ---------- Bild: Normale aus der Tiefe, Fresnel, Absorption, Himmel ----------
fn sichtPunkt(p: vec2i) -> vec3f {
  let z = textureLoad(tiefe, p, 0).x;
  let n = vec2f((f32(p.x) + 0.5) / a.groesse.x * 2.0 - 1.0, 1.0 - (f32(p.y) + 0.5) / a.groesse.y * 2.0);
  return vec3f(n.x * a.auge.w * a.rechts.w * z, n.y * a.auge.w * z, z);
}
fn zuWelt(v: vec3f) -> vec3f { return a.rechts.xyz * v.x + a.oben.xyz * v.y + a.vor.xyz * v.z; }
fn tiefeBei(p: vec2i) -> f32 {
  let dim = vec2i(textureDimensions(tiefe));
  return textureLoad(tiefe, clamp(p, vec2i(0), dim - 1), 0).x;
}

@vertex fn vsBild(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.0, 1.0);
}

@fragment fn fsBild(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let p = vec2i(fp.xy);
  let z = tiefeBei(p);
  if (z >= FERN) { discard; }
  let P = sichtPunkt(p);
  // Differenzen zur Seite mit dem kleineren Tiefensprung (hält die Kanten, keine Ränder aus dem Hintergrund)
  var px = sichtPunkt(p + vec2i(1, 0)) - P;
  let pxm = P - sichtPunkt(p - vec2i(1, 0));
  var py = sichtPunkt(p + vec2i(0, 1)) - P;
  let pym = P - sichtPunkt(p - vec2i(0, 1));
  if (tiefeBei(p + vec2i(1, 0)) >= FERN || (tiefeBei(p - vec2i(1, 0)) < FERN && abs(pxm.z) < abs(px.z))) { px = pxm; }
  if (tiefeBei(p + vec2i(0, 1)) >= FERN || (tiefeBei(p - vec2i(0, 1)) < FERN && abs(pym.z) < abs(py.z))) { py = pym; }
  let n = zuWelt(normalize(cross(px, py)));
  let v = normalize(zuWelt(P));            // Blickrichtung (von der Kamera zum Wasser)
  let cosw = clamp(dot(n, -v), 0.0, 1.0);
  let fres = 0.02 + 0.98 * pow(1.0 - cosw, 5.0);
  // Absorption: Beer-Lambert mit der Dicke; je Farbkanal dort stärker, wo die Wasserfarbe dunkel ist
  let dick = textureLoad(dicke, p, 0).x;
  let sigma = a.sonneFarbe.w * (vec3f(1.0) - a.wasser.rgb);
  let T = exp(-sigma * dick);
  let Tm = (T.x + T.y + T.z) / 3.0;
  // Himmel in Spiegelrichtung
  let refl = textureSampleLevel(himmel, smp, reflect(v, n), 0.0).rgb * a.glaett.z;
  // Streulicht im Wasser: Eigenfarbe, beleuchtet von Sonne und Umgebung
  let sn = normalize(a.sonne.xyz);
  let diff = max(dot(n, sn), 0.0);
  let umg = textureSampleLevel(himmel, smp, n, 0.0).rgb * a.glaett.z;
  let streu = a.wasser.rgb * (a.glaett.w * umg + a.sonneFarbe.rgb * a.sonne.w * (0.15 + 0.85 * diff) * 0.5);
  let h = normalize(sn - v);
  let glanz = pow(max(dot(h, n), 0.0), 300.0) * a.sonne.w * a.sonneFarbe.rgb * 12.0;
  let dichteA = 1.0 - Tm;
  let rgb = refl * fres + streu * (1.0 - T) * (1.0 - fres) + glanz * fres;
  let alpha = clamp(fres + (1.0 - fres) * dichteA, 0.0, 1.0);
  // Rand: dünne Dicke (einzelne Spritzer, Kugelränder) blendet weich aus, das glättet die gezackte Silhouette
  let deck = select(smoothstep(0.4 * a.groesse.w, 2.2 * a.groesse.w, dick), 1.0, a.wasser.w > 0.5);
  return vec4f(rgb, alpha) * deck;
}
