import { describe, expect, it } from 'vitest';
import { createConfig } from '../src/config';
import { Scene } from '../src/scene';
import { makeFace, makeHand } from './helpers';

const noseOf = (f: Float32Array) => ({ x: f[3], y: f[4] });

function twoFaces(scene: Scene, now: number, ax = 150, bx = 480) {
  const a = makeFace(ax, 240, 60, 0, 1);
  const b = makeFace(bx, 240, 60, 0, 2);
  scene.ingestFaces([a, b], now);
  return { a, b };
}

describe('Scene', () => {
  it('pinça perto do nariz deforma só aquele rosto', () => {
    const cfg = createConfig(false);
    const s = new Scene(cfg);
    const { a } = twoFaces(s, 0);
    const n = noseOf(a);
    const near = (r: number, dx = 0) => makeHand(n.x + dx, n.y + 60, 60, r);
    // abre, fecha (2 frames de confirmação), arrasta, abre
    s.ingestHands([near(0.6)], 0);
    // o ponto da pinça fica a 'size' acima do centro: y + 60 - 60 = nariz
    s.ingestHands([near(0.1)], 33);
    s.ingestHands([near(0.1)], 66);
    expect(s.isGrabbing('h1')).toBe(true);
    for (let t = 1; t <= 5; t++) s.ingestHands([near(0.1, t * 4)], 66 + t * 33);
    s.ingestHands([near(0.6, 20)], 300);
    s.ingestHands([near(0.6, 20)], 333);
    expect(s.isGrabbing('h1')).toBe(false);
    const [fa, fb] = [...s.faces.tracks.values()];
    expect(fa.data.deform.disp[2]).toBeGreaterThan(0.2);
    expect(fb.data.deform.disp.every((v) => v === 0)).toBe(true);
    expect(s.history.size).toBe(1);
  });

  it('deformação acompanha o rosto ao mover/escalar', () => {
    const s = new Scene(createConfig(false));
    const f0 = makeFace(300, 240, 60);
    s.ingestFaces([f0], 0);
    const n = noseOf(f0);
    s.press('t1', n);
    s.move('t1', { x: n.x + 15, y: n.y });
    s.release('t1');
    const t = [...s.faces.tracks.values()][0];
    const v0 = s.vertices(t.data);
    const off0 = v0[1 * 4] - v0[1 * 4 + 2];
    // rosto se aproxima (escala 2x) e anda: filtro é resetado após lacuna
    s.ingestFaces([makeFace(340, 250, 120)], 1000);
    const v1 = s.vertices(t.data);
    expect(v1[1 * 4] - v1[1 * 4 + 2]).toBeCloseTo(off0 * 2, 1);
  });

  it('IDs não se misturam quando dois rostos trocam de ordem na detecção', () => {
    const s = new Scene(createConfig(false));
    const { a } = twoFaces(s, 0);
    s.press('t1', noseOf(a));
    s.move('t1', { x: noseOf(a).x + 15, y: noseOf(a).y });
    s.release('t1');
    const b = makeFace(482, 240, 60, 0, 2);
    s.ingestFaces([b, makeFace(152, 240, 60, 0, 1)], 33);
    const [ta, tb] = [...s.faces.tracks.values()];
    expect(ta.data.deform.disp[2]).toBeGreaterThan(0);
    expect(tb.data.deform.disp.every((v) => v === 0)).toBe(true);
  });

  it('rosto travado no arrasto ignora pose que salta e não expira', () => {
    const cfg = createConfig(false);
    const s = new Scene(cfg);
    const f = makeFace(300, 240, 60);
    s.ingestFaces([f], 0);
    s.press('t1', noseOf(f));
    const t = [...s.faces.tracks.values()][0];
    const before = t.data.frame!.scale;
    s.ingestFaces([makeFace(310, 240, 30)], 33); // detecção ruim (escala pela metade)
    expect(t.data.frame!.scale).toBeCloseTo(before, 3);
    s.prune(10000);
    expect(s.faces.tracks.size).toBe(1);
    s.release('t1');
    s.prune(10000);
    expect(s.faces.tracks.size).toBe(0);
  });

  it('reset zera tudo e undo volta passo a passo', () => {
    const s = new Scene(createConfig(false));
    const f = makeFace(300, 240, 60);
    s.ingestFaces([f], 0);
    const n = noseOf(f);
    s.press('t1', n); s.move('t1', { x: n.x + 10, y: n.y }); s.release('t1');
    expect(s.undo()).toBe(true);
    s.press('t1', n); s.move('t1', { x: n.x + 10, y: n.y }); s.release('t1');
    s.reset();
    const t = [...s.faces.tracks.values()][0];
    expect(t.data.deform.disp.every((v) => v === 0)).toBe(true);
    expect(s.undo()).toBe(false);
  });

  it('sem deformação, posição == coordenada de textura (imagem idêntica)', () => {
    const s = new Scene(createConfig(false));
    s.ingestFaces([makeFace(300, 240, 60)], 0);
    const v = s.vertices([...s.faces.tracks.values()][0].data);
    for (let i = 0; i < v.length; i += 4) {
      expect(v[i]).toBe(v[i + 2]);
      expect(v[i + 1]).toBe(v[i + 3]);
    }
  });
});
