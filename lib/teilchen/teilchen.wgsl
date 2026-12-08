// Funken und Staub als freie Teilchen in der Welt (kein Rechengebiet, keine Kiste): ein Ringspeicher, Quellen je Bild.
//  • Funken: Wurfbahn mit Luftwiderstand, Abprall am Boden, Farbe kühlt weißgelb → dunkelrot; als gestreckter Strich gezeichnet.
//  • Staub: gebremst, leichter Auftrieb, Wirbel aus der Rotation eines Rauschfelds (Curl Noise, Bridson u. a. 2007), wächst und verblasst;
//    als beleuchtete Kugelscheibe mit weichem Übergang an festen Flächen (Soft Particles, Lorach 2007).
#include "../kern/kamera.wgsl"
#include "../kern/streu.wgsl"

struct Teilchen { ort: vec4f, v: vec4f, art: vec4f };   // ort.w = Restzeit [s], v.w = Lebensdauer, art = Sorte, Größe, Zufall, Farbton
struct Quelle { ort: vec4f, richtung: vec4f, art: vec4f }; // ort.w = Streuradius, richtung.w = Tempo, art = Sorte, erster Platz, Anzahl, Größe
struct Lauf { dt: f32, zeit: f32, g: f32, anzahl: f32, sonne: vec4f, himmel: vec4f, teile: vec4f };   // teile.x = Plätze für Staub, .y = Plätze gesamt
struct Quellen { q: array<Quelle, 48> };

@group(0) @binding(0) var<uniform> L: Lauf;
@group(0) @binding(1) var<uniform> Q: Quellen;
@group(0) @binding(2) var<storage, read_write> T: array<Teilchen>;

fn z(i: u32, k: u32) -> f32 { return streu_01(streu_3u(vec3u(i, k, bitcast<u32>(L.zeit)))); }
fn kugel(i: u32) -> vec3f {
  let a = z(i, 1u) * 2.0 - 1.0; let b = z(i, 2u) * 6.2831853;
  let r = sqrt(max(1.0 - a * a, 0.0));
  return vec3f(r * cos(b), a, r * sin(b));
}
fn rausch(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  var s = 0.0;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1));
    let w = mix(1.0 - u, u, o);
    s += streu_01(streu_zelle(i + o)) * w.x * w.y * w.z;
  }
  return s;
}
fn potential(p: vec3f) -> vec3f { return vec3f(rausch(p), rausch(p + vec3f(31.0, 7.0, 13.0)), rausch(p + vec3f(5.0, 53.0, 29.0))); }
fn wirbel(p: vec3f) -> vec3f {
  let e = 0.35;
  let dx = potential(p + vec3f(e, 0.0, 0.0)) - potential(p - vec3f(e, 0.0, 0.0));
  let dy = potential(p + vec3f(0.0, e, 0.0)) - potential(p - vec3f(0.0, e, 0.0));
  let dz = potential(p + vec3f(0.0, 0.0, e)) - potential(p - vec3f(0.0, 0.0, e));
  return vec3f(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x) / (2.0 * e);
}

@compute @workgroup_size(64)
fn lauf(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= u32(L.teile.y)) { return; }
  var p = T[i];
  let staub = i < u32(L.teile.x);
  let start = select(u32(L.teile.x), 0u, staub);
  let platz = select(u32(L.teile.y - L.teile.x), u32(L.teile.x), staub);
  for (var n = 0u; n < u32(L.anzahl); n++) {
    let q = Q.q[n];
    if ((q.art.x < 0.5) != staub) { continue; }
    let rel = (i - start + platz - u32(q.art.y)) % platz;
    if (rel >= u32(q.art.z)) { continue; }
    let streu = kugel(i);
    let weit = pow(z(i, 3u), 0.333);
    var v = q.richtung.xyz * q.richtung.w * (0.35 + 0.9 * z(i, 4u)) + kugel(i + 977u) * q.richtung.w * select(0.75, 0.55, staub);
    let flamme = q.art.w < 0.0;     // Flammen: im Staubspeicher, kurzlebig (negative Größe)
    let leben = select(0.35 + 1.1 * z(i, 5u), select(1.6 + 3.2 * z(i, 5u), 0.45 + 0.7 * z(i, 5u), flamme), staub);
    p.ort = vec4f(q.ort.xyz + streu * q.ort.w * weit, leben);
    p.v = vec4f(v, leben);
    p.art = vec4f(q.art.x, q.art.w * (0.6 + 0.8 * z(i, 6u)), z(i, 7u), z(i, 8u));
    T[i] = p;
    return;
  }
  if (p.ort.w <= 0.0) { return; }
  let dt = L.dt;
  var v = p.v.xyz;
  var x = p.ort.xyz;
  if (staub) {
    let fl = p.art.y < 0.0;
    v += (wirbel(x * 1.4 + vec3f(0.0, -L.zeit * 0.25, p.art.z)) * select(0.9, 2.2, fl) + vec3f(0.0, select(0.12 - 0.02 * L.g * p.art.z, 2.4, fl), 0.0)) * dt;
    v *= exp(-1.7 * dt);
    x += v * dt;
    let boden = abs(p.art.y) * 0.35;
    if (x.y < boden) { x.y = boden; v.y = max(v.y, 0.0); }
  } else {
    v.y -= L.g * dt;
    v *= exp(-0.7 * dt);
    x += v * dt;
    if (x.y < 0.005 && v.y < 0.0) { x.y = 0.005; v = vec3f(v.x * 0.65, -v.y * 0.38, v.z * 0.65); }
  }
  p.ort = vec4f(x, p.ort.w - dt);
  p.v = vec4f(v, p.v.w);
  T[i] = p;
}

// ---- Zeichnen ----
@group(0) @binding(3) var<uniform> C: Kamera;
@group(0) @binding(4) var<storage, read> R: array<Teilchen>;
@group(0) @binding(5) var fest: texture_2d<f32>;

struct Punkt { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) farbe: vec4f, @location(2) tiefe: f32, @location(3) groesse: f32, @location(4) zufall: f32, @location(5) flamme: f32 };

fn klip(x: vec3f) -> vec4f {
  let d = x - C.pos.xyz;
  let zz = dot(d, C.vor.xyz);
  return vec4f(dot(d, C.rechts.xyz) / (C.pos.w * C.aufl.x / C.aufl.y), dot(d, C.oben.xyz) / C.pos.w, (zz - 0.05) * 1.0005, zz);
}
fn ecke_von(vi: u32) -> vec2f {
  var e = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));
  return e[vi];
}

@vertex fn staub_ecke(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> Punkt {
  let p = R[i];
  var o: Punkt;
  if (p.ort.w <= 0.0) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  let e = ecke_von(vi);
  let alter = 1.0 - p.ort.w / p.v.w;
  let fl = p.art.y < 0.0;
  let r = select(p.art.y * (0.7 + 2.5 * sqrt(alter)), -p.art.y * (0.75 + 0.9 * alter), fl);
  let x = p.ort.xyz + (C.rechts.xyz * e.x + C.oben.xyz * e.y) * r;
  o.pos = klip(x);
  o.uv = e;
  let a = select(0.3 * smoothstep(0.0, 0.12, alter) * (1.0 - smoothstep(0.35, 1.0, alter)), 0.32 * smoothstep(0.0, 0.06, alter) * (1.0 - smoothstep(0.4, 1.0, alter)), fl);
  // Staub hell sandfarben (Wüstenstaub im Vergleichsbild); Flamme kühlt von weißgelb über orange nach dunkelrot
  let heiss = mix(vec3f(1.0, 0.62, 0.2) * 2.6, vec3f(0.85, 0.12, 0.02) * 0.9, smoothstep(0.0, 0.8, alter));
  o.farbe = vec4f(select(mix(vec3f(0.82, 0.70, 0.54), vec3f(0.68, 0.58, 0.46), p.art.w), heiss, fl), a);
  o.flamme = select(0.0, 1.0, fl);
  o.tiefe = length(p.ort.xyz - C.pos.xyz);
  o.groesse = r;
  o.zufall = p.art.z;
  return o;
}

@group(0) @binding(6) var<uniform> H: Lauf;
@fragment fn staub_farbe(i: Punkt) -> @location(0) vec4f {
  let r2 = dot(i.uv, i.uv);
  if (r2 >= 1.0) { discard; }
  let n = normalize(C.rechts.xyz * i.uv.x + C.oben.xyz * i.uv.y - C.vor.xyz * sqrt(1.0 - r2));
  // zerfranster Rand: drei Oktaven Rauschen fressen die Scheibe an, so entsteht keine runde Scheibe
  let q = vec3f(i.uv * 1.9 + i.zufall * 40.0, i.zufall * 17.0 + H.zeit * 0.2);
  let wolke = rausch(q) * 0.55 + rausch(q * 2.3 + 11.0) * 0.3 + rausch(q * 5.1 + 3.0) * 0.15;
  let dichte = smoothstep(0.12, 0.75, wolke - r2 * 0.6 + 0.12) * (1.0 - r2) * (1.0 - r2 * 0.5);
  let t = textureLoad(fest, vec2i(i.pos.xy), 0).r;
  let weich = clamp((t - i.tiefe + i.groesse * 0.4) / (i.groesse * 0.9), 0.0, 1.0);
  let a = i.farbe.a * dichte * 1.25 * weich;
  if (i.flamme > 0.5) { return vec4f(i.farbe.rgb * a, a * 0.2); }   // Eigenleuchten: fast additiv
  let licht =H.sonne.w * (0.25 + 0.55 * max(dot(n, H.sonne.xyz), 0.0)) + 0.0;
  let c = i.farbe.rgb * (vec3f(licht) + H.himmel.rgb * 0.3);
  return vec4f(c * a, a);
}

@vertex fn funke_ecke(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> Punkt {
  let p = R[i];
  var o: Punkt;
  if (p.ort.w <= 0.0) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  let e = ecke_von(vi);
  let rest = p.ort.w / p.v.w;
  let kopf = p.ort.xyz;
  let schweif = kopf - p.v.xyz * 0.028;
  let mitte = (kopf + schweif) * 0.5;
  let lang = kopf - schweif;
  let blick_ = mitte - C.pos.xyz;
  let pixel = length(blick_) * 2.0 * C.pos.w / C.aufl.y;
  let breite = max(p.art.y, pixel * 0.9);
  var q = cross(lang, blick_);
  q = q / max(length(q), 1e-6) * breite;
  let vor = lang / max(length(lang), 1e-6) * breite;
  let x = mitte + (lang * 0.5 + vor) * e.x + q * e.y;
  o.pos = klip(x);
  o.uv = e;
  let heiss = mix(vec3f(0.9, 0.12, 0.02), vec3f(1.0, 0.72, 0.3), smoothstep(0.05, 0.75, rest));
  o.farbe = vec4f(heiss * (1.5 + 16.0 * rest * rest), min(1.0, p.art.y / breite + 0.25));
  o.tiefe = length(mitte - C.pos.xyz);
  return o;
}
@fragment fn funke_farbe(i: Punkt) -> @location(0) vec4f {
  if (textureLoad(fest, vec2i(i.pos.xy), 0).r < i.tiefe - 0.05) { discard; }
  let a = max(1.0 - abs(i.uv.y), 0.0) * max(1.0 - i.uv.x * i.uv.x * 0.8, 0.0);
  return vec4f(i.farbe.rgb * a * i.farbe.a, 0.0);
}