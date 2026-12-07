// Deformações por rosto: deslocamento por vértice no referencial local, pincel gaussiano,
// limite de deslocamento, reset e undo.
import { clampLen, sub, type Vec2 } from './math';
import { OUTER_START, VERTEX_COUNT } from './mesh';

export interface BrushParams {
  brushRadius: number;
  grabRadius: number;
  maxDisplacement: number;
}

export class FaceDeform {
  /** xy por vértice, em distâncias entre os olhos. O anel externo fica sempre em zero. */
  readonly disp = new Float32Array(VERTEX_COUNT * 2);

  reset(): void {
    this.disp.fill(0);
  }

  /** Posições locais deformadas = base local + deslocamento. */
  deformed(baseLocal: Float32Array): Float32Array {
    const out = new Float32Array(baseLocal.length);
    for (let i = 0; i < out.length; i++) out[i] = baseLocal[i] + this.disp[i];
    return out;
  }
}

/** Vértice móvel mais próximo de um ponto (local). */
export function nearestVertex(deformedLocal: Float32Array, p: Vec2): { index: number; dist: number } {
  let index = -1;
  let best = Infinity;
  for (let i = 0; i < OUTER_START; i++) {
    const d = Math.hypot(deformedLocal[i * 2] - p.x, deformedLocal[i * 2 + 1] - p.y);
    if (d < best) {
      best = d;
      index = i;
    }
  }
  return { index, dist: best };
}

export interface Drag {
  target: FaceDeform;
  weights: Float32Array;
  start: Vec2;
  applied: Vec2;
  snapshot: Float32Array;
}

/** Começa um arrasto; null se não houver vértice dentro do raio de captura. */
export function beginDrag(
  target: FaceDeform,
  baseLocal: Float32Array,
  grab: Vec2,
  p: BrushParams,
): Drag | null {
  const pos = target.deformed(baseLocal);
  const hit = nearestVertex(pos, grab);
  if (hit.index < 0 || hit.dist > p.grabRadius) return null;
  const cx = pos[hit.index * 2];
  const cy = pos[hit.index * 2 + 1];
  const k = 1 / (2 * p.brushRadius * p.brushRadius);
  const weights = new Float32Array(VERTEX_COUNT);
  for (let i = 0; i < OUTER_START; i++) {
    const w = Math.exp(-((pos[i * 2] - cx) ** 2 + (pos[i * 2 + 1] - cy) ** 2) * k);
    weights[i] = w > 1e-3 ? w : 0;
  }
  return { target, weights, start: grab, applied: { x: 0, y: 0 }, snapshot: Float32Array.from(target.disp) };
}

/** Triângulo invertido ou esmagado (< 20% da área original) em relação à malha sem deformação. */
export function hasFold(triangles: Uint16Array, rest: Float32Array, pos: Float32Array): boolean {
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t] * 2;
    const b = triangles[t + 1] * 2;
    const c = triangles[t + 2] * 2;
    const area = (q: Float32Array) =>
      (q[b] - q[a]) * (q[c + 1] - q[a + 1]) - (q[c] - q[a]) * (q[b + 1] - q[a + 1]);
    const r = area(rest);
    if (Math.abs(r) < 1e-9) continue; // degenerado já no repouso (pose de perfil etc.)
    if (area(pos) / r < 0.2) return true;
  }
  return false;
}

export interface FoldGuard {
  triangles: Uint16Array;
  /** posições locais sem deformação */
  rest: Float32Array;
}

/**
 * Aplica o movimento desde o início do arrasto. Incremental (soma só a diferença), então
 * dois arrastos simultâneos no mesmo rosto se combinam. O deslocamento total do arrasto é
 * limitado a ~1.5 sigma, abaixo do ponto em que a gaussiana dobra a malha.
 */
export function updateDrag(drag: Drag, current: Vec2, p: BrushParams, guard?: FoldGuard): void {
  const total = clampLen(sub(current, drag.start), 1.5 * p.brushRadius);
  const step = { x: total.x - drag.applied.x, y: total.y - drag.applied.y };
  const { disp } = drag.target;
  const before = Float32Array.from(disp);
  // Com a proteção ligada, se o passo dobrar a malha (arrastos acumulados se cruzando),
  // tenta frações menores do passo; no pior caso não move.
  for (const f of guard ? [1, 0.5, 0.25, 0.125, 0] : [1]) {
    disp.set(before);
    applyStep(drag, step.x * f, step.y * f, p.maxDisplacement);
    if (f === 0 || !guard || !hasFold(guard.triangles, guard.rest, drag.target.deformed(guard.rest))) {
      drag.applied = { x: drag.applied.x + step.x * f, y: drag.applied.y + step.y * f };
      return;
    }
  }
}

function applyStep(drag: Drag, sx: number, sy: number, max: number): void {
  const { disp } = drag.target;
  for (let i = 0; i < OUTER_START; i++) {
    const w = drag.weights[i];
    if (w === 0) continue;
    let x = disp[i * 2] + w * sx;
    let y = disp[i * 2 + 1] + w * sy;
    const l = Math.hypot(x, y);
    if (l > max) {
      x *= max / l;
      y *= max / l;
    }
    disp[i * 2] = x;
    disp[i * 2 + 1] = y;
  }
}

export const dragMoved = (d: Drag): boolean => Math.hypot(d.applied.x, d.applied.y) > 1e-4;

/** Pilha de undo global: cada entrada é o estado de um rosto no início de um arrasto. */
export class History {
  private stack: { target: FaceDeform; snapshot: Float32Array }[] = [];

  constructor(private readonly limit = 30) {}

  get size(): number {
    return this.stack.length;
  }

  /** Chamado ao fim do arrasto; arrasto parado não entra na pilha. */
  commit(drag: Drag): void {
    if (!dragMoved(drag)) return;
    this.stack.push({ target: drag.target, snapshot: drag.snapshot });
    if (this.stack.length > this.limit) this.stack.shift();
  }

  undo(): boolean {
    const e = this.stack.pop();
    if (!e) return false;
    e.target.disp.set(e.snapshot);
    return true;
  }

  /** Esquece entradas de um rosto descartado. */
  forget(target: FaceDeform): void {
    this.stack = this.stack.filter((e) => e.target !== target);
  }

  clear(): void {
    this.stack = [];
  }
}

/** Triângulos com pelo menos um vértice deslocado (os demais são idênticos ao vídeo). */
export function activeTriangles(triangles: Uint16Array, disp: Float32Array): Uint16Array {
  const out: number[] = [];
  const moved = (v: number) => disp[v * 2] !== 0 || disp[v * 2 + 1] !== 0;
  for (let t = 0; t < triangles.length; t += 3) {
    if (moved(triangles[t]) || moved(triangles[t + 1]) || moved(triangles[t + 2])) {
      out.push(triangles[t], triangles[t + 1], triangles[t + 2]);
    }
  }
  return Uint16Array.from(out);
}
