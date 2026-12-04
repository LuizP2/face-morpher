// Fachada da detecção para o loop principal. Usa o worker quando possível; se o worker
// falhar (navegador antigo, erro de wasm), cai para a detecção na thread principal.
import type { Config } from './config';
import { Detector, type Delegate, type DetectionResult } from './detection';
import type { FromWorker, ToWorker } from './detection.worker';

export interface Detections extends DetectionResult {
  /** timestamp do frame em que a detecção foi feita */
  ts: number;
}

export class DetectorClient {
  delegate: Delegate | null = null;
  mode: 'worker' | 'main' = 'worker';
  /** true enquanto um frame está sendo processado (o próximo só vai quando voltar) */
  busy = false;
  private worker: Worker | null = null;
  private main: Detector | null = null;

  private constructor(
    private cfg: Config,
    private readonly onResult: (r: Detections) => void,
  ) {}

  static async create(cfg: Config, onResult: (r: Detections) => void): Promise<DetectorClient> {
    const c = new DetectorClient(cfg, onResult);
    try {
      if (typeof createImageBitmap !== 'function') throw new Error('sem createImageBitmap');
      await c.startWorker(cfg);
    } catch (e) {
      console.warn('[detection] worker indisponível, usando a thread principal', e);
      c.worker?.terminate();
      c.worker = null;
      c.mode = 'main';
      c.main = await Detector.create(cfg);
      c.delegate = c.main.delegate;
    }
    return c;
  }

  private startWorker(cfg: Config): Promise<void> {
    const w = new Worker(new URL('./detection.worker.ts', import.meta.url), { type: 'module' });
    this.worker = w;
    const send = (m: ToWorker) => w.postMessage(m);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('worker não respondeu')), 60000);
      w.onerror = (e) => reject(new Error(e.message || 'erro no worker'));
      w.onmessage = (ev: MessageEvent<FromWorker>) => {
        const m = ev.data;
        if (m.type === 'ready') {
          clearTimeout(timer);
          this.delegate = m.delegate;
          this.busy = false;
          resolve();
        } else if (m.type === 'error') {
          clearTimeout(timer);
          reject(new Error(m.message));
        } else {
          this.busy = false;
          this.onResult(m);
        }
      };
      send({ type: 'init', cfg: { ...cfg }, prefer: 'GPU' });
    });
  }

  /** Envia um frame se não houver outro em processamento. Não bloqueia (modo worker). */
  async submit(video: HTMLVideoElement, ts: number, handEvery: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    if (this.worker) {
      try {
        const image = await createImageBitmap(video);
        this.worker.postMessage({ type: 'frame', image, ts, handEvery } satisfies ToWorker, [image]);
      } catch {
        this.busy = false;
      }
      return;
    }
    try {
      const r = this.main!.detect(video, video.videoWidth, video.videoHeight, ts, handEvery);
      this.onResult({ ...r, ts });
    } catch (e) {
      console.error('[detection]', e);
      if (this.main!.delegate === 'GPU') {
        this.main!.close();
        this.main = await Detector.create(this.cfg, 'CPU').catch(() => this.main);
        this.delegate = this.main!.delegate;
      }
    } finally {
      this.busy = false;
    }
  }

  applyConfig(cfg: Config): void {
    this.cfg = cfg;
    if (this.worker) this.worker.postMessage({ type: 'config', cfg: { ...cfg } } satisfies ToWorker);
    else void this.main?.applyConfig(cfg);
  }
}
