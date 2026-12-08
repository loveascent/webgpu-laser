// Objekt: Betonwand als Abstandsfeld (Quader, Inigo Quilez, "3D distance functions": sdBox). R = halbe Breite (entlang z; duenn entlang x, Front zum Laser).
fn form_sdf(p: vec3f, R: f32) -> f32 {
  let q = abs(p) - vec3f(R * 0.12, R * 0.9, R);
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}
