// Bild: HDR → Bildschirm. Strahl als analytisches Linienintegral eines Gaußprofils (Kern + Halo), verdeckt
// durch die Szenentiefe; danach Filmkurve (wie core/bildkette.js) und Gamma 2,2.
#include "../kern/kamera.wgsl"
#include "../physik/strahl/strahl_feld.wgsl"

@group(0) @binding(0) var<uniform> C: Kamera;
@group(0) @binding(1) var hdr: texture_2d<f32>;
@group(0) @binding(2) var tiefe: texture_2d<f32>;
@group(0) @binding(3) var<uniform> S: Strahl;
@group(0) @binding(4) var<storage, read> Tr: Treffer;
@group(0) @binding(5) var vol: texture_2d<f32>;    // (L, T) des Volumens, evtl. kleinere Auflösung
@group(0) @binding(6) var volz: texture_2d<f32>;   // Szenentiefe, mit der das Volumen gerechnet wurde

// kleinster Abstand Sichtstrahl ↔ Strecke a→b: (Abstand, t auf Sichtstrahl, s ∈ [0,1] auf Strecke)
fn strecke(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let u = b - a; let w = a - ro;
  let uu = dot(u, u); let ud = dot(u, rd); let uw = dot(u, w); let dw = dot(rd, w);
  let den = max(uu - ud * ud, 1e-9);
  let s = clamp((ud * dw - uw) / den, 0.0, 1.0);
  let t = max(dot(a + s * u - ro, rd), 0.0);
  return vec3f(length(ro + t * rd - (a + s * u)), t, s);
}

// Filmkurve je Kanal: erweiterte Reinhard-Kurve y = x(1 + x/w²)/(1 + x) mit Weißpunkt w = 4
// (Reinhard, Stark, Shirley, Ferwerda 2002, „Photographic Tone Reproduction for Digital Images“, selbst umgesetzt)
const FILM_W2: f32 = 16.0;
fn film(x: vec3f) -> vec3f {
  let v = max(x, vec3f(0.0));
  return clamp(v * (1.0 + v / FILM_W2) / (1.0 + v), vec3f(0.0), vec3f(1.0));
}

fn komponiere(i: VollbildAus) -> vec4f {
  let p = vec2i(i.pos.xy);
  var a0 = textureLoad(hdr, p, 0).a;
  var c = textureLoad(hdr, p, 0).rgb;
  let z = textureLoad(tiefe, p, 0).r;
  // Volumen: kantenerhaltend (tiefengewichtet bilinear) auf Bildauflösung hochrechnen
  {
    let vs = vec2f(textureDimensions(vol));
    let fs = vec2f(textureDimensions(hdr));
    let q = (vec2f(p) + 0.5) / fs * vs - 0.5;
    let q0 = vec2i(floor(q));
    let f = q - floor(q);
    var lt = vec4f(0.0);
    var ws = 0.0;
    for (var k = 0; k < 4; k++) {
      let o = vec2i(k & 1, k >> 1);
      let c2 = clamp(q0 + o, vec2i(0), vec2i(vs) - 1);
      let bw = select(1.0 - f.x, f.x, o.x == 1) * select(1.0 - f.y, f.y, o.y == 1);
      let zi = textureLoad(volz, c2, 0).r;
      let w = bw / (0.02 + abs(z - zi) / (0.03 * min(z, zi) + 0.02));
      lt += w * textureLoad(vol, c2, 0);
      ws += w;
    }
    lt /= max(ws, 1e-6);
    c = c * lt.a + lt.rgb;
    a0 = 1.0 - (1.0 - a0) * lt.a;   // Deckung: Szene oder Volumen
  }
  if (S.quelle.w > 0.5) {
    let ro = C.pos.xyz;
    let rd = blick(C, i.uv);
    let e = strecke(ro, rd, S.quelle.xyz, Tr.pos.xyz);
    if (e.y < z) {
      let w = strahl_radius(S, e.z * Tr.pos.w);
      let puls = 0.85 + 0.15 * sin(e.z * Tr.pos.w * 40.0 - S.form.w * 60.0);
      let kern = exp(-e.x * e.x / (w * w * 0.25));
      let halo = exp(-e.x / (w * 2.5)) * 0.06;
      let dazu = S.farbe.rgb * S.farbe.w * puls * halo + vec3f(1.0) * S.farbe.w * kern * 1.5;
      c += dazu;
      a0 = max(a0, clamp(max(dazu.r, max(dazu.g, dazu.b)), 0.0, 1.0));
    }
  }
  return vec4f(pow(film(c * C.aufl.w), vec3f(1.0 / 2.2)), a0);
}

@fragment fn zeigen(i: VollbildAus) -> @location(0) vec4f {
  return vec4f(komponiere(i).rgb, 1.0);
}

// Eingebettet in die Welt: premultipliziertes RGBA (Deckung aus Szene, Volumen und Strahl) und Abstand entlang des Sichtstrahls
struct KopfAus { @location(0) farbe: vec4f, @location(1) tiefe: vec4f };
@fragment fn zeigen_kopflos(i: VollbildAus) -> KopfAus {
  let k = komponiere(i);
  var o: KopfAus;
  // Die Farbe enthält schon Szene und Streulicht (Glut leuchtet additiv); die Deckung sagt, wie viel von der Welt dahinter verschwindet:
  // Ergebnis = Welt · (1 − a) + Farbe
  o.farbe = vec4f(k.rgb, k.a);
  o.tiefe = vec4f(textureLoad(tiefe, vec2i(i.pos.xy), 0).r, 0.0, 0.0, 0.0);
  return o;
}
