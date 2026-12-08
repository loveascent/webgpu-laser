// Regler-Werte → Uniform-Daten. Stoffwerte Beton: ρ = 2300 kg/m³, c = 1000 J/(kg·K).
export const RHO = 2300, CP = 1000, SIGMA_SB = 5.670374e-8;

// Energiebilanz der Heizschicht δ:  1/(ρ c δ) [K·m²/J],  Abtrag c δ / L [m/K],  Strahlung ε σ / (ρ c δ)
export function materialWerte(R) {
  const delta = R.delta * 1e-3;
  const heizung = 1 / (RHO * CP * delta);
  return { heizung, abtrag: CP * delta / (R.Lv * 1e6), strahlung: R.eps * SIGMA_SB * heizung * 1e9 };
}

// z_R = π w₀² / (M² λ)
export const rayleigh = (R) => Math.PI * R.w0 * R.w0 / (R.M2 * R.lambda * 1e-9);

export function laserDaten(R, quelle, dir, abstand, an, zeit) {
  return new Float32Array([...quelle, an ? 1 : 0, ...dir, R.P, R.w0, rayleigh(R), R.fokus * abstand, zeit,
    0, 0, 0, R.lambda, R.dunst, 1 - R.A, abstand, 0]);
}

export function kopplungDaten(R) {
  return new Float32Array([R.dampf, R.staub, R.jet, 0.35, 0.03, R.Tv, 0.2, 0]);
}

export function bildDaten(R, Q, sonne = [-0.45, 0.72, 0.53]) {
  const l = Math.hypot(...sonne), s = sonne.map((x) => x / l), a = R.albedo;
  return new Float32Array([...s, R.sonne, a, a * 0.95, a * 0.9, 40, a * 0.85, a * 0.68, a * 0.5, 50,
    3, 2.8e-5 * R.gluehen, 0.5, 0.08 * R.sonne, 14, Q.schritt, 0, R.belichtung]);
}

// Farbe einer Spektrallinie λ wie licht/spektral.wgsl (Wyman-Sloan-Shirley-Fit, abgeschnitten, Leuchtdichte ȳ(λ))
export function linieRGB(l) {
  const k = (mu, s1, s2) => { const t = (l - mu) / (l < mu ? s1 : s2); return Math.exp(-0.5 * t * t); };
  const x = 1.056 * k(599.8, 37.9, 31.0) + 0.362 * k(442.0, 16.0, 26.7) - 0.065 * k(501.1, 20.4, 26.2);
  const y = 0.821 * k(568.8, 46.9, 40.5) + 0.286 * k(530.9, 16.3, 31.1);
  const z = 1.217 * k(437.0, 11.8, 36.0) + 0.681 * k(459.0, 26.0, 13.8);
  const c = [3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.2040 * y + 1.0570 * z].map((v) => Math.max(v, 0));
  const Y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map((v) => v * y / Math.max(Y, 1e-6));
}
