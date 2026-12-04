import { FACE_OVAL, N_LANDMARKS } from '../src/mesh';

/** PRNG determinístico para os testes. */
export function rng(seed = 1): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/**
 * Rosto sintético de 478 pontos em coordenadas canônicas (olhos em x=±0.5, distância 1),
 * transformado por rotação, escala (px por distância entre olhos) e translação.
 */
export function makeFace(cx: number, cy: number, s: number, angle = 0, seed = 7): Float32Array {
  const r = rng(seed);
  const canon = new Float32Array(N_LANDMARKS * 2);
  for (let i = 0; i < N_LANDMARKS; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r());
    canon[i * 2] = Math.cos(a) * d * 1.1;
    canon[i * 2 + 1] = 0.4 + Math.sin(a) * d * 1.5;
  }
  const set = (i: number, x: number, y: number) => ((canon[i * 2] = x), (canon[i * 2 + 1] = y));
  set(33, -0.75, 0); set(133, -0.25, 0); set(362, 0.25, 0); set(263, 0.75, 0);
  FACE_OVAL.forEach((idx, k) => {
    const a = (k / FACE_OVAL.length) * Math.PI * 2 - Math.PI / 2;
    set(idx, Math.cos(a) * 1.3, 0.4 + Math.sin(a) * 1.7);
  });
  const c = Math.cos(angle), sn = Math.sin(angle);
  const out = new Float32Array(N_LANDMARKS * 3);
  for (let i = 0; i < N_LANDMARKS; i++) {
    const x = canon[i * 2], y = canon[i * 2 + 1];
    out[i * 3] = cx + (x * c - y * sn) * s;
    out[i * 3 + 1] = cy + (x * sn + y * c) * s;
    out[i * 3 + 2] = 0;
  }
  return out;
}

/** Mão sintética de 21 pontos com razão de pinça controlada. */
export function makeHand(x: number, y: number, size: number, ratio: number): Float32Array {
  const h = new Float32Array(21 * 3);
  const set = (i: number, px: number, py: number) => ((h[i * 3] = px), (h[i * 3 + 1] = py));
  for (let i = 0; i < 21; i++) set(i, x, y - size * 0.5);
  set(0, x, y + size); // punho
  set(9, x, y); // base do dedo médio
  set(4, x - (ratio * size) / 2, y - size); // polegar
  set(8, x + (ratio * size) / 2, y - size); // indicador
  return h;
}
