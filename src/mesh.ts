// Malha do rosto: 478 landmarks + anel interno (orelhas/bordas, móvel) + anel externo fixo.
// Triangulada uma única vez (Delaunay) e reutilizada em todos os frames e rostos.
import Delaunator from 'delaunator';
import type { Points3 } from './math';

export const N_LANDMARKS = 478;

/** Contorno do rosto (FACEMESH_FACE_OVAL do MediaPipe), em ordem. */
export const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
] as const;

/** Cada anel tem os 36 pontos do contorno + os pontos médios entre eles (malha mais lisa). */
export const RING = FACE_OVAL.length * 2;
/** Anel de transição entre o contorno e o anel interno (fator = média dos dois). */
export const MID_START = N_LANDMARKS;
/** Anel interno (~1.4x): cobre orelhas/bordas e pode ser puxado. */
export const INNER_START = N_LANDMARKS + RING;
/** Anel externo (~1.9x): deslocamento sempre zero, a deformação some no fundo sem rasgar. */
export const OUTER_START = N_LANDMARKS + 2 * RING;
export const VERTEX_COUNT = N_LANDMARKS + 3 * RING;

const ringPoint = (start: number, ovalIdx: number) => start + 2 * FACE_OVAL.indexOf(ovalIdx as (typeof FACE_OVAL)[number]);

/**
 * Pontos-guia mostrados no modo "Pontos": partes do rosto boas de puxar.
 * (Qualquer vértice pode ser agarrado; estes só orientam.)
 */
export const KEY_POINTS: readonly number[] = [
  10, 109, 338, // testa
  105, 334, // sobrancelhas
  6, 1, 98, 327, // nariz: ponte, ponta, narinas
  50, 280, 205, 425, // bochechas
  61, 291, 0, 17, // boca: cantos, lábio de cima e de baixo
  152, 148, 377, 172, 397, // queixo e mandíbula
  234, 454, // laterais do rosto
  ringPoint(INNER_START, 234), ringPoint(INNER_START, 454), // orelhas (anel interno)
  ringPoint(INNER_START, 10), // topo da cabeça (anel interno)
];

export interface RingScales {
  innerRingScale: number;
  outerRingScale: number;
}

/** Posições 2D (pixels do vídeo) de todos os vértices, num array plano xy. */
export function meshPositions(p: Points3, rings: RingScales, out: Float32Array = new Float32Array(VERTEX_COUNT * 2)): Float32Array {
  for (let i = 0; i < N_LANDMARKS; i++) {
    out[i * 2] = p[i * 3];
    out[i * 2 + 1] = p[i * 3 + 1];
  }
  let cx = 0;
  let cy = 0;
  for (const i of FACE_OVAL) {
    cx += p[i * 3];
    cy += p[i * 3 + 1];
  }
  cx /= FACE_OVAL.length;
  cy /= FACE_OVAL.length;
  const scales = [(1 + rings.innerRingScale) / 2, rings.innerRingScale, rings.outerRingScale];
  const n = FACE_OVAL.length;
  for (let k = 0; k < RING; k++) {
    // pontos pares = landmark do contorno; ímpares = ponto médio até o próximo
    const a = FACE_OVAL[k >> 1];
    const b = FACE_OVAL[k & 1 ? ((k >> 1) + 1) % n : k >> 1];
    const dx = (p[a * 3] + p[b * 3]) / 2 - cx;
    const dy = (p[a * 3 + 1] + p[b * 3 + 1]) / 2 - cy;
    scales.forEach((sc, r) => {
      const v = N_LANDMARKS + r * RING + k;
      out[v * 2] = cx + dx * sc;
      out[v * 2 + 1] = cy + dy * sc;
    });
  }
  return out;
}

export interface MeshLayout {
  triangles: Uint16Array;
  /** Arestas únicas (pares de índices), para o overlay de debug. */
  edges: Uint16Array;
}

export function triangulate(xy: Float32Array): MeshLayout {
  const triangles = Uint16Array.from(new Delaunator(Float64Array.from(xy)).triangles);
  const seen = new Set<number>();
  const edges: number[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = triangles[t + k];
      const b = triangles[t + ((k + 1) % 3)];
      const key = a < b ? a * 65536 + b : b * 65536 + a;
      if (!seen.has(key)) {
        seen.add(key);
        edges.push(a, b);
      }
    }
  }
  return { triangles, edges: Uint16Array.from(edges) };
}
