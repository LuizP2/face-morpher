// Worker de detecção: tira o MediaPipe (síncrono) da thread principal, para o vídeo
// continuar sendo desenhado a cada frame mesmo quando a detecção atrasa.
import type { Config } from './config';
import { Detector, type Delegate } from './detection';

export type ToWorker =
  | { type: 'init'; cfg: Config; prefer: Delegate }
  | { type: 'config'; cfg: Config }
  | { type: 'frame'; image: ImageBitmap; ts: number; handEvery: number };

export type FromWorker =
  | { type: 'ready'; delegate: Delegate }
  | { type: 'result'; ts: number; faces: Float32Array[]; hands: Float32Array[] | null; handedness: string[] | null; ms: number }
  | { type: 'error'; message: string };

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
let detector: Detector | null = null;
let cfg: Config;

async function init(prefer: Delegate): Promise<void> {
  try {
    detector = await Detector.create(cfg, prefer, true);
    post({ type: 'ready', delegate: detector.delegate });
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  if (m.type === 'init') {
    cfg = m.cfg;
    await init(m.prefer);
  } else if (m.type === 'config') {
    cfg = m.cfg;
    await detector?.applyConfig(cfg);
  } else if (m.type === 'frame') {
    const { image } = m;
    try {
      if (!detector) return;
      const r = detector.detect(image, image.width, image.height, m.ts, m.handEvery);
      const buffers = [...r.faces, ...(r.hands ?? [])].map((a) => a.buffer as ArrayBuffer);
      post({ type: 'result', ts: m.ts, ...r }, buffers);
    } catch (e) {
      // GPU pode falhar em runtime: recria em CPU
      console.error('[worker]', e);
      if (detector?.delegate === 'GPU') {
        detector.close();
        detector = null;
        await init('CPU');
      } else {
        post({ type: 'result', ts: m.ts, faces: [], hands: [], handedness: [], ms: 0 });
      }
    } finally {
      image.close();
    }
  }
};
