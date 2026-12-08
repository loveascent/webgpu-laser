// Bildkette der VFX-Karte (aus dem Ball-Raum): ein HDR-Bild für alle Effekte, endliche Karte mit Raster, eine einstellbare Sonne.
//   1. Himmel + Karte bei y = 0
//   2. jeder Ball zeichnet in sein EIGENES Bild (eigene Auflösung = Qualitätsstufe des Balls) und wird von fern nach nah darübergelegt
//   3. vor 2 die festen Gegenstände (mit Abstand je Bildpunkt), nach 2 die Laserstrahlen
//   4. Filmkurve (erweiterte Reinhard-Kurve, w = 4; Reinhard u. a. 2002) + Gamma 2,2 auf die Leinwand
// Die Bälle selbst rechnen und zeichnen mit dem vorhandenen Code ihrer Verfahren (siehe baelle/); hier steht nur die gemeinsame Ebene.

const HIMMEL = /* wgsl */`
struct U { rechts: vec4f, oben: vec4f, vor: vec4f, auge: vec4f, sonne: vec4f, farbe: vec4f, zenit: vec4f, horizont: vec4f }
// rechts.w = tan(fov/2), oben.w = Seitenverhältnis, vor.w = Breite, auge.w = Höhe · sonne.xyz Richtung, .w Stärke
struct Schatten { mitte: vec4f, u: vec4f, v: vec4f, l: vec4f }   // wie lib/bild/schatten.wgsl
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var schattenKarte: texture_depth_2d;
@group(0) @binding(2) var vergleich: sampler_comparison;
@group(0) @binding(3) var<uniform> S: Schatten;
// Sonnenanteil am Boden (3×3 Vergleichsproben)
fn boden_licht(p: vec3f) -> f32 {
  let d = p - S.mitte.xyz;
  let o = vec3f(dot(d, S.u.xyz), dot(d, S.v.xyz), 0.5 - dot(d, S.l.xyz));
  let uv = vec2f(o.x * 0.5 + 0.5, 0.5 - o.y * 0.5);
  let t = 1.0 / f32(textureDimensions(schattenKarte).x);
  var s = 0.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { s += textureSampleCompareLevel(schattenKarte, vergleich, uv + vec2f(f32(i), f32(j)) * t * 2.0, o.z - 0.0004); } }
  return select(1.0, s / 9.0, max(abs(o.x), abs(o.y)) < 1.0);
}
const KARTE: f32 = 30000.0;   // halbe Kantenlänge der Karte (m), wie core/welt.js: Platz für Effekte im echten Maßstab
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.5, 1.0);
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let ndc = vec2f(fp.x / u.vor.w * 2.0 - 1.0, 1.0 - fp.y / u.auge.w * 2.0);
  let d = normalize(u.vor.xyz + u.rechts.xyz * ndc.x * u.rechts.w * u.oben.w + u.oben.xyz * ndc.y * u.rechts.w);
  // Ableitungen außerhalb jeder Bedingung (WGSL verlangt einheitlichen Ablauf)
  let t = (0.0 - u.auge.y) / select(d.y, -0.0005, abs(d.y) < 0.0005);
  let p = u.auge.xz + d.xz * t;
  let fw1 = fwidth(p); let fw5 = fw1 / 5.0;
  var c = mix(u.horizont.rgb, u.zenit.rgb, pow(clamp(d.y, 0.0, 1.0), 0.55));
  if (d.y < 0.0) { c = u.horizont.rgb * mix(1.0, 0.35, clamp(-d.y * 3.0, 0.0, 1.0)); }
  let s = normalize(u.sonne.xyz);
  let cs = max(dot(d, s), 0.0);
  c += u.farbe.rgb * u.sonne.w * (pow(cs, 1800.0) * 6.0 + pow(cs, 24.0) * 0.035);
  if (d.y < 0.0 && u.auge.y > 0.0 && t > 0.0) {
    // Kastenfilter je Linie: dünne Linien werden in der Ferne grau statt zu flimmern
    let g1 = abs(fract(p - 0.5) - 0.5); let g5 = abs(fract(p / 5.0 - 0.5) - 0.5);
    let l1v = (1.0 - smoothstep(vec2f(0.0), fw1 * 1.5, g1)) * (1.0 - smoothstep(vec2f(0.12), vec2f(0.45), fw1));
    let l5v = (1.0 - smoothstep(vec2f(0.0), fw5 * 1.5, g5)) * (1.0 - smoothstep(vec2f(0.08), vec2f(0.4), fw5));
    var l1 = max(l1v.x, l1v.y); var l5 = max(l5v.x, l5v.y);
    // dieselben Linien eine und zwei Zehnerstufen gröber (10/50 m, 100/500 m): bei großem Abstand bleibt ein Raster sichtbar
    for (var st = 1; st <= 2; st++) {
      let m = pow(10.0, f32(st)); let fa = fw1 / m; let fb = fw5 / m;
      let ga = abs(fract(p / m - 0.5) - 0.5); let gb = abs(fract(p / (5.0 * m) - 0.5) - 0.5);
      let la = (1.0 - smoothstep(vec2f(0.0), fa * 1.5, ga)) * (1.0 - smoothstep(vec2f(0.12), vec2f(0.45), fa));
      let lb = (1.0 - smoothstep(vec2f(0.0), fb * 1.5, gb)) * (1.0 - smoothstep(vec2f(0.08), vec2f(0.4), fb));
      l1 = max(l1, max(la.x, la.y)); l5 = max(l5, max(lb.x, lb.y));
    }
    let rand = max(abs(p.x), abs(p.y));
    let drin = 1.0 - smoothstep(KARTE - 1.5, KARTE, rand);
    let licht = u.farbe.rgb * u.sonne.w * max(s.y, 0.0) * 0.045 + u.zenit.rgb * 0.5 + u.horizont.rgb * 0.25;
    var b = vec3f(0.55, 0.57, 0.62) * licht;
    b = mix(b, b * 2.1 + vec3f(0.006, 0.01, 0.018), l1 * 0.45);
    b = mix(b, b * 2.6 + vec3f(0.02, 0.045, 0.08), l5 * 0.7);
    let saum = (1.0 - smoothstep(0.0, 0.12 + fw1.x + fw1.y, abs(rand - KARTE + 1.5)));
    b += vec3f(0.03, 0.09, 0.17) * saum;
    // Schlagschatten der festen Körper
    b *= mix(vec3f(0.42, 0.45, 0.6), vec3f(1.0), boden_licht(vec3f(p.x, 0.0, p.y)));
    let weit = max(1.0, u.auge.y / 6.0);   // Dunst mit der Augenhöhe: aus großer Höhe bleibt der Boden sichtbar
    c = mix(c, b, drin * exp(-max(t - 40.0 * weit, 0.0) / (90.0 * weit)));
  }
  return vec4f(c, 1.0);
}`;

// Verdeckung für alle Effekte, ohne dass ein Effekt etwas davon wissen muss: feste Gegenstände (Körper, Todesstern) liefern ihren
// Abstand je Bildpunkt. Ein Effekt-Bild hat keinen – für es steht eine Kugel (Mitte, Radius): Anteil sichtbar = Anteil der Kugeltiefe
// vor dem festen Gegenstand. Für Laserstrahlen wird mitgeschrieben, wie viel Licht die davor liegenden Effekte durchlassen
// (Über-Operator, Porter & Duff 1984): T ← T · (1 − α · Anteil des Effekts vor dem Strahlpunkt), ein Kanal je Strahl.
const GEMEINSAM = /* wgsl */`
struct Blick { auge: vec4f, vor: vec4f, rechts: vec4f, oben: vec4f, bild: vec4f }   // auge.w = tan(fov/2), bild = Breite, Höhe, Zeit, 1
fn sicht(c: Blick, p: vec2f) -> vec3f {
  let uv = p / c.bild.xy;
  let q = vec2f((uv.x * 2.0 - 1.0) * c.bild.x / c.bild.y, 1.0 - uv.y * 2.0) * c.auge.w;
  return normalize(c.vor.xyz + q.x * c.rechts.xyz + q.y * c.oben.xyz);
}
// Sichtstrahl ↔ Strecke a→b: (kleinster Abstand, t auf dem Sichtstrahl, s ∈ [0,1] auf der Strecke)
fn strecke(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let u = b - a; let w = a - ro;
  let uu = dot(u, u); let ud = dot(u, rd); let uw = dot(u, w); let dw = dot(rd, w);
  let s = clamp((ud * dw - uw) / max(uu - ud * ud, 1e-9), 0.0, 1.0);
  let t = max(dot(a + s * u - ro, rd), 0.0);
  return vec3f(length(ro + t * rd - (a + s * u)), t, s);
}
struct Strahl { a: vec4f, b: vec4f, farbe: vec4f }   // a.w = Halbwertsbreite [m], b.w = 1 feuert / 0 Ziellinie
struct Strahlen { s: array<Strahl, 4>, anzahl: vec4f }
`;

const EINBLENDEN = GEMEINSAM + /* wgsl */`
struct Schicht { kugel: vec4f, art: vec4f }   // art.x: 0 linear, 1 Anzeigewerte, 2 (Licht, Durchlässigkeit); art.y: verdeckbar
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> C: Blick;
@group(0) @binding(3) var<uniform> L: Schicht;
@group(0) @binding(4) var<uniform> S: Strahlen;
@group(0) @binding(5) var fest: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.5, 1.0);
}
// Bälle aus den Planeten-Editoren (Gestein, Mond, Gasriese) liefern ANZEIGEWERTE: ihre eigene Bildkette hat schon Bloom, Filmkurve und
// Gamma 2,2 angewandt. Ohne Rückrechnung liefen sie hier ein zweites Mal durch Filmkurve + Gamma (doppelte Belichtung). Rückweg: Gamma 2,2
// lösen, dann die Filmkurve der Ausgabe unten nach x auflösen: x²/w² + (1−y)x − y = 0, positive Wurzel
// x = w²/2 · ((y−1) + √((1−y)² + 4y/w²)). Die Ausgabe bildet damit genau den Editor-Pixel ab.
const FILM_W2: f32 = 16.0;   // muss zum Wert in AUSGABE passen
fn filmInv(y: vec3f) -> vec3f {
  let v = clamp(y, vec3f(0.0), vec3f(1.0));
  let a = v - 1.0;
  return 0.5 * FILM_W2 * (a + sqrt(a * a + 4.0 * v / FILM_W2));
}
struct Aus { @location(0) farbe: vec4f, @location(1) durch: vec4f };
@fragment fn fs(@builtin(position) fp: vec4f) -> Aus {
  var c = textureSampleLevel(tex, samp, fp.xy / C.bild.xy, 0.0);   // vormultipliziert
  // auf dem vormultiplizierten Wert: Saum und Dunst sind „Leuchten über Schwarz“ (Alpha ≈ Helligkeit, felsball.js MASKE);
  // durch Alpha teilen würde jeden Saum-Pixel auf Weiß heben (gemessen 24.11.: Körner und blauer Ring)
  if (L.art.x > 1.5) { c = vec4f(c.rgb, 1.0 - c.a); }
  else if (L.art.x > 0.5) { c = vec4f(filmInv(pow(clamp(c.rgb, vec3f(0.0), vec3f(1.0)), vec3f(2.2))), c.a); }
  let rd = sicht(C, fp.xy);
  let ro = C.auge.xyz;
  let r = max(L.kugel.w, 0.05);
  let vorn = dot(L.kugel.xyz - ro, rd) - r;                       // Tiefe, bei der die Kugel des Effekts beginnt
  if (L.art.y > 0.5) { c *= clamp((textureLoad(fest, vec2i(fp.xy), 0).r - vorn) / (2.0 * r), 0.0, 1.0); }
  var d = vec4f(0.0);
  for (var k = 0; k < i32(S.anzahl.x); k++) {
    let e = strecke(ro, rd, S.s[k].a.xyz, S.s[k].b.xyz);
    d[k] = clamp(c.a, 0.0, 1.0) * clamp((e.y - vorn) / (2.0 * r), 0.0, 1.0);
  }
  var o: Aus;
  o.farbe = c;
  o.durch = d;
  return o;
}`;

// Laserstrahlen: Teil der Welt, nicht Aufkleber. Sie enden an festen Gegenständen und am Boden, werden von davor liegenden Effekten
// abgeschwächt und werfen ihren Verlauf als Linie auf den Boden; ein Ring auf der getroffenen Fläche zeigt, wohin gezielt wird.
const STRAHLBILD = GEMEINSAM + /* wgsl */`
@group(0) @binding(0) var<uniform> C: Blick;
@group(0) @binding(1) var<uniform> S: Strahlen;
@group(0) @binding(2) var fest: texture_2d<f32>;
@group(0) @binding(3) var durch: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.5, 1.0);
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let ro = C.auge.xyz;
  let rd = sicht(C, fp.xy);
  let tFest = textureLoad(fest, vec2i(fp.xy), 0).r;
  var tBoden = 1e9;
  if (rd.y < -1e-5 && ro.y > 0.0) { tBoden = -ro.y / rd.y; }
  let tFlaeche = min(tFest, tBoden);
  let p = ro + rd * min(tFlaeche, 1e4);
  let T = textureLoad(durch, vec2i(fp.xy), 0);
  let pixel = 2.0 * C.auge.w / C.bild.y;
  var c = vec3f(0.0);
  for (var k = 0; k < i32(S.anzahl.x); k++) {
    let s = S.s[k];
    let an = s.b.w;
    let e = strecke(ro, rd, s.a.xyz, s.b.xyz);
    let w = max(s.a.w, 1.5 * pixel * e.y);
    var l = vec3f(0.0);
    if (e.y < tFlaeche + 2.0 * w + 0.02) {
      let kern = exp(-e.x * e.x / (w * w * 0.25));
      let halo = exp(-e.x / (w * 2.5)) * 0.06;
      // Feuernder Strahl: weißgelber Kern, orange Saum, weiter Hof (Bloom macht den Rest) – wie der Hitzelaser im Niagara-Vergleich
      let heiss = vec3f(1.0, 0.86, 0.6) * kern * kern * 2.4 + s.farbe.rgb * (kern * 1.6 + exp(-e.x / (w * 3.0)) * 0.35);
      l = mix(s.farbe.rgb * 0.5 * kern, (heiss + s.farbe.rgb * halo) * s.farbe.w, an);
    }
    if (tFlaeche < 1e8) {
      let breite = 1.2 * pixel * tFlaeche;
      let ring = 1.0 - smoothstep(breite, 2.5 * breite, abs(length(p - s.b.xyz) - max(0.09, 6.0 * breite)));
      l += s.farbe.rgb * ring * 2.5;
    }
    if (tBoden < tFest) {
      // Schattenriss des Strahls auf dem Boden und Punkt senkrecht unter dem Ziel: gibt Höhe und Tiefe
      let a2 = s.a.xz; let u = s.b.xz - a2;
      let q = clamp(dot(p.xz - a2, u) / max(dot(u, u), 1e-6), 0.0, 1.0);
      let breite = pixel * tBoden;
      l += s.farbe.rgb * 0.22 * (1.0 - smoothstep(breite, 2.5 * breite, length(p.xz - a2 - u * q)));
      l += s.farbe.rgb * 0.9 * (1.0 - smoothstep(2.0 * breite, 4.0 * breite, length(p.xz - s.b.xz)));
    }
    c += l * T[k];
  }
  return vec4f(c, 0.0);
}`;

// Leuchten (Bloom): Verkleinerungskette mit 13 Proben und Vergrößerung mit 3×3-Zelt (Jimenez 2014, „Next Generation Post Processing in
// Call of Duty“); nur was heller als die Schwelle ist (weiches Knie), damit der helle Raum nicht milchig wird.
const LEUCHTEN = /* wgsl */`
@group(0) @binding(0) var quelle: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.5, 1.0);
}
fn h(uv: vec2f, t: vec2f, x: f32, y: f32) -> vec3f { return textureSampleLevel(quelle, samp, uv + t * vec2f(x, y), 0.0).rgb; }
fn klein(fp: vec2f) -> vec3f {
  let t = 1.0 / vec2f(textureDimensions(quelle));
  let uv = fp * 2.0 * t;
  var c = h(uv, t, 0.0, 0.0) * 0.125;
  c += (h(uv, t, -2.0, 2.0) + h(uv, t, 2.0, 2.0) + h(uv, t, -2.0, -2.0) + h(uv, t, 2.0, -2.0)) * 0.03125;
  c += (h(uv, t, 0.0, 2.0) + h(uv, t, -2.0, 0.0) + h(uv, t, 2.0, 0.0) + h(uv, t, 0.0, -2.0)) * 0.0625;
  c += (h(uv, t, -1.0, 1.0) + h(uv, t, 1.0, 1.0) + h(uv, t, -1.0, -1.0) + h(uv, t, 1.0, -1.0)) * 0.125;
  return c;
}
@fragment fn erste(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let c = min(klein(fp.xy), vec3f(30.0));
  let b = max(c.r, max(c.g, c.b));
  let knie = clamp(b - 2.2 + 0.7, 0.0, 1.4);
  let anteil = max(knie * knie / 2.8, b - 2.2) / max(b, 1e-4);
  return vec4f(c * max(anteil, 0.0), 1.0);
}
@fragment fn runter(@builtin(position) fp: vec4f) -> @location(0) vec4f { return vec4f(klein(fp.xy), 1.0); }
@fragment fn hoch(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(quelle));
  let uv = fp.xy * 0.5 * t;
  var c = h(uv, t, 0.0, 0.0) * 4.0;
  c += (h(uv, t, -1.0, 0.0) + h(uv, t, 1.0, 0.0) + h(uv, t, 0.0, -1.0) + h(uv, t, 0.0, 1.0)) * 2.0;
  c += h(uv, t, -1.0, -1.0) + h(uv, t, 1.0, -1.0) + h(uv, t, -1.0, 1.0) + h(uv, t, 1.0, 1.0);
  return vec4f(c / 16.0, 1.0);
}`;

const AUSGABE = /* wgsl */`
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var leuchten: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> staerke: vec4f;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[vi], 0.5, 1.0);
}
// Filmkurve je Kanal: erweiterte Reinhard-Kurve y = x(1 + x/w²)/(1 + x) mit Weißpunkt w = 4
// (Reinhard, Stark, Shirley, Ferwerda 2002, „Photographic Tone Reproduction for Digital Images“, selbst umgesetzt)
const FILM_W2: f32 = 16.0;
fn film(x: vec3f) -> vec3f {
  let v = max(x, vec3f(0.0));
  return clamp(v * (1.0 + v / FILM_W2) / (1.0 + v), vec3f(0.0), vec3f(1.0));
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  var c = textureLoad(hdr, vec2i(fp.xy), 0).rgb;
  c += textureSampleLevel(leuchten, samp, fp.xy / vec2f(textureDimensions(hdr)), 0.0).rgb * staerke.x;
  return vec4f(pow(film(c), vec3f(1.0 / 2.2)), 1.0);
}`;

export function erstelleBildkette(gpu) {
  const dev = gpu.device;
  let B = 0, H = 0, hdr = null, hdrAnsicht = null, ausBG = null, abstand = null, tiefe = null, durch = null, ansicht = null, strahlBG = null;
  let anzahlSchichten = 0;
  const U = (size) => dev.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const himmelU = U(128), kamU = U(80), strahlU = U(4 * 48 + 16), schichtU = [];
  const sampler = dev.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  const fehler = (m, name) => m.getCompilationInfo().then((i) => i.messages.filter((x) => x.type === 'error').forEach((x) => console.error(`${name}:`, x.lineNum, x.message)));
  const modul = (code, name) => { const m = dev.createShaderModule({ label: 'VFX-Karte: ' + name, code }); fehler(m, name); return m; };
  const pipe = (name, code, targets) => { const m = modul(code, name); return dev.createRenderPipeline({ label: 'VFX-Karte: ' + name, layout: 'auto',
    vertex: { module: m, entryPoint: 'vs' }, fragment: { module: m, entryPoint: 'fs', targets } }); };

  const himmelPipe = pipe('Himmel', HIMMEL, [{ format: 'rgba16float' }]);
  const ausPipe = pipe('Ausgabe', AUSGABE, [{ format: gpu.format }]);
  const ueber = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
  const einPipe = pipe('Einblenden', EINBLENDEN, [{ format: 'rgba16float', blend: { color: ueber, alpha: ueber } },
    { format: 'rgba16float', blend: { color: { srcFactor: 'zero', dstFactor: 'one-minus-src' }, alpha: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' } } }]);
  const dazu = { srcFactor: 'one', dstFactor: 'one' };
  const strahlPipe = pipe('Strahlen', STRAHLBILD, [{ format: 'rgba16float', blend: { color: dazu, alpha: dazu } }]);

  // Schattenkarte der Sonne: 28 m um den Blickpunkt, 80 m Tiefe (lib/bild/schatten.wgsl)
  const SCHATTEN_N = 2048, SCHATTEN_HALB = 14, SCHATTEN_TIEFE = 80;
  const schattenTex = dev.createTexture({ label: 'VFX-Karte: Schattenkarte', size: [SCHATTEN_N, SCHATTEN_N], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const schattenAnsicht = schattenTex.createView();
  const schattenU = U(64), vergleich = dev.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
  let schattenVoll = true;
  const himmelBG = dev.createBindGroup({ layout: himmelPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: himmelU } },
    { binding: 1, resource: schattenAnsicht }, { binding: 2, resource: vergleich }, { binding: 3, resource: { buffer: schattenU } }] });

  const lModul = modul(LEUCHTEN, 'Leuchten');
  const leuchtPipe = (ep, blend) => dev.createRenderPipeline({ label: 'VFX-Karte: Leuchten ' + ep, layout: 'auto', vertex: { module: lModul, entryPoint: 'vs' },
    fragment: { module: lModul, entryPoint: ep, targets: [{ format: 'rgba16float', ...(blend ? { blend } : {}) }] } });
  const lErste = leuchtPipe('erste'), lRunter = leuchtPipe('runter');
  const lHoch = leuchtPipe('hoch', { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } });
  const staerkeU = U(16);
  let stufen = [], stufenAnsicht = [], lBG = [], hBG = [];

  const textur = (format, label) => dev.createTexture({ label: 'VFX-Karte: ' + label, size: [B, H], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });

  return {
    /** Größe des gemeinsamen Bildes; bei Änderung neu anlegen */
    groesse(b, h) {
      if (b === B && h === H && hdr) return;
      for (const t of [hdr, abstand, tiefe, durch]) t?.destroy();
      B = b; H = h;
      hdr = textur('rgba16float', 'HDR'); abstand = textur('r32float', 'Abstand fest'); tiefe = textur('depth32float', 'Tiefe'); durch = textur('rgba16float', 'Strahl-Durchlass');
      hdrAnsicht = hdr.createView();
      ansicht = { abstand: abstand.createView(), tiefe: tiefe.createView(), durch: durch.createView() };
      for (const t of stufen) t.destroy();
      stufen = [];
      for (let w = b >> 1, h2 = h >> 1; stufen.length < 6 && w >= 4 && h2 >= 4; w >>= 1, h2 >>= 1) {
        stufen.push(dev.createTexture({ label: 'VFX-Karte: Leuchten', size: [w, h2], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }));
      }
      stufenAnsicht = stufen.map((t) => t.createView());
      const bg = (pipe, view) => dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }, { binding: 1, resource: sampler }] });
      lBG = stufenAnsicht.map((_, i) => bg(i ? lRunter : lErste, i ? stufenAnsicht[i - 1] : hdrAnsicht));
      hBG = stufenAnsicht.map((v) => bg(lHoch, v));
      ausBG = dev.createBindGroup({ layout: ausPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: hdrAnsicht }, { binding: 1, resource: stufenAnsicht[0] ?? hdrAnsicht },
        { binding: 2, resource: sampler }, { binding: 3, resource: { buffer: staerkeU } }] });
      strahlBG = dev.createBindGroup({ layout: strahlPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: kamU } }, { binding: 1, resource: { buffer: strahlU } },
        { binding: 2, resource: ansicht.abstand }, { binding: 3, resource: ansicht.durch }] });
    },
    /** Kamera aller festen Gegenstände, Rauchbilder und Strahlen dieses Bildes; Strahlen: [{ a, b, breite, an, farbe, hell }] */
    bildbeginn(k, strahlen) {
      anzahlSchichten = 0;
      dev.queue.writeBuffer(kamU, 0, new Float32Array([...k.auge, k.tanHalbFov, ...k.vor, 0, ...k.rechts, 0, ...k.oben, 0, B, H, performance.now() / 1000 % 1000, 1]));
      const f = new Float32Array(4 * 12 + 4), liste = strahlen.slice(0, 4);
      liste.forEach((s, i) => f.set([...s.a, s.breite, ...s.b, s.an ? 1 : 0, ...s.farbe, s.hell], i * 12));
      f[48] = liste.length;
      dev.queue.writeBuffer(strahlU, 0, f);
    },
    /** Himmel und Raster; `k` = { auge, rechts, oben, vor, tanHalbFov, aspekt } der freien Kamera */
    himmel(enc, k, licht) {
      dev.queue.writeBuffer(himmelU, 0, new Float32Array([...k.rechts, k.tanHalbFov, ...k.oben, k.aspekt, ...k.vor, B, ...k.auge, H,
        ...licht.richtung, licht.staerke, ...licht.farbe, 0, ...licht.zenit, 0, ...licht.horizont, 0]));
      const p = enc.beginRenderPass({ label: 'VFX-Karte: Himmel', colorAttachments: [{ view: hdrAnsicht, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }] });
      p.setPipeline(himmelPipe); p.setBindGroup(0, himmelBG); p.draw(3); p.end();
    },
    /** Schattenkarte füllen; läuft vor himmel(), der Boden liest sie */
    schatten(enc, richtung, blickpunkt, hatWerfer, zeichner) {
      const l = richtung, hilf = Math.abs(l[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
      const kreuz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const norm = (a) => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n); };
      const u = norm(kreuz(hilf, l)), v = kreuz(l, u), texel = 2 * SCHATTEN_HALB / SCHATTEN_N;
      // Mitte auf das Texelraster der Lichtebene runden: sonst flimmern die Ränder beim Schwenken
      const pu = blickpunkt[0] * u[0] + blickpunkt[1] * u[1] + blickpunkt[2] * u[2], pv = blickpunkt[0] * v[0] + blickpunkt[1] * v[1] + blickpunkt[2] * v[2];
      const m = blickpunkt.map((x, i) => x + u[i] * (Math.round(pu / texel) * texel - pu) + v[i] * (Math.round(pv / texel) * texel - pv));
      dev.queue.writeBuffer(schattenU, 0, new Float32Array([...m, texel, ...u.map((x) => x / SCHATTEN_HALB), 0, ...v.map((x) => x / SCHATTEN_HALB), 0, ...l.map((x) => x / SCHATTEN_TIEFE), 0]));
      if (!hatWerfer && !schattenVoll) return;          // leere Karte bleibt leer
      const p = enc.beginRenderPass({ label: 'VFX-Karte: Schatten', colorAttachments: [], depthStencilAttachment: { view: schattenAnsicht, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      if (hatWerfer) zeichner(p);
      p.end(); schattenVoll = hatWerfer;
    },
    get schattenAnsicht() { return schattenAnsicht; }, get schattenPuffer() { return schattenU; }, get vergleichSampler() { return vergleich; },
    /** Durchgang für feste Gegenstände (Farbe, Abstand, Tiefe); `zeichner` bekommt den offenen Durchgang */
    fest(enc, zeichner) {
      const p = enc.beginRenderPass({ label: 'VFX-Karte: Festkörper', colorAttachments: [
        { view: hdrAnsicht, loadOp: 'load', storeOp: 'store' },
        { view: ansicht.abstand, loadOp: 'clear', clearValue: { r: 1e9, g: 0, b: 0, a: 0 }, storeOp: 'store' }],
      depthStencilAttachment: { view: ansicht.tiefe, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      zeichner(p); p.end();
      enc.beginRenderPass({ label: 'VFX-Karte: Durchlass leeren', colorAttachments: [{ view: ansicht.durch, loadOp: 'clear', clearValue: { r: 1, g: 1, b: 1, a: 1 }, storeOp: 'store' }] }).end();
    },
    /** Bild eines Effekts über das gemeinsame Bild legen. s = { tex, anzeige?, lt?, mitte, radius, verdeckbar? } */
    einblenden(enc, s) {
      const u = (schichtU[anzahlSchichten++] ??= U(32));
      dev.queue.writeBuffer(u, 0, new Float32Array([...s.mitte, s.radius, s.lt ? 2 : s.anzeige ? 1 : 0, s.verdeckbar === false ? 0 : 1, 0, 0]));
      const bg = dev.createBindGroup({ layout: einPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: s.tex.createView() }, { binding: 1, resource: sampler },
        { binding: 2, resource: { buffer: kamU } }, { binding: 3, resource: { buffer: u } }, { binding: 4, resource: { buffer: strahlU } }, { binding: 5, resource: ansicht.abstand }] });
      const p = enc.beginRenderPass({ label: 'VFX-Karte: Effekt einblenden', colorAttachments: [{ view: hdrAnsicht, loadOp: 'load', storeOp: 'store' }, { view: ansicht.durch, loadOp: 'load', storeOp: 'store' }] });
      p.setPipeline(einPipe); p.setBindGroup(0, bg); p.draw(3); p.end();
    },
    /** Laserstrahlen nach allen Effekten */
    strahlen(enc) {
      const p = enc.beginRenderPass({ label: 'VFX-Karte: Strahlen', colorAttachments: [{ view: hdrAnsicht, loadOp: 'load', storeOp: 'store' }] });
      p.setPipeline(strahlPipe); p.setBindGroup(0, strahlBG); p.draw(3); p.end();
    },
    vergiss() { /* Bindgruppen entstehen je Bild neu */ },
    /** Filmkurve und Gamma auf die Leinwand */
    ausgeben(enc, leinwand, leuchtStaerke = 1) {
      dev.queue.writeBuffer(staerkeU, 0, new Float32Array([0.16 * leuchtStaerke, 0, 0, 0]));
      const gang = (view, pipe, bg, load) => { const g = enc.beginRenderPass({ label: 'VFX-Karte: Leuchten', colorAttachments: [{ view, loadOp: load, clearValue: { r: 0, g: 0, b: 0, a: 0 }, storeOp: 'store' }] });
        g.setPipeline(pipe); g.setBindGroup(0, bg); g.draw(3); g.end(); };
      if (leuchtStaerke > 0) {
        stufenAnsicht.forEach((view, i) => gang(view, i ? lRunter : lErste, lBG[i], 'clear'));
        for (let i = stufenAnsicht.length - 1; i > 0; i--) gang(stufenAnsicht[i - 1], lHoch, hBG[i], 'load');
      }
      const p = enc.beginRenderPass({ label: 'VFX-Karte: Ausgabe', colorAttachments: [{ view: leinwand, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }] });
      p.setPipeline(ausPipe); p.setBindGroup(0, ausBG); p.draw(3); p.end();
    },
    get breite() { return B; }, get hoehe() { return H; },
    get kameraPuffer() { return kamU; }, get hdrAnsicht() { return hdrAnsicht; }, get abstandAnsicht() { return ansicht?.abstand; },
  };
}
