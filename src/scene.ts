// Estado do mundo: rostos e mãos rastreados, arrastos ativos (pinça ou toque), undo/reset.
// Não depende de DOM nem de MediaPipe: recebe landmarks em pixels do vídeo.
import type { Config } from './config';
import { arrayToLocal, computeFrame, toLocal, vecToWorld, type FaceFrame } from './faceFrame';
import { beginDrag, FaceDeform, History, nearestVertex, updateDrag, type Drag } from './deformation';
import { OneEuroArray } from './filters';
import { handCenter, handSize, Pinch, pinchPoint, pinchRatio } from './gesture';
import { dist, type Points3, type Vec2 } from './math';
import { meshPositions, triangulate, VERTEX_COUNT, type MeshLayout } from './mesh';
import { Tracker, type Track } from './tracking';

export interface FaceData {
  filter: OneEuroArray;
  frame: FaceFrame | null;
  /** posições dos vértices em pixels do vídeo (sem deformação) */
  base: Float32Array;
  baseLocal: Float32Array;
  deform: FaceDeform;
  /** quantos arrastos seguram este rosto agora */
  locks: number;
}

export interface HandData {
  filter: OneEuroArray;
  landmarks: Points3 | null;
  pinch: Pinch;
  point: Vec2;
}

interface Grab {
  faceId: number;
  drag: Drag;
}

/** Rosto não visto há mais que isso deixa de ser desenhado (mas a deformação fica guardada). */
const VISIBLE_MS = 250;
/** Lacuna a partir da qual o filtro recomeça do zero (evita "deslizar" da posição antiga). */
const FILTER_RESET_MS = 150;

export class Scene {
  layout: MeshLayout | null = null;
  readonly history = new History();
  readonly faces: Tracker<FaceData>;
  readonly hands: Tracker<HandData>;
  private readonly grabs = new Map<string, Grab>();
  /** timestamp da última detecção de rostos (com detecção lenta, "recente" é relativo a ela) */
  private lastFaceIngest = -Infinity;

  constructor(private readonly cfg: Config) {
    const euro = () => ({ minCutoff: cfg.euroMinCutoff, beta: cfg.euroBeta, dCutoff: cfg.euroDCutoff });
    this.faces = new Tracker<FaceData>(
      () => ({
        filter: new OneEuroArray(euro),
        frame: null,
        base: new Float32Array(VERTEX_COUNT * 2),
        baseLocal: new Float32Array(VERTEX_COUNT * 2),
        deform: new FaceDeform(),
        locks: 0,
      }),
      () => ({ maxDist: cfg.trackMaxDist, graceMs: cfg.faceGraceMs }),
    );
    this.hands = new Tracker<HandData>(
      () => ({ filter: new OneEuroArray(euro), landmarks: null, pinch: new Pinch(), point: { x: 0, y: 0 } }),
      () => ({ maxDist: 1.5, graceMs: 300 }),
    );
  }

  private lastSeenBefore<T>(tr: Tracker<T>): Map<number, number> {
    return new Map([...tr.tracks.values()].map((t) => [t.id, t.lastSeen]));
  }

  ingestFaces(faces: Points3[], now: number): void {
    this.lastFaceIngest = now;
    const frames = faces.map(computeFrame);
    const prev = this.lastSeenBefore(this.faces);
    // tamanho do rosto ~ 3x a distância entre os olhos
    const tracks = this.faces.update(frames.map((f) => ({ center: f.origin, size: f.scale * 3 })), now);
    tracks.forEach((t, i) => {
      const d = t.data;
      const seen = prev.get(t.id);
      if (seen === undefined || now - seen > FILTER_RESET_MS) d.filter.reset();
      // Rosto travado num arrasto: a mão tapa o rosto e a detecção piora. Rejeita poses que
      // saltam (escala ou posição) e mantém a última boa até o arrasto acabar.
      if (d.locks > 0 && d.frame) {
        const r = frames[i].scale / d.frame.scale;
        if (r < 0.75 || r > 1.33 || dist(frames[i].origin, d.frame.origin) > 0.6 * d.frame.scale) return;
      }
      const lm = d.filter.filter(faces[i], now);
      d.frame = computeFrame(lm);
      meshPositions(lm, this.cfg, d.base);
      d.baseLocal = arrayToLocal(d.frame, d.base);
      this.layout ??= triangulate(d.base);
    });
  }

  ingestHands(hands: Points3[], now: number): void {
    const prev = this.lastSeenBefore(this.hands);
    const tracks = this.hands.update(hands.map((h) => ({ center: handCenter(h), size: handSize(h) })), now);
    tracks.forEach((t, i) => {
      const d = t.data;
      const seen = prev.get(t.id);
      if (seen === undefined || now - seen > FILTER_RESET_MS) d.filter.reset();
      d.landmarks = d.filter.filter(hands[i], now);
      d.point = pinchPoint(d.landmarks);
      const key = `h${t.id}`;
      // razão da pinça vem do dado cru: o filtro atrasaria o fechar/abrir; a histerese já evita piscar
      const ev = d.pinch.update(pinchRatio(hands[i]), this.cfg);
      if (ev === 'close') this.press(key, d.point);
      else if (ev === 'open') this.release(key);
      else if (d.pinch.closed) this.move(key, d.point);
    });
  }

  /** Descarta mãos e rostos expirados. Chamar uma vez por frame. */
  prune(now: number): void {
    for (const t of this.hands.prune(now)) this.release(`h${t.id}`);
    for (const t of this.faces.prune(now, (t) => t.data.locks > 0)) this.history.forget(t.data.deform);
  }

  isVisible(t: Track<FaceData>, now: number): boolean {
    return (
      t.data.frame !== null &&
      (t.lastSeen === this.lastFaceIngest || now - t.lastSeen < VISIBLE_MS || t.data.locks > 0)
    );
  }

  visibleFaces(now: number): Track<FaceData>[] {
    return [...this.faces.tracks.values()].filter((t) => this.isVisible(t, now));
  }

  /** Rosto e vértice que uma pinça/toque em `p` agarraria (mesma regra do press). */
  findGrab(p: Vec2, now = Infinity): { t: Track<FaceData>; local: Vec2; index: number } | null {
    let best: { t: Track<FaceData>; local: Vec2; index: number; d: number } | null = null;
    for (const t of this.faces.tracks.values()) {
      const f = t.data.frame;
      if (!f || (now !== Infinity && !this.isVisible(t, now))) continue;
      const local = toLocal(f, p);
      const hit = nearestVertex(t.data.deform.deformed(t.data.baseLocal), local);
      if (hit.dist <= this.cfg.grabRadius && (!best || hit.dist < best.d)) best = { t, local, index: hit.index, d: hit.dist };
    }
    return best;
  }

  /** Pinça fechou / dedo tocou: agarra o vértice mais próximo do rosto mais próximo. */
  press(key: string, p: Vec2, now = Infinity): boolean {
    this.release(key);
    const best = this.findGrab(p, now);
    if (!best) return false;
    const drag = beginDrag(best.t.data.deform, best.t.data.baseLocal, best.local, this.cfg);
    if (!drag) return false;
    best.t.data.locks++;
    this.grabs.set(key, { faceId: best.t.id, drag });
    return true;
  }

  move(key: string, p: Vec2): void {
    const g = this.grabs.get(key);
    const d = g && this.faces.tracks.get(g.faceId)?.data;
    if (!g || !d?.frame) return;
    const guard = this.layout ? { triangles: this.layout.triangles, rest: d.baseLocal } : undefined;
    updateDrag(g.drag, toLocal(d.frame, p), this.cfg, guard);
  }

  release(key: string): void {
    const g = this.grabs.get(key);
    if (!g) return;
    this.grabs.delete(key);
    this.history.commit(g.drag);
    const t = this.faces.tracks.get(g.faceId);
    if (t) t.data.locks = Math.max(0, t.data.locks - 1);
  }

  isGrabbing(key: string): boolean {
    return this.grabs.has(key);
  }

  undo(): boolean {
    return this.history.undo();
  }

  reset(): void {
    for (const t of this.faces.tracks.values()) t.data.deform.reset();
    this.history.clear();
  }

  /** Vértices intercalados [x, y, u, v] em pixels: posição deformada + coordenada de textura original. */
  vertices(d: FaceData, out: Float32Array = new Float32Array(VERTEX_COUNT * 4)): Float32Array {
    const f = d.frame!;
    const { disp } = d.deform;
    for (let i = 0; i < VERTEX_COUNT; i++) {
      const bx = d.base[i * 2];
      const by = d.base[i * 2 + 1];
      const o = vecToWorld(f, { x: disp[i * 2], y: disp[i * 2 + 1] });
      out[i * 4] = bx + o.x;
      out[i * 4 + 1] = by + o.y;
      out[i * 4 + 2] = bx;
      out[i * 4 + 3] = by;
    }
    return out;
  }
}
