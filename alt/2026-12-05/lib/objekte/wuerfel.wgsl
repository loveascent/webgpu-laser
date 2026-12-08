// Objekt: Wuerfel als Abstandsfeld (Quader, Inigo Quilez, "3D distance functions": sdBox). R = halbe Kante.
fn form_sdf(p: vec3f, R: f32) -> f32 {
  let q = abs(p) - vec3f(R);
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}
