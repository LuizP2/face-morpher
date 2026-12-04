// Utilidades vetoriais mínimas, compartilhadas por todos os módulos.
export interface Vec2 {
  x: number;
  y: number;
}

export const vec = (x = 0, y = 0): Vec2 => ({ x, y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Limita o comprimento de um vetor (retorna o próprio se já for menor). */
export function clampLen(a: Vec2, max: number): Vec2 {
  const l = len(a);
  return l > max && l > 0 ? scale(a, max / l) : a;
}

/**
 * Landmarks em pixels do vídeo: array plano [x0,y0,z0, x1,y1,z1, ...].
 * x,y em pixels da imagem (sem espelho); z na mesma escala de x.
 */
export type Points3 = Float32Array;

export const px = (p: Points3, i: number): Vec2 => ({ x: p[i * 3], y: p[i * 3 + 1] });

export function dist3(p: Points3, i: number, j: number): number {
  const a = i * 3;
  const b = j * 3;
  return Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
}

/** Converte landmarks normalizados do MediaPipe em pixels do vídeo. */
export function toPixels(lms: ReadonlyArray<{ x: number; y: number; z: number }>, w: number, h: number): Points3 {
  const out = new Float32Array(lms.length * 3);
  lms.forEach((l, i) => {
    out[i * 3] = l.x * w;
    out[i * 3 + 1] = l.y * h;
    out[i * 3 + 2] = l.z * w;
  });
  return out;
}
