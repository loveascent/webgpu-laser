// Gas-Löser: gemeinsame Definitionen.
// Gitter: zellzentriert, Geschwindigkeit in Zellen/s im Gitter-eigenen Achsensystem.
// Skalarfeld skal: r = Kondensat (Rauch/Wolke, sichtbar), g = Temperatur T [K],
//                  b = Dampf (kondensierbar, unsichtbar), a = Staub (inert, sichtbar).
// Quellen: Jemand anderes (Kopplung) schreibt Rate-Texturen; der Löser kennt weder Strahl noch Körper.

struct GasP {
  n: vec4u,          // nx, ny, nz, -
  zeit: vec4f,       // dt [s], h [Welt/Zelle], t [s], -
  schwere: vec4f,    // Schwerezentrum (Zellen), g an r0 [Zellen/s²]
  schwere2: vec4f,   // r0 [Zellen], Modus (0 konstant, 1 radial), -, -
  oben: vec4f,       // Richtung „oben“ für Modus 0
  umgebung: vec4f,   // T0 [K] auf Höhe 0, Γ_umg [K/Zelle], Γ_ad [K/Zelle], α (Staub-/Kondensatgewicht)
  wirbel: vec4f,     // ε Wirbelverstärkung, Newton-Kühlung [1/s], Strahlungskühlung [1/(s·K³)], Wand-Wärmeübergang [1/s]
  zerfall: vec4f,    // Zerfall [1/s]: Kondensat, Staub, Dampf, Schwamm am Rand [1/s]
  phase: vec4f,      // Clausius-Clapeyron: T_ref [K], L/R_v [K], q_ref, τ [s]
  phase2: vec4f,     // Latentwärme [K je Einheit], Expansion (1 = ideales Gas), T_max [K], v_max [Welt/s]
  abk: vec4f,        // lineare Abkühlung [K/s] (Niagara „Temperature Dissipation“, Subtraktionsanteil), -, -, -
};

fn idx_ok(p: vec3i, n: vec3u) -> bool {
  return all(p >= vec3i(0)) && all(p < vec3i(n));
}

// Höhe über „Grund“ in Zellen und Aufwärtsrichtung an Position p (Zellkoordinaten, Zellmitte = i + 0.5)
fn oben_bei(P: GasP, p: vec3f) -> vec4f {
  if (P.schwere2.y > 0.5) {
    let d = p - P.schwere.xyz;
    let r = max(length(d), 1e-3);
    return vec4f(d / r, r - P.schwere2.x);
  }
  return vec4f(P.oben.xyz, dot(p, P.oben.xyz));
}

// Schwere-Betrag: g(r) = g0 (r0/r)² (radial) bzw. konstant
fn g_bei(P: GasP, hoehe: f32) -> f32 {
  if (P.schwere2.y > 0.5) {
    let r = max(P.schwere2.x + hoehe, 1.0);
    let s = P.schwere2.x / r;
    return P.schwere.w * s * s;
  }
  return P.schwere.w;
}

// Umgebungstemperatur der geschichteten Atmosphäre: T_a(z) = T0 − Γ_umg z (nicht unter 3 K)
fn T_umgebung(P: GasP, hoehe: f32) -> f32 {
  return max(P.umgebung.x - P.umgebung.y * hoehe, 3.0);
}

// Sättigungsdampfmenge nach Clausius-Clapeyron: q_s(T) = q_ref · exp(L/R_v · (1/T_ref − 1/T))
fn q_saettigung(P: GasP, T: f32) -> f32 {
  return P.phase.z * exp(clamp(P.phase.y * (1.0 / P.phase.x - 1.0 / max(T, 1.0)), -60.0, 30.0));
}

// ---- Schutz gegen Überläufe -------------------------------------------------------------------------------------------
// NaN/Inf werden über das Bitmuster erkannt (Vergleiche mit NaN sind in WGSL nicht verlässlich). Jedes Gas-Feld wird vor dem
// Speichern gesäubert: nicht endlich → 0, sonst begrenzt. So kann sich ein einzelner Ausreißer nie über das Gitter ausbreiten.
fn endlich(x: f32) -> bool { return (bitcast<u32>(x) & 0x7f800000u) != 0x7f800000u; }
fn sauber(x: f32, lim: f32) -> f32 { return select(0.0, clamp(x, -lim, lim), endlich(x)); }
fn sauber3(v: vec3f, lim: f32) -> vec3f { return vec3f(sauber(v.x, lim), sauber(v.y, lim), sauber(v.z, lim)); }
fn sauber4(v: vec4f, lim: f32) -> vec4f { return vec4f(sauber(v.x, lim), sauber(v.y, lim), sauber(v.z, lim), sauber(v.w, lim)); }
