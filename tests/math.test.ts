import { describe, expect, it } from 'vitest';
import { coverMap, screenToVideo, videoToClip, videoToScreen, type Viewport } from '../src/coords';
import { OneEuroArray } from '../src/filters';
import { computeFrame, toLocal, toWorld, vecToWorld } from '../src/faceFrame';
import { makeFace } from './helpers';

const vp = (mirror: boolean, width = 400, height = 800): Viewport => ({ width, height, videoWidth: 640, videoHeight: 480, mirror });

describe('coords', () => {
  it('cover preenche a tela cortando o excesso', () => {
    const m = coverMap(vp(false));
    expect(m.s).toBeCloseTo(800 / 480);
    expect(m.oy).toBeCloseTo(0);
    expect(m.ox).toBeLessThan(0);
  });
  it.each([false, true])('screen<->video ida e volta (mirror=%s)', (mirror) => {
    const v = vp(mirror);
    const p = { x: 123, y: 456 };
    const back = videoToScreen(v, screenToVideo(v, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });
  it('espelho inverte o eixo x', () => {
    const a = videoToScreen(vp(false), { x: 100, y: 100 });
    const b = videoToScreen(vp(true), { x: 100, y: 100 });
    expect(a.x + b.x).toBeCloseTo(400);
  });
  it.each([false, true])('clip space bate com coordenadas de tela (mirror=%s)', (mirror) => {
    const v = vp(mirror, 900, 500);
    const [ax, ay, bx, by] = videoToClip(v);
    const p = { x: 200, y: 300 };
    const s = videoToScreen(v, p);
    expect(p.x * ax + bx).toBeCloseTo((s.x / v.width) * 2 - 1);
    expect(p.y * ay + by).toBeCloseTo(1 - (s.y / v.height) * 2);
  });
});

describe('OneEuroArray', () => {
  const p = { minCutoff: 1, beta: 0, dCutoff: 1 };
  it('suaviza ruído com o sinal parado', () => {
    const f = new OneEuroArray(() => p);
    let out: Float32Array = new Float32Array(1);
    let maxDev = 0;
    for (let i = 0; i < 200; i++) {
      out = f.filter(Float32Array.of(100 + (i % 2 ? 2 : -2)), i * 33);
      if (i > 50) maxDev = Math.max(maxDev, Math.abs(out[0] - 100));
    }
    expect(maxDev).toBeLessThan(0.5);
  });
  it('beta alto reduz o atraso em movimento', () => {
    const lag = (beta: number) => {
      const f = new OneEuroArray(() => ({ ...p, beta }));
      let out: Float32Array = new Float32Array(1);
      for (let i = 0; i < 30; i++) out = f.filter(Float32Array.of(i * 10), i * 33);
      return 290 - out[0];
    };
    expect(lag(0.05)).toBeLessThan(lag(0));
  });
  it('reset recomeça do valor atual e timestamp repetido não quebra', () => {
    const f = new OneEuroArray(() => p);
    f.filter(Float32Array.of(0), 0);
    expect(f.filter(Float32Array.of(50), 0)[0]).toBe(0);
    f.reset();
    expect(f.filter(Float32Array.of(50), 10)[0]).toBe(50);
  });
});

describe('faceFrame', () => {
  it('origem, escala e rotação vêm dos olhos', () => {
    const f = computeFrame(makeFace(300, 200, 80, 0.3));
    expect(f.origin.x).toBeCloseTo(300, 3);
    expect(f.origin.y).toBeCloseTo(200, 3);
    expect(f.scale).toBeCloseTo(80, 3);
    expect(Math.atan2(f.sin, f.cos)).toBeCloseTo(0.3, 5);
  });
  it('local e mundo são inversos', () => {
    const f = computeFrame(makeFace(300, 200, 80, -0.7));
    const p = { x: 17, y: 333 };
    const q = toWorld(f, toLocal(f, p));
    expect(q.x).toBeCloseTo(p.x, 3);
    expect(q.y).toBeCloseTo(p.y, 3);
  });
  it('mesmo ponto local cai no mesmo lugar do rosto após mover/girar/escalar', () => {
    const a = makeFace(300, 200, 80, 0);
    const b = makeFace(150, 260, 140, 0.5);
    const fa = computeFrame(a), fb = computeFrame(b);
    // landmark 1 em ambos tem o mesmo local
    const la = toLocal(fa, { x: a[3], y: a[4] });
    const lb = toLocal(fb, { x: b[3], y: b[4] });
    expect(la.x).toBeCloseTo(lb.x, 3);
    expect(la.y).toBeCloseTo(lb.y, 3);
    const v = vecToWorld(fb, { x: 1, y: 0 });
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(140, 3);
  });
  it('escala usa z (não encolhe com a cabeça de lado)', () => {
    const p = makeFace(300, 200, 80);
    // simula giro: comprime x dos olhos e compensa em z
    for (const i of [362, 263]) { p[i * 3] = 300 + (p[i * 3] - 300) * 0.6; p[i * 3 + 2] = 40; }
    for (const i of [33, 133]) { p[i * 3] = 300 + (p[i * 3] - 300) * 0.6; p[i * 3 + 2] = -40; }
    expect(computeFrame(p).scale).toBeGreaterThan(80 * 0.6 + 20);
  });
});
