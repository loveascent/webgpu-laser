// Gas-Löser, Schritt 4: Druckprojektion (Helmholtz-Hodge), Chorin 1968 / Stam 1999 „Stable Fluids“.
//   ∇²p = ∇·u* − D,   uⁿ⁺¹ = u* − ∇p     (dt und ρ in p eingerechnet)
// D = Ausdehnung des Gases beim Erwärmen. Niedrig-Mach-Näherung, ideales Gas, isobar:
//   ∇·u = (1/T) · DT/Dt   → frisch erhitztes Gas drückt nach außen (der „Puff“ beim Einschlag).
// Festkörper: undurchlässig (Normalanteil = 0, Nachbardruck = eigener Druck), Gitterrand offen (p = 0).
#include "gas_gemeinsam.wgsl"

@group(0) @binding(0) var<uniform> P: GasP;
@group(0) @binding(1) var vel: texture_3d<f32>;
@group(0) @binding(2) var rand: texture_3d<f32>;
@group(0) @binding(3) var skal: texture_3d<f32>;
@group(0) @binding(4) var quell_s: texture_3d<f32>;
@group(0) @binding(5) var druck: texture_3d<f32>;
@group(0) @binding(6) var div_aus: texture_storage_3d<r32float, write>;
@group(0) @binding(7) var vel_aus: texture_storage_3d<rgba16float, write>;

fn fest(c: vec3i) -> bool { return textureLoad(rand, c, 0).r < 0.0; }
fn drin(c: vec3i) -> bool { return all(c >= vec3i(0)) && all(c < vec3i(P.n.xyz)); }

// Nachbargeschwindigkeit: Wand = 0, außerhalb = eigene (offener Rand, kein Gradient)
fn u_nb(c: vec3i, eigen: vec3f) -> vec3f {
  if (!drin(c)) { return eigen; }
  if (fest(c)) { return vec3f(0.0); }
  return textureLoad(vel, c, 0).xyz;
}

@compute @workgroup_size(4, 4, 4)
fn divergenz(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let c = vec3i(id);
  if (fest(c)) { textureStore(div_aus, c, vec4f(0.0)); return; }
  let u = textureLoad(vel, c, 0).xyz;
  let d = 0.5 * (u_nb(c + vec3i(1, 0, 0), u).x - u_nb(c - vec3i(1, 0, 0), u).x
               + u_nb(c + vec3i(0, 1, 0), u).y - u_nb(c - vec3i(0, 1, 0), u).y
               + u_nb(c + vec3i(0, 0, 1), u).z - u_nb(c - vec3i(0, 0, 1), u).z);
  let T = max(textureLoad(skal, c, 0).g, 3.0);
  // Ausdehnung durch Erwärmen: nur die Erwärmung, die bis T_max überhaupt möglich ist (sonst bliebe die Rate bei Heizraten von 1e7 K/s unbegrenzt)
  let rate = min(max(sauber(textureLoad(quell_s, c, 0).g, 1e9), 0.0), max(P.phase2.z - T, 0.0) / P.zeit.x);
  let ausdehnung = P.phase2.y * rate / T;
  textureStore(div_aus, c, vec4f(sauber(d - ausdehnung, 1e5)));
}

fn p_nb(c: vec3i, eigen: f32) -> f32 {
  if (!drin(c)) { return 0.0; }
  if (fest(c)) { return eigen; }
  return textureLoad(druck, c, 0).r;
}

@compute @workgroup_size(4, 4, 4)
fn projektion(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= P.n.xyz)) { return; }
  let c = vec3i(id);
  if (fest(c)) { textureStore(vel_aus, c, vec4f(0.0)); return; }
  let p0 = textureLoad(druck, c, 0).r;
  let g = 0.5 * vec3f(p_nb(c + vec3i(1, 0, 0), p0) - p_nb(c - vec3i(1, 0, 0), p0),
                      p_nb(c + vec3i(0, 1, 0), p0) - p_nb(c - vec3i(0, 1, 0), p0),
                      p_nb(c + vec3i(0, 0, 1), p0) - p_nb(c - vec3i(0, 0, 1), p0));
  var u = textureLoad(vel, c, 0).xyz - sauber3(g, 1e5);
  // Undurchlässige Wand: keine Komponente in eine feste Nachbarzelle hinein
  for (var k = 0; k < 3; k++) {
    var d = vec3i(0); d[k] = 1;
    if (drin(c + d) && fest(c + d)) { u[k] = min(u[k], 0.0); }
    if (drin(c - d) && fest(c - d)) { u[k] = max(u[k], 0.0); }
  }
  // Geschwindigkeitsgrenze in Welteinheiten je Sekunde (nicht an Zeitschritt oder Auflösung gekoppelt)
  let vmax = P.phase2.w / P.zeit.y;
  u = sauber3(u, 6e4);
  let l = length(u);
  if (l > vmax) { u *= vmax / l; }
  textureStore(vel_aus, c, vec4f(u, 0.0));
}
