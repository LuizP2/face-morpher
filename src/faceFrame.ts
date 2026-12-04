// Referencial local do rosto: origem entre os olhos, escala = distância 3D entre os olhos
// (não encolhe quando a cabeça gira de lado), rotação = inclinação da linha dos olhos.
import { dist3, type Points3, type Vec2 } from './math';

export interface FaceFrame {
  origin: Vec2;
  scale: number;
  cos: number;
  sin: number;
}

// cantos dos olhos no modelo de 478 pontos do MediaPipe
const EYE_A = [33, 133] as const;
const EYE_B = [362, 263] as const;

function center3(p: Points3, [i, j]: readonly [number, number]): [number, number, number] {
  return [(p[i * 3] + p[j * 3]) / 2, (p[i * 3 + 1] + p[j * 3 + 1]) / 2, (p[i * 3 + 2] + p[j * 3 + 2]) / 2];
}

export function computeFrame(p: Points3): FaceFrame {
  const a = center3(p, EYE_A);
  const b = center3(p, EYE_B);
  const eyes = Float32Array.of(...a, ...b);
  const scale = Math.max(dist3(eyes, 0, 1), 1e-3);
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  return { origin: { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }, scale, cos: Math.cos(ang), sin: Math.sin(ang) };
}

/** Pixels do vídeo -> coordenadas locais (em distâncias entre os olhos). */
export function toLocal(f: FaceFrame, p: Vec2): Vec2 {
  const dx = p.x - f.origin.x;
  const dy = p.y - f.origin.y;
  return { x: (dx * f.cos + dy * f.sin) / f.scale, y: (-dx * f.sin + dy * f.cos) / f.scale };
}

/** Vetor local -> vetor em pixels (sem somar a origem). */
export function vecToWorld(f: FaceFrame, d: Vec2): Vec2 {
  return { x: (d.x * f.cos - d.y * f.sin) * f.scale, y: (d.x * f.sin + d.y * f.cos) * f.scale };
}

export function toWorld(f: FaceFrame, l: Vec2): Vec2 {
  const v = vecToWorld(f, l);
  return { x: v.x + f.origin.x, y: v.y + f.origin.y };
}

/** Converte um array plano xy (pixels) para local, num array novo. */
export function arrayToLocal(f: FaceFrame, xy: Float32Array): Float32Array {
  const out = new Float32Array(xy.length);
  for (let i = 0; i < xy.length; i += 2) {
    const l = toLocal(f, { x: xy[i], y: xy[i + 1] });
    out[i] = l.x;
    out[i + 1] = l.y;
  }
  return out;
}
