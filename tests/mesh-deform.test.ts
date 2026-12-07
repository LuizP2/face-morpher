import { describe, expect, it } from 'vitest';
import { arrayToLocal, computeFrame } from '../src/faceFrame';
import { activeTriangles, beginDrag, hasFold, FaceDeform, History, updateDrag } from '../src/deformation';
import { INNER_START, MID_START, meshPositions, OUTER_START, triangulate, VERTEX_COUNT } from '../src/mesh';
import { makeFace } from './helpers';

const rings = { innerRingScale: 1.4, outerRingScale: 1.9 };
const brush = { brushRadius: 0.45, grabRadius: 0.9, maxDisplacement: 1.2 };

function setup() {
  const face = makeFace(320, 240, 60);
  const base = meshPositions(face, rings);
  const local = arrayToLocal(computeFrame(face), base);
  return { face, base, local };
}

/** área com sinal de cada triângulo */
function areas(xy: Float32Array, tri: Uint16Array): number[] {
  const out: number[] = [];
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
    out.push((xy[b * 2] - xy[a * 2]) * (xy[c * 2 + 1] - xy[a * 2 + 1]) - (xy[c * 2] - xy[a * 2]) * (xy[b * 2 + 1] - xy[a * 2 + 1]));
  }
  return out;
}

describe('mesh', () => {
  it('anéis ficam a 1.4x e 1.9x do centro do contorno', () => {
    const { base } = setup();
    const d = (i: number) => Math.hypot(base[i * 2] - 320, base[i * 2 + 1] - (240 + 0.4 * 60));
    expect(d(INNER_START) / d(10)).toBeCloseTo(1.4, 3);
    expect(d(OUTER_START) / d(10)).toBeCloseTo(1.9, 3);
    expect(d(MID_START) / d(10)).toBeCloseTo(1.2, 3);
  });
  it('triangulação cobre todos os vértices e gera arestas únicas', () => {
    const { base } = setup();
    const { triangles, edges } = triangulate(base);
    expect(triangles.length % 3).toBe(0);
    expect(new Set(triangles).size).toBe(VERTEX_COUNT);
    const keys = new Set<string>();
    for (let i = 0; i < edges.length; i += 2) keys.add([edges[i], edges[i + 1]].sort().join());
    expect(keys.size).toBe(edges.length / 2);
  });
});

describe('deformação', () => {
  it('pincel gaussiano move o vértice agarrado e quase nada longe', () => {
    const { local } = setup();
    const def = new FaceDeform();
    const nose = { x: local[1 * 2], y: local[1 * 2 + 1] };
    const drag = beginDrag(def, local, nose, brush)!;
    expect(drag).not.toBeNull();
    updateDrag(drag, { x: nose.x + 0.3, y: nose.y }, brush);
    expect(def.disp[1 * 2]).toBeCloseTo(0.3, 2);
    // anel externo nunca se mexe
    for (let i = OUTER_START; i < VERTEX_COUNT; i++) expect(def.disp[i * 2]).toBe(0);
  });
  it('ignora pinça longe do rosto', () => {
    const { local } = setup();
    expect(beginDrag(new FaceDeform(), local, { x: 50, y: 50 }, brush)).toBeNull();
  });
  it('acumula entre arrastos e respeita o deslocamento máximo', () => {
    const { local } = setup();
    const def = new FaceDeform();
    for (let k = 0; k < 10; k++) {
      const p = { x: local[2] + def.disp[2], y: local[3] + def.disp[3] };
      const d = beginDrag(def, local, p, brush)!;
      updateDrag(d, { x: p.x + 0.5, y: p.y }, brush);
    }
    for (let i = 0; i < VERTEX_COUNT; i++) {
      expect(Math.hypot(def.disp[i * 2], def.disp[i * 2 + 1])).toBeLessThanOrEqual(brush.maxDisplacement + 1e-5);
    }
    expect(def.disp[2]).toBeCloseTo(brush.maxDisplacement, 3);
  });
  it('um arrasto enorme não inverte triângulos', () => {
    const { local } = setup();
    const { triangles } = triangulate(local);
    const before = areas(local, triangles);
    const def = new FaceDeform();
    const p = { x: local[2], y: local[3] };
    const d = beginDrag(def, local, p, brush)!;
    updateDrag(d, { x: p.x + 50, y: p.y + 50 }, brush);
    const after = areas(def.deformed(local), triangles);
    after.forEach((a, i) => expect(Math.sign(a)).toBe(Math.sign(before[i])));
  });
  it('undo restaura o estado do início do arrasto; reset zera', () => {
    const { local } = setup();
    const def = new FaceDeform();
    const h = new History();
    const p = { x: local[2], y: local[3] };
    const d1 = beginDrag(def, local, p, brush)!;
    updateDrag(d1, { x: p.x + 0.2, y: p.y }, brush);
    h.commit(d1);
    const after1 = Float32Array.from(def.disp);
    const d2 = beginDrag(def, local, p, brush)!;
    updateDrag(d2, { x: p.x, y: p.y + 0.2 }, brush);
    h.commit(d2);
    const still = beginDrag(def, local, p, brush)!; // arrasto parado não entra
    h.commit(still);
    expect(h.size).toBe(2);
    h.undo();
    expect(Array.from(def.disp)).toEqual(Array.from(after1));
    h.undo();
    expect(def.disp.every((v) => v === 0)).toBe(true);
    expect(h.undo()).toBe(false);
  });
});

describe('proteção contra dobra', () => {
  it('dois arrastos opostos que se cruzam não invertem triângulos', () => {
    const { local } = setup();
    const { triangles } = triangulate(local);
    const guard = { triangles, rest: local };
    const def = new FaceDeform();
    // nariz (1) para a direita, depois um ponto à direita (bochecha, 454) para a esquerda
    const a = { x: local[2], y: local[3] };
    const d1 = beginDrag(def, local, a, brush)!;
    for (let k = 1; k <= 10; k++) updateDrag(d1, { x: a.x + k * 0.07, y: a.y }, brush, guard);
    const b = { x: local[454 * 2] + def.disp[454 * 2], y: local[454 * 2 + 1] + def.disp[454 * 2 + 1] };
    const d2 = beginDrag(def, local, b, brush)!;
    for (let k = 1; k <= 10; k++) updateDrag(d2, { x: b.x - k * 0.07, y: b.y }, brush, guard);
    const before = areas(local, triangles);
    const after = areas(def.deformed(local), triangles);
    after.forEach((ar, i) => expect(ar / before[i]).toBeGreaterThanOrEqual(0.2));
  });
});

describe('activeTriangles', () => {
  it('sem deformação não desenha nada; com deformação só a região mexida', () => {
    const { local } = setup();
    const { triangles } = triangulate(local);
    const def = new FaceDeform();
    expect(activeTriangles(triangles, def.disp).length).toBe(0);
    const p = { x: local[2], y: local[3] };
    updateDrag(beginDrag(def, local, p, brush)!, { x: p.x + 0.3, y: p.y }, brush);
    const n = activeTriangles(triangles, def.disp).length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(triangles.length);
  });
});

describe('KEY_POINTS', () => {
  it('são vértices móveis válidos, sem repetição, incluindo orelhas no anel interno', async () => {
    const { KEY_POINTS } = await import('../src/mesh');
    expect(new Set(KEY_POINTS).size).toBe(KEY_POINTS.length);
    for (const i of KEY_POINTS) {
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(OUTER_START);
    }
    expect(KEY_POINTS.filter((i) => i >= INNER_START)).toHaveLength(3);
  });
});

describe('proteção contra dobra é local', () => {
  /** quanto um vértice se moveu entre dois estados */
  const moved = (a: Float32Array, b: Float32Array, i: number) => Math.hypot(a[i * 2] - b[i * 2], a[i * 2 + 1] - b[i * 2 + 1]);

  it('uma região já espremida não bloqueia arrastos em outra parte do rosto', () => {
    const { local } = setup();
    const { triangles } = triangulate(local);
    const guard = { triangles, rest: local };
    const def = new FaceDeform();
    // espreme a região do queixo (152) empurrando-a contra os vizinhos
    def.disp[152 * 2 + 1] = -0.8;
    expect(hasFold(triangles, local, def.deformed(local))).toBe(true); // já existe dobra lá embaixo
    // arrasto na testa (10), longe do queixo, tem que funcionar
    const before = Float32Array.from(def.disp);
    const f = { x: local[10 * 2] + def.disp[20], y: local[10 * 2 + 1] + def.disp[21] };
    const d2 = beginDrag(def, local, f, brush)!;
    updateDrag(d2, { x: f.x, y: f.y - 0.3 }, brush, guard);
    expect(moved(before, def.disp, 10)).toBeGreaterThan(0.2);
  });

  it('girar a cabeça depois de deformar não trava os próximos arrastos', () => {
    const { local } = setup();
    const { triangles } = triangulate(local);
    const def = new FaceDeform();
    for (const [v, dx] of [[234, 0.5], [454, -0.5]] as const) {
      const p = { x: local[v * 2] + def.disp[v * 2], y: local[v * 2 + 1] + def.disp[v * 2 + 1] };
      const d = beginDrag(def, local, p, brush)!;
      for (let k = 1; k <= 8; k++) updateDrag(d, { x: p.x + (dx * k) / 8, y: p.y }, brush, { triangles, rest: local });
    }
    // cabeça girada: um lado do rosto fica comprimido no repouso
    const turned = Float32Array.from(local);
    for (let i = 0; i < turned.length; i += 2) if (turned[i] > 0) turned[i] *= 0.6;
    const before = Float32Array.from(def.disp);
    const p = { x: turned[2] + def.disp[2], y: turned[3] + def.disp[3] };
    const d = beginDrag(def, turned, p, brush)!;
    updateDrag(d, { x: p.x, y: p.y + 0.3 }, brush, { triangles, rest: turned });
    expect(moved(before, def.disp, 1)).toBeGreaterThan(0.2);
  });
});
