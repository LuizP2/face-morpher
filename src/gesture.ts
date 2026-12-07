// Pinça polegar+indicador com histerese e confirmação por N frames.
import { dist, dist3, mid, px, type Points3, type Vec2 } from './math';

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;

/**
 * Distância polegar-indicador normalizada pelo tamanho da mão (punho -> base do dedo médio).
 * O numerador é 2D: a profundidade (z) das pontas dos dedos é ruidosa e, dependendo do ângulo
 * da mão, impedia a pinça de fechar. O denominador fica 3D, para não mudar com a mão de lado.
 */
export function pinchRatio(h: Points3): number {
  return dist(px(h, THUMB_TIP), px(h, INDEX_TIP)) / Math.max(dist3(h, WRIST, MIDDLE_MCP), 1e-3);
}

export const pinchPoint = (h: Points3): Vec2 => mid(px(h, THUMB_TIP), px(h, INDEX_TIP));
export const handCenter = (h: Points3): Vec2 => px(h, MIDDLE_MCP);
export const handSize = (h: Points3): number => dist3(h, WRIST, MIDDLE_MCP);

export interface PinchParams {
  pinchClose: number;
  pinchOpen: number;
  pinchConfirmFrames: number;
}

export type PinchEvent = 'close' | 'open' | null;

export class Pinch {
  closed = false;
  ratio = 1;
  private count = 0;

  update(ratio: number, p: PinchParams): PinchEvent {
    this.ratio = ratio;
    const crossing = this.closed ? ratio > p.pinchOpen : ratio < p.pinchClose;
    this.count = crossing ? this.count + 1 : 0;
    if (this.count < Math.max(1, p.pinchConfirmFrames)) return null;
    this.count = 0;
    this.closed = !this.closed;
    return this.closed ? 'close' : 'open';
  }
}
