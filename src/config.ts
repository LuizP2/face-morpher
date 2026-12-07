// Todos os parâmetros ajustáveis num só lugar. O painel de debug edita este objeto ao vivo.

export interface Config {
  numFaces: number;
  /** Roda o HandLandmarker 1 a cada N frames de detecção (1 = todo frame). */
  handEvery: number;
  /** Se true, passa para handEvery=2 sozinho quando a detecção fica lenta. */
  autoHandSkip: boolean;
  minDetectionConfidence: number;
  minPresenceConfidence: number;
  minTrackingConfidence: number;

  pinchClose: number;
  pinchOpen: number;
  pinchConfirmFrames: number;

  /** Sigma do pincel gaussiano, em distâncias entre os olhos. */
  brushRadius: number;
  /** Raio para "agarrar" um vértice, em distâncias entre os olhos. */
  grabRadius: number;
  /** Deslocamento máximo por vértice, em distâncias entre os olhos. */
  maxDisplacement: number;

  innerRingScale: number;
  outerRingScale: number;

  euroMinCutoff: number;
  euroBeta: number;
  euroDCutoff: number;

  faceGraceMs: number;
  /** Distância máx. (em tamanhos de rosto) para associar o mesmo ID entre frames. */
  trackMaxDist: number;

  videoWidth: number;
  videoHeight: number;
  maxPixelRatio: number;

  showMesh: boolean;
  /** Mostra os pontos-guia e o ponto que a mão/mouse agarraria. */
  showPoints: boolean;
  touchMode: boolean;
}

export const isMobileDevice = (): boolean =>
  typeof navigator !== 'undefined' &&
  (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches));

export function createConfig(mobile = isMobileDevice()): Config {
  return {
    numFaces: mobile ? 2 : 3,
    handEvery: mobile ? 2 : 1,
    autoHandSkip: true,
    minDetectionConfidence: 0.4,
    minPresenceConfidence: 0.4,
    minTrackingConfidence: 0.4,
    pinchClose: 0.25,
    pinchOpen: 0.35,
    pinchConfirmFrames: 2,
    brushRadius: 0.45,
    grabRadius: 0.9,
    maxDisplacement: 1.2,
    innerRingScale: 1.4,
    outerRingScale: 1.9,
    euroMinCutoff: 1.2,
    euroBeta: 0.02,
    euroDCutoff: 1.0,
    faceGraceMs: 3000,
    trackMaxDist: 1.5,
    videoWidth: 640,
    videoHeight: 480,
    maxPixelRatio: mobile ? 1.5 : 2,
    showMesh: false,
    showPoints: false,
    touchMode: mobile,
  };
}

export const maxHands = (cfg: Config): number => Math.min(cfg.numFaces * 2, 4);
