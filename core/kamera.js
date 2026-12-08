// Orbit-Kamera mit der Steuerung des Sonnensystems (procedural-planets): Ziehen = drehen (0,005 rad/px, Neigung ±1,45),
// Rad = Abstand (exp(Δ·0,0012)); rechte Taste = Ziel verschieben; W A S D / Q E fahren das Ziel; F / Doppelklick = zentrieren.
// Zentrieren BINDET die Kamera an den Effekt: das Ziel = Ort des Effekts + Rest, der Rest klingt weich ab (so bleibt auch ein
// geworfener Effekt ohne wachsenden Rückstand im Bild). Drehen und Zoomen behalten die Bindung, Verschieben und W A S D lösen sie.
export class OrbitKamera {
  constructor() {
    this.ziel = [0, 1.5, 0]; this.gier = 0.5; this.neigung = 0.28; this.abstand = 16; this.fov = 55; this.stand = '';
    this.folgt = null;          // gebundene Instanz
    this.rest = [0, 0, 0];      // Ziel − Ort der Instanz, geht gegen 0
    this.flug = null;           // Abstand, auf den noch gezoomt wird (null: Abstand frei)
    this.haelt = false;         // Folgen pausiert, solange mit der Maus an etwas gezogen wird
    this.beiBindung = null;     // Rückruf, wenn sich die Bindung ändert
  }
  get vor() { const c = Math.cos(this.neigung); return [-Math.sin(this.gier) * c, -Math.sin(this.neigung), -Math.cos(this.gier) * c]; }
  get rechts() { return [Math.cos(this.gier), 0, -Math.sin(this.gier)]; }
  get oben() { const v = this.vor, r = this.rechts; return [r[1] * v[2] - r[2] * v[1], r[2] * v[0] - r[0] * v[2], r[0] * v[1] - r[1] * v[0]]; }
  get pos() { const v = this.vor; return this.ziel.map((z, i) => z - v[i] * this.abstand); }
  get tanHalbFov() { return Math.tan(this.fov * Math.PI / 360); }
  drehe(dx, dy) { this.gier -= dx * 0.005; this.neigung = Math.max(-1.45, Math.min(1.45, this.neigung + dy * 0.005)); this.nichtUnterBoden(); }
  zoom(delta) { this.flug = null; this.abstand = Math.max(0.05, Math.min(60000, this.abstand * Math.exp(delta * 0.0012))); this.nichtUnterBoden(); }   // 5 cm (Teetasse) bis 60 km (Vulkan, Pilzwolke)
  schiebe(dx, dy) {
    if (!dx && !dy) return;
    this.loese(); const r = this.rechts, o = this.oben, s = this.abstand * 0.0016;
    for (let i = 0; i < 3; i++) this.ziel[i] += (-r[i] * dx + o[i] * dy) * s;
    this.ziel[1] = Math.max(0, this.ziel[1]); this.nichtUnterBoden();
  }
  nichtUnterBoden() {
    const min = Math.asin(Math.max(-1, Math.min(1, (Math.min(0.25, this.abstand * 0.2) - this.ziel[1]) / this.abstand)));
    if (this.neigung < min) this.neigung = Math.min(1.45, min);
  }
  /** Abstand, bei dem der Effekt gut ins Bild passt; große Rechengebiete (inst.halb) nach ihrer Box, schmale Fenster weiter weg */
  passenderAbstand(inst, aspekt = 1) {
    const d = Math.max(inst.radius * 4.2, inst.halb ? Math.hypot(...inst.halb) * 2.3 : 0);
    return Math.max(0.12, Math.min(60000, d / Math.min(1, aspekt || 1)));
  }
  zentriere(inst, aspekt) {
    const neu = this.folgt !== inst;
    this.folgt = inst; this.rest = this.ziel.map((z, i) => z - inst.pos[i]); this.flug = this.passenderAbstand(inst, aspekt);
    if (neu) this.beiBindung?.();
  }
  loese() {
    this.flug = null;
    if (!this.folgt) return;
    this.folgt = null; this.beiBindung?.();
  }
  /** Folgen anhalten bzw. wieder aufnehmen; beim Wiederaufnehmen zieht die Kamera vom jetzigen Ziel aus weich nach */
  halte(an) {
    if (!an && this.haelt && this.folgt) this.rest = this.ziel.map((z, i) => z - this.folgt.pos[i]);
    this.haelt = an;
  }
  bewege(tasten, dt) {
    const a = (tasten.has('w') ? 1 : 0) - (tasten.has('s') ? 1 : 0), s = (tasten.has('d') ? 1 : 0) - (tasten.has('a') ? 1 : 0), h = (tasten.has('e') ? 1 : 0) - (tasten.has('q') ? 1 : 0);
    if (a || s || h) {
      this.loese(); const v = this.vor, l = Math.hypot(v[0], v[2]) || 1, r = this.rechts, t = this.abstand * 0.8 * dt;
      this.ziel[0] += (v[0] / l * a + r[0] * s) * t; this.ziel[2] += (v[2] / l * a + r[2] * s) * t; this.ziel[1] = Math.max(0, this.ziel[1] + h * t);
    }
    if (!this.folgt || this.haelt) return;
    const bleibt = Math.exp(-dt * 5), p = this.folgt.pos;
    for (let i = 0; i < 3; i++) {
      this.rest[i] *= bleibt; if (Math.abs(this.rest[i]) < 0.002) this.rest[i] = 0;
      this.ziel[i] = p[i] + this.rest[i];
    }
    if (this.flug !== null) {
      this.abstand += (this.flug - this.abstand) * (1 - bleibt);
      if (Math.abs(this.abstand - this.flug) < 0.02) { this.abstand = this.flug; this.flug = null; }
    }
    this.nichtUnterBoden();
  }
  /** true, wenn sich seit dem letzten Aufruf etwas geändert hat */
  geaendert() { const s = [...this.ziel, this.gier, this.neigung, this.abstand].map((x) => x.toFixed(4)).join(); const g = s !== this.stand; this.stand = s; return g; }
  /** Strahl durch einen Bildpunkt (nx, ny in −1…1, y nach oben) */
  strahl(nx, ny, aspekt) {
    const v = this.vor, r = this.rechts, o = this.oben, t = this.tanHalbFov;
    const d = [0, 1, 2].map((k) => v[k] + r[k] * nx * t * aspekt + o[k] * ny * t), l = Math.hypot(...d);
    return d.map((x) => x / l);
  }
  /** Weltpunkt → [x, y, Tiefe] in CSS-Pixeln, oder null hinter der Kamera */
  projiziere(p, w, h) {
    const e = this.pos, d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]], dot = (a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
    const z = dot(this.vor); if (z < 0.1) return null;
    const t = this.tanHalbFov;
    return [(dot(this.rechts) / (z * t * (w / h)) + 1) * w / 2, (1 - dot(this.oben) / (z * t)) * h / 2, z];
  }
}
