// Mapeamento vídeo (pixels, sem espelho) <-> tela (px CSS) <-> clip space do WebGL,
// considerando o crop do "object-fit: cover" e o espelho da câmera frontal.
import type { Vec2 } from './math';

export interface Viewport {
  /** Tamanho da tela/canvas em px CSS. */
  width: number;
  height: number;
  /** Tamanho real do vídeo em pixels. */
  videoWidth: number;
  videoHeight: number;
  mirror: boolean;
}

export interface CoverMap {
  /** tela.x = ox + vídeo.x * s (antes do espelho) */
  s: number;
  ox: number;
  oy: number;
}

export function coverMap(v: Viewport): CoverMap {
  const s = Math.max(v.width / v.videoWidth, v.height / v.videoHeight);
  return { s, ox: (v.width - v.videoWidth * s) / 2, oy: (v.height - v.videoHeight * s) / 2 };
}

export function videoToScreen(v: Viewport, p: Vec2): Vec2 {
  const m = coverMap(v);
  const x = m.ox + p.x * m.s;
  return { x: v.mirror ? v.width - x : x, y: m.oy + p.y * m.s };
}

export function screenToVideo(v: Viewport, p: Vec2): Vec2 {
  const m = coverMap(v);
  const x = v.mirror ? v.width - p.x : p.x;
  return { x: (x - m.ox) / m.s, y: (p.y - m.oy) / m.s };
}

/**
 * Transformação afim pixel-do-vídeo -> clip space: clip = p * [ax, ay] + [bx, by].
 * Usada como uniform no shader (vídeo de fundo e malhas usam a mesma).
 */
export function videoToClip(v: Viewport): [number, number, number, number] {
  const m = coverMap(v);
  // tela.x/W*2-1, com espelho: 1 - 2*(ox + x*s)/W
  const sx = (2 * m.s) / v.width;
  const ax = v.mirror ? -sx : sx;
  const bx = v.mirror ? 1 - (2 * m.ox) / v.width : (2 * m.ox) / v.width - 1;
  const ay = (-2 * m.s) / v.height;
  const by = 1 - (2 * m.oy) / v.height;
  return [ax, ay, bx, by];
}
