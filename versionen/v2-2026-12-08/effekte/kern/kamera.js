// Kern: Umlaufkamera um einen Zielpunkt. Ziehen = drehen, Rad = Abstand. Liefert Position und Basis.
import { v3 } from './mathe.js';

export function kameraStarten(canvas, start = {}) {
  const k = { ziel: [0, 0, 0], yaw: 0.6, pitch: 0.25, abstand: 12, fov: 0.9, ...start };
  k.zielSoll = [...k.ziel]; k.abstandSoll = k.abstand;
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    k.yaw -= (e.clientX - drag[0]) * 0.005;
    k.pitch = Math.max(-1.45, Math.min(1.45, k.pitch + (e.clientY - drag[1]) * 0.005));
    drag = [e.clientX, e.clientY];
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); k.abstandSoll *= Math.exp(e.deltaY * 0.001); }, { passive: false });

  // weiches Nachführen (exponentiell, bildratenunabhängig)
  k.schritt = (dt) => {
    const a = 1 - Math.exp(-dt * 4);
    k.ziel = v3.mix(k.ziel, k.zielSoll, a);
    k.abstand += (k.abstandSoll - k.abstand) * a;
  };
  k.daten = () => {
    const cp = Math.cos(k.pitch), d = [Math.sin(k.yaw) * cp, Math.sin(k.pitch), Math.cos(k.yaw) * cp];
    const pos = v3.add(k.ziel, v3.mul(d, k.abstand));
    const vor = v3.mul(d, -1), rechts = v3.norm(v3.cross(vor, [0, 1, 0])), oben = v3.cross(rechts, vor);
    return { pos, vor, rechts, oben, fov: k.fov };
  };
  return k;
}
