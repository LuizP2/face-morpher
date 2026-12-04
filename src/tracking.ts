// IDs estáveis entre frames: associação gulosa pela distância dos centros (normalizada pelo
// tamanho). Genérico: serve para rostos e para mãos.
import { dist, type Vec2 } from './math';

export interface Detection {
  center: Vec2;
  size: number;
}

export interface Track<T> {
  id: number;
  center: Vec2;
  /** px por ms */
  vel: Vec2;
  size: number;
  lastSeen: number;
  data: T;
}

export interface TrackerParams {
  /** Distância máxima, em tamanhos, para considerar o mesmo objeto. */
  maxDist: number;
  graceMs: number;
}

export class Tracker<T> {
  readonly tracks = new Map<number, Track<T>>();
  private nextId = 1;

  constructor(
    private readonly create: (id: number) => T,
    private readonly params: () => TrackerParams,
  ) {}

  /** Retorna o track de cada detecção, na mesma ordem. */
  update(dets: Detection[], now: number): Track<T>[] {
    const { maxDist } = this.params();
    const pairs: { d: number; t: Track<T>; i: number }[] = [];
    for (const t of this.tracks.values()) {
      // previsão por velocidade constante (ajuda quando duas pessoas se cruzam)
      const dt = Math.min(now - t.lastSeen, 200);
      const pred = { x: t.center.x + t.vel.x * dt, y: t.center.y + t.vel.y * dt };
      dets.forEach((det, i) => {
        const d = dist(pred, det.center) / Math.max(t.size, det.size, 1e-3);
        if (d < maxDist) pairs.push({ d, t, i });
      });
    }
    pairs.sort((a, b) => a.d - b.d);
    const out: (Track<T> | undefined)[] = new Array(dets.length);
    const used = new Set<Track<T>>();
    for (const { t, i } of pairs) {
      if (out[i] || used.has(t)) continue;
      out[i] = t;
      used.add(t);
    }
    return dets.map((det, i) => {
      let t = out[i];
      if (!t) {
        const id = this.nextId++;
        t = { id, center: det.center, vel: { x: 0, y: 0 }, size: det.size, lastSeen: now, data: this.create(id) };
        this.tracks.set(id, t);
      } else if (now > t.lastSeen && now - t.lastSeen < 200) {
        const dt = now - t.lastSeen;
        t.vel.x = 0.5 * t.vel.x + 0.5 * ((det.center.x - t.center.x) / dt);
        t.vel.y = 0.5 * t.vel.y + 0.5 * ((det.center.y - t.center.y) / dt);
      } else {
        t.vel = { x: 0, y: 0 };
      }
      t.center = det.center;
      t.size = det.size;
      t.lastSeen = now;
      return t;
    });
  }

  /** Descarta tracks não vistos há mais que graceMs (exceto os que `keep` segurar). */
  prune(now: number, keep: (t: Track<T>) => boolean = () => false): Track<T>[] {
    const { graceMs } = this.params();
    const removed: Track<T>[] = [];
    for (const t of this.tracks.values()) {
      if (now - t.lastSeen > graceMs && !keep(t)) {
        this.tracks.delete(t.id);
        removed.push(t);
      }
    }
    return removed;
  }
}
