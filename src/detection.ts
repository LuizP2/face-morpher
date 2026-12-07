// Wrappers do FaceLandmarker/HandLandmarker: GPU com fallback para CPU, modelos e wasm locais.
import { FaceLandmarker, FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { maxHands, type Config } from './config';
import { toPixels, type Points3 } from './math';

export type Delegate = 'GPU' | 'CPU';

export interface DetectionResult {
  /** Um Points3 (478 pontos, em pixels do vídeo) por rosto. */
  faces: Points3[];
  /** Um Points3 (21 pontos) por mão; null quando a mão não rodou neste frame. */
  hands: Points3[] | null;
  /** Mão da pessoa ('esquerda' | 'direita'), na mesma ordem de `hands`. */
  handedness: string[] | null;
  ms: number;
}

const BASE = import.meta.env.BASE_URL;

export class Detector {
  private frame = 0;
  private lastTs = -1;

  private constructor(
    private face: FaceLandmarker,
    private hand: HandLandmarker,
    public delegate: Delegate,
  ) {}

  /** `useModule` = true dentro de module workers (não há importScripts lá). */
  static async create(cfg: Config, prefer: Delegate = 'GPU', useModule = false): Promise<Detector> {
    const fileset = await FilesetResolver.forVisionTasks(new URL(`${BASE}wasm`, location.href).href, useModule);
    // O MediaPipe apaga self.ModuleFactory após cada tarefa; em module worker o re-import
    // do loader vem do cache e não o recria. Então guardamos e repomos antes de cada criação.
    let factory: unknown = null;
    const prime = () => factory && Object.assign(self, { ModuleFactory: factory });
    if (useModule) {
      // O import() dinâmico do loader é interceptado pelo Vite em dev; via Blob URL funciona sempre.
      const src = await (await fetch(fileset.wasmLoaderPath)).text();
      fileset.wasmLoaderPath = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      const mod = await import(/* @vite-ignore */ fileset.wasmLoaderPath);
      factory = mod.default;
    }
    const build = async (delegate: Delegate) => {
      const common = { runningMode: 'VIDEO' as const };
      prime();
      const face = await FaceLandmarker.createFromOptions(fileset, {
        ...common,
        baseOptions: { modelAssetPath: `${BASE}models/face_landmarker.task`, delegate },
        numFaces: cfg.numFaces,
        minFaceDetectionConfidence: cfg.minDetectionConfidence,
        minFacePresenceConfidence: cfg.minPresenceConfidence,
        minTrackingConfidence: cfg.minTrackingConfidence,
      });
      prime();
      const hand = await HandLandmarker.createFromOptions(fileset, {
        ...common,
        baseOptions: { modelAssetPath: `${BASE}models/hand_landmarker.task`, delegate },
        numHands: maxHands(cfg),
        minHandDetectionConfidence: cfg.minDetectionConfidence,
        minHandPresenceConfidence: cfg.minPresenceConfidence,
        minTrackingConfidence: cfg.minTrackingConfidence,
      });
      return new Detector(face, hand, delegate);
    };
    if (prefer === 'CPU') return build('CPU');
    try {
      return await build('GPU');
    } catch (e) {
      console.warn('[detection] GPU falhou, usando CPU', e);
      return build('CPU');
    }
  }

  /** Reaplica numFaces/numHands/confianças (ex.: depois de mexer no painel). */
  async applyConfig(cfg: Config): Promise<void> {
    const conf = { minTrackingConfidence: cfg.minTrackingConfidence };
    await this.face.setOptions({
      ...conf,
      numFaces: cfg.numFaces,
      minFaceDetectionConfidence: cfg.minDetectionConfidence,
      minFacePresenceConfidence: cfg.minPresenceConfidence,
    });
    await this.hand.setOptions({
      ...conf,
      numHands: maxHands(cfg),
      minHandDetectionConfidence: cfg.minDetectionConfidence,
      minHandPresenceConfidence: cfg.minPresenceConfidence,
    });
  }

  /** Síncrono (a API do MediaPipe é síncrona em modo VIDEO). Use via DetectorClient. */
  detect(image: TexImageSource, w: number, h: number, now: number, handEvery: number): DetectionResult {
    const t0 = performance.now();
    // timestamps têm que ser estritamente crescentes
    const ts = Math.max(Math.round(now), this.lastTs + 1);
    this.lastTs = ts;
    const video = image as HTMLVideoElement;
    const faces = this.face.detectForVideo(video, ts).faceLandmarks.map((l) => toPixels(l, w, h));
    const runHands = this.frame++ % Math.max(1, handEvery) === 0;
    const hr = runHands ? this.hand.detectForVideo(video, ts) : null;
    const hands = hr ? hr.landmarks.map((l) => toPixels(l, w, h)) : null;
    // O MediaPipe rotula supondo imagem espelhada; a nossa entrada não é, então inverte.
    const handedness = hr ? hr.handedness.map((c) => (c[0]?.categoryName === 'Left' ? 'direita' : 'esquerda')) : null;
    return { faces, hands, handedness, ms: performance.now() - t0 };
  }

  close(): void {
    this.face.close();
    this.hand.close();
  }
}
