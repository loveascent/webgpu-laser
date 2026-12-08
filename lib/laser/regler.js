// Regler: [Schlüssel, Name, min, max, Start, Formel, log-Skala]
export const REGLER = {
  Strahl: [
    ['P', 'Leistung P [W]', 1e3, 1e9, 1e6, 'I₀ = 2P / (π w₀²)', true],
    ['w0', 'Strahltaille w₀ [m]', 0.003, 0.05, 0.01, 'w(z) = w₀ √(1 + ((z−z_T)/z_R)²)'],
    ['lambda', 'Wellenlänge λ [nm]', 380, 780, 600, 'Farbe = CIE x̄ȳz̄(λ) → sRGB, Helligkeit ∝ V(λ)'],
    ['M2', 'Strahlqualität M²', 1, 20000, 175, 'z_R = π w₀² / (M² λ)', true],
    ['fokus', 'Fokus (Anteil Abstand)', 0, 1.5, 1, 'z_T = Anteil · Abstand zum Ziel'],
    ['dunst', 'Dunst σ_Luft [1/m]', 1e-5, 0.1, 2e-3, 'L = σ/(4π) ∫ I dt · 683 · V(λ)', true],
    ['schwenk', 'Schwenk-Tempo', 0, 2, 0.5, 'Lissajous x = a sin(ωt), y = b sin(1.7ωt)'],
  ],
  Material: [
    ['A', 'Absorptionsgrad A (Schnittfuge)', 0.05, 1, 0.999, 'q = A · I · cos θ; Rest (1−A) streut zurück'],
    ['Tv', 'Verdampfung T_v [K]', 1500, 5000, 3000, 'Δd = c δ (T − T_v) / L'],
    ['Lv', 'Verdampfungswärme L [MJ/kg]', 1, 20, 5, 'Abtrag ∝ 1/L'],
    ['bohr', 'Bohrtempo-Grenze [m/s]', 0.2, 12, 4, 'n = ⌈v·dt/h⌉ Teilschritte: Bohrtempo unabhängig von Bildrate und Auflösung', true],
    ['delta', 'Heizschicht δ [mm]', 0.02, 10, 1, 'dT/dt = q / (ρ c δ)', true],
    ['alpha', 'Temperaturleitfähigkeit α [m²/s]', 1e-7, 1e-3, 1e-6, '∂T/∂t = α ∇²T', true],
    ['eps', 'Emissionsgrad ε', 0, 1, 0.9, '−ε σ (T⁴ − T_u⁴) / (ρ c d)'],
    ['haut', 'Abkühlhaut d [mm]', 0.02, 5, 0.5, 'abstrahlende Hautdicke d: dT/dt = −ε σ (T⁴ − T_u⁴) / (ρ c d)', true],
  ],
  Rauch: [
    ['wirbel', 'Wirbelverstärkung ε', 0, 1.5, 0.45, 'f = ε h (N × ω)'],
    ['dampf', 'Dampf je Abtrag (Ausdehnung)', 1, 2000, 80, 'Clausius-Clapeyron: q_s = q₀ e^(L/R_v (1/T₀ − 1/T))', true],
    ['staub', 'Staub je Abtrag', 1, 2000, 30, 'Auftrieb: a = g[(1 − T_a/T) − α ρ]', true],
    ['jet', 'Ausströmen [m/s]', 0, 5, 0.8, 'Dampfstrahl entlang der Flächennormale'],
    ['albedo', 'Rauch-Albedo ϖ', 0.05, 0.95, 0.35, 'σ_s = ϖ σ_t,  σ_a = (1 − ϖ) σ_t'],
    ['mischen', 'Durchmischung k [1/s]', 0, 6, 1.5, 'Einmischen kalter Luft: dT/dt = −k (T − T_a)'],
    ['kuehl', 'Gas-Abstrahlung', 0, 0.3, 0.02, 'dT/dt = −k (T⁴ − T_a⁴)'],
  ],
  Bild: [
    ['gluehen', 'Glut-Belichtung', 0.1, 10, 1, 'L = ε B(T),  B = 2hc²/λ⁵ / (e^(hc/λkT) − 1)', true],
    ['sonne', 'Sonnenlicht', 0, 3, 0.9, 'Henyey-Greenstein p(θ), Oktaven-Mehrfachstreuung'],
    ['belichtung', 'Belichtung', 0.05, 4, 1, 'Kanal-Überlauf → Weiß, dann ACES', true],
  ],
};

/** Startwerte aller Regler als { Schlüssel: Wert } (für die eingebettete Szene, die keine Regler zeigt) */
export const REGLER_START = Object.fromEntries(Object.values(REGLER).flat().map(([k, , , , start]) => [k, start]));
