// Gas-Löser, Schritt 1: Quellen, Wärmeübergang an festen Wänden, Phasenwechsel, Abkühlung, Zerfall.
#include "gas_gemeinsam.wgsl"

@group(0) @binding(0) var<uniform> P: GasP;
@group(0) @binding(1) var skal_ein: texture_3d<f32>;
@group(0) @binding(2) var vel_ein: texture_3d<f32>;
@group(0) @binding(3) var quell_s: texture_3d<f32>;   // Raten/s: Kondensat, Wärme [K/s], Dampf, Staub
@group(0) @binding(4) var quell_v: texture_3d<f32>;   // Beschleunigung [Zellen/s²]
@group(0) @binding(5) var rand: texture_3d<f32>;      // r = Abstand zur Wand [Zellen] (<0 = fest), g = Wandtemperatur [K]
@group(0) @binding(6) var skal_aus: texture_storage_3d<rgba16float, write>;
@group(0) @binding(7) var vel_aus: texture_storage_3d<rgba16float, write>;

@compute @workgroup_size(4, 4, 4)
fn quellen(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let c = vec3i(id);
  let dt = P.zeit.x;
  var s = textureLoad(skal_ein, c, 0);
  var u = textureLoad(vel_ein, c, 0).xyz;
  let w = textureLoad(rand, c, 0);
  let p = vec3f(id) + 0.5;
  let ob = oben_bei(P, p);
  let Ta = T_umgebung(P, ob.w);

  // Im Festkörper: kein Gas, Temperatur = Wand, ruhend
  if (w.r < 0.0) {
    textureStore(skal_aus, c, vec4f(0.0, w.g, 0.0, 0.0));
    textureStore(vel_aus, c, vec4f(0.0));
    return;
  }

  // Quellen (explizit, nicht negativ)
  let q = textureLoad(quell_s, c, 0);
  s = max(s + dt * sauber4(q, 1e7), vec4f(0.0));
  u += dt * sauber3(textureLoad(quell_v, c, 0).xyz, 1e6);

  // Wärmeübergang an der Wand (Newton): dT/dt = k_w (T_wand − T), nur in der ersten Zellschicht
  let nahe = clamp(1.5 - w.r, 0.0, 1.0);
  s.g += (w.g - s.g) * (1.0 - exp(-P.wirbel.w * nahe * dt));

  // Adiabatische Abkühlung beim Steigen: dT/dt = −Γ_ad · w_auf
  s.g -= P.umgebung.z * dot(u, ob.xyz) * dt;

  // Phasenwechsel zur Sättigung nach Clausius-Clapeyron, Relaxationszeit τ.
  // m > 0: Dampf kondensiert (setzt Latentwärme frei), m < 0: Kondensat verdampft (kühlt).
  let qs = q_saettigung(P, s.g);
  let m = clamp((s.b - qs) * (1.0 - exp(-dt / P.phase.w)), -s.r, s.b);
  s.b -= m;
  s.r += m;
  s.g += m * P.phase2.x;

  // Abkühlung Richtung Umgebung: Newton (exakt) + Strahlung εσ(T⁴ − T_a⁴) (explizit, nicht unter T_a)
  s.g = Ta + (s.g - Ta) * exp(-P.wirbel.y * dt);
  let T4 = s.g * s.g * s.g * s.g - Ta * Ta * Ta * Ta;
  let dT = P.wirbel.z * T4 * 1e-9 * dt;
  s.g = select(min(s.g, max(s.g - dT, Ta)), max(s.g, min(s.g - dT, Ta)), s.g < Ta);
  // Lineare Abkühlung (zweiter Anteil neben der prozentualen: T ← T − dt·k, nicht unter Ta; 0 = aus): lässt die Flammenspitze scharf enden
  s.g = select(s.g, max(s.g - P.abk.x * dt, Ta), s.g > Ta);
  s.g = clamp(s.g, 3.0, P.phase2.z);

  // Schwamm am offenen Rand: Rauch und Dampf klingen in den äußeren 20 % des Gitters aus (kein harter Block am Gitterrand,
  // ein Wellenreflexionsfilter in der Art der „absorbing layer“ numerischer Strömungsrechnung)
  let nn = vec3f(P.n.xyz);
  let dr = min(min(min(p.x, nn.x - p.x), min(p.y, nn.y - p.y)), min(p.z, nn.z - p.z));
  let sw = P.zerfall.w * (1.0 - smoothstep(0.0, 0.2 * min(nn.x, min(nn.y, nn.z)), dr));
  s.r *= exp(-sw * dt); s.a *= exp(-sw * dt); s.b *= exp(-sw * dt);

  // Zerfall (Ausregnen, Verdünnung unterhalb der Gitterauflösung)
  s.r *= exp(-P.zerfall.x * dt);
  s.a *= exp(-P.zerfall.y * dt);
  s.b *= exp(-P.zerfall.z * dt);

  // Begrenzung: Mengen nach oben (fp16 fasst bis 65504), Temperatur ≤ T_max
  s = vec4f(clamp(sauber(s.r, 1e4), 0.0, 1e3), clamp(sauber(s.g, 1e4), 3.0, P.phase2.z), clamp(sauber(s.b, 1e4), 0.0, 1e3), clamp(sauber(s.a, 1e4), 0.0, 1e3));
  textureStore(skal_aus, c, s);
  textureStore(vel_aus, c, vec4f(sauber3(u, 6e4), 0.0));
}
