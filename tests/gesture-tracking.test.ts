import { describe, expect, it } from 'vitest';
import { Pinch, pinchRatio } from '../src/gesture';
import { Tracker } from '../src/tracking';
import { makeHand } from './helpers';

const P = { pinchClose: 0.25, pinchOpen: 0.35, pinchConfirmFrames: 2 };

describe('pinça', () => {
  it('razão é invariante ao tamanho da mão', () => {
    expect(pinchRatio(makeHand(100, 100, 50, 0.3))).toBeCloseTo(0.3 / 1.0, 1);
    expect(pinchRatio(makeHand(100, 100, 200, 0.3))).toBeCloseTo(pinchRatio(makeHand(0, 0, 50, 0.3)), 5);
  });
  it('profundidade ruidosa das pontas dos dedos não impede a pinça de fechar', () => {
    const h = makeHand(100, 100, 60, 0.1);
    h[4 * 3 + 2] = -40; // polegar "na frente"
    h[8 * 3 + 2] = 40; // indicador "atrás"
    expect(pinchRatio(h)).toBeLessThan(0.25);
  });
  it('precisa de N frames para fechar e ignora um frame isolado', () => {
    const p = new Pinch();
    expect(p.update(0.1, P)).toBeNull();
    expect(p.update(0.5, P)).toBeNull();
    expect(p.update(0.1, P)).toBeNull();
    expect(p.update(0.1, P)).toBe('close');
    expect(p.closed).toBe(true);
  });
  it('histerese: oscilar entre os limiares não pisca', () => {
    const p = new Pinch();
    p.update(0.1, P); p.update(0.1, P);
    const events = [0.3, 0.26, 0.33, 0.28, 0.34, 0.3].map((r) => p.update(r, P));
    expect(events.every((e) => e === null)).toBe(true);
    expect(p.closed).toBe(true);
    p.update(0.5, P);
    expect(p.update(0.5, P)).toBe('open');
  });
});

describe('tracker', () => {
  const mk = () => new Tracker<{ n: number }>((id) => ({ n: id }), () => ({ maxDist: 0.8, graceMs: 3000 }));
  it('mantém IDs com movimento pequeno, mesmo com ordem trocada', () => {
    const t = mk();
    const [a, b] = t.update([{ center: { x: 100, y: 100 }, size: 100 }, { center: { x: 400, y: 100 }, size: 100 }], 0);
    const [b2, a2] = t.update([{ center: { x: 410, y: 105 }, size: 100 }, { center: { x: 95, y: 100 }, size: 100 }], 33);
    expect(a2.id).toBe(a.id);
    expect(b2.id).toBe(b.id);
  });
  it('rosto que some é recuperado dentro do prazo e descartado depois', () => {
    const t = mk();
    const [a] = t.update([{ center: { x: 100, y: 100 }, size: 100 }], 0);
    t.update([], 1000);
    expect(t.prune(1000)).toHaveLength(0);
    expect(t.update([{ center: { x: 130, y: 100 }, size: 100 }], 2000)[0].id).toBe(a.id);
    t.update([], 2100);
    expect(t.prune(5200).map((x) => x.id)).toEqual([a.id]);
  });
  it('prune respeita keep (rosto travado num arrasto)', () => {
    const t = mk();
    t.update([{ center: { x: 0, y: 0 }, size: 10 }], 0);
    expect(t.prune(10000, () => true)).toHaveLength(0);
  });
  it('duas pessoas se cruzando mantêm os IDs (previsão por velocidade)', () => {
    const t = mk();
    let ids: number[] = [];
    // A vai da esquerda p/ direita, B da direita p/ esquerda, 20 px/frame, rostos de 100 px
    for (let f = 0; f <= 30; f++) {
      const ax = 100 + f * 20, bx = 700 - f * 20;
      const tr = t.update([{ center: { x: ax, y: 100 }, size: 100 }, { center: { x: bx, y: 110 }, size: 100 }], f * 33);
      if (f === 0) ids = tr.map((x) => x.id);
      else expect(tr.map((x) => x.id)).toEqual(ids);
    }
  });
});
