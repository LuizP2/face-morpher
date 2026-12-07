// Loop principal: câmera -> detecção (no ritmo que der) -> cena -> render a cada frame de vídeo.
import './style.css';
import { countCameras, startCamera, stopStream, toCameraError, type CameraState } from './camera';
import { createConfig, type Config } from './config';
import { screenToVideo, type Viewport } from './coords';
import { DetectorClient, type Detections } from './detectorClient';
import { Renderer, type FaceMesh, type Marker } from './renderer';
import { activeTriangles } from './deformation';
import { Scene, type FaceData } from './scene';
import { createUi } from './ui';
import { KEY_POINTS, VERTEX_COUNT } from './mesh';
import type { Vec2 } from './math';
import type { Track } from './tracking';

const cfg = createConfig();
const video = document.getElementById('video') as HTMLVideoElement;
const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const app = document.getElementById('app')!;

let renderer: Renderer;
const scene = new Scene(cfg);
let cam: CameraState | null = null;
let detector: DetectorClient | null = null;
let loading = false;
let running = false;

const stats = { renderFps: 0, detectFps: 0, detectMs: 0, lastRender: 0, lastDetect: 0 };
const ema = (prev: number, v: number, k = 0.1) => (prev ? prev + (v - prev) * k : v);

const ui = createUi(app, cfg, {
  start: () => void start(),
  undo: () => ui.toast(scene.undo() ? 'Desfeito' : 'Nada para desfazer'),
  reset: () => {
    scene.reset();
    ui.toast('Resetado');
  },
  switchCamera: () => void switchCamera(),
  configChanged: (key: keyof Config) => {
    if (['numFaces', 'minDetectionConfidence'].includes(key)) {
      cfg.minPresenceConfidence = cfg.minTrackingConfidence = cfg.minDetectionConfidence;
      detector?.applyConfig(cfg);
    }
    if (key === 'handEvery') cfg.autoHandSkip = false; // escolha manual vence o automático
  },
});

try {
  renderer = new Renderer(canvas);
  ui.showStart();
} catch (e) {
  ui.showStart(e instanceof Error ? e.message : String(e));
}

function viewport(): Viewport {
  return {
    width: canvas.clientWidth,
    height: canvas.clientHeight,
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    mirror: cam?.mirror ?? true,
  };
}

function resize(): void {
  renderer?.resize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio || 1, cfg.maxPixelRatio));
}
new ResizeObserver(resize).observe(canvas);
window.addEventListener('orientationchange', () => setTimeout(resize, 200));

async function openCamera(facing: CameraState['facing']): Promise<void> {
  cam = await startCamera(video, facing, { width: cfg.videoWidth, height: cfg.videoHeight }, cam?.stream);
}

async function start(): Promise<void> {
  if (loading || !renderer) return;
  loading = true;
  try {
    await openCamera('user');
    ui.hideStart();
    resize();
    ui.setCameraSwitch((await countCameras()) > 1);
    if (!running) {
      running = true;
      schedule();
    }
    if (!detector) {
      ui.setStatus('Carregando modelos…');
      detector = await DetectorClient.create(cfg, onDetections);
      ui.setStatus('');
      ui.toast(cfg.touchMode ? 'Arraste o dedo sobre o rosto' : 'Faça uma pinça perto do rosto');
    }
  } catch (e) {
    const err = toCameraError(e);
    const msg = err.kind === 'unknown' && e instanceof Error ? `${err.message} (${e.message})` : err.message;
    ui.setStatus('');
    ui.showStart(msg, 'Tentar de novo');
  } finally {
    loading = false;
  }
}

async function switchCamera(): Promise<void> {
  if (!cam || loading) return;
  loading = true;
  try {
    await openCamera(cam.facing === 'user' ? 'environment' : 'user');
    ui.toast(cam.facing === 'user' ? 'Câmera frontal' : 'Câmera traseira');
  } catch (e) {
    ui.toast(toCameraError(e).message);
  } finally {
    loading = false;
  }
}

// ---------- modo toque (Pointer Events) ----------
const pointerKey = (e: PointerEvent) => `t${e.pointerId}`;
function pointerVideo(e: PointerEvent) {
  const r = canvas.getBoundingClientRect();
  return screenToVideo(viewport(), { x: e.clientX - r.left, y: e.clientY - r.top });
}
canvas.addEventListener('pointerdown', (e) => {
  if (!cfg.touchMode || !cam) return;
  canvas.setPointerCapture(e.pointerId);
  scene.press(pointerKey(e), pointerVideo(e), performance.now());
});
canvas.addEventListener('pointermove', (e) => {
  if (scene.isGrabbing(pointerKey(e))) scene.move(pointerKey(e), pointerVideo(e));
  hoverPointer = e.pointerType === 'mouse' ? pointerVideo(e) : null;
});
canvas.addEventListener('pointerleave', () => (hoverPointer = null));
for (const ev of ['pointerup', 'pointercancel'] as const) {
  canvas.addEventListener(ev, (e) => scene.release(pointerKey(e)));
}

// ---------- loop ----------
const hasVfc = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function schedule(): void {
  if (hasVfc) video.requestVideoFrameCallback(() => tick(performance.now()));
  else requestAnimationFrame(tick);
}

let meshBuffers: Float32Array[] = [];
/** Ganchos só em dev, para os testes e2e. */
const dev = { skipMeshes: false };
if (import.meta.env.DEV) Object.assign(window, { __fm: { scene, cfg, dev, viewport, detector: () => detector } });
function onDetections(res: Detections): void {
  scene.ingestFaces(res.faces, res.ts);
  if (res.hands) scene.ingestHands(res.hands, res.ts, res.handedness ?? []);
  stats.detectMs = ema(stats.detectMs, res.ms);
  if (stats.lastDetect) stats.detectFps = ema(stats.detectFps, 1000 / Math.max(1, res.ts - stats.lastDetect));
  stats.lastDetect = res.ts;
  // perfil leve automático: detecção lenta -> mão em frames alternados
  if (cfg.autoHandSkip && stats.detectMs > 30) cfg.handEvery = Math.max(cfg.handEvery, 2);
}

// ---------- modo "Pontos" ----------
const DOT_RING: Marker['color'] = [0.08, 0.07, 0.06, 0.55];
const DOT: Marker['color'] = [1, 1, 1, 0.95];
const HOVER: Marker['color'] = [0.2, 1, 0.45, 0.55];
/** Posição do mouse (sem clicar) no modo toque, para destacar o ponto que seria agarrado. */
let hoverPointer: Vec2 | null = null;

function guideMarkers(faces: Track<FaceData>[], meshes: FaceMesh[], now: number): Marker[] {
  const out: Marker[] = [];
  const at = (v: Float32Array, i: number) => ({ x: v[i * 4], y: v[i * 4 + 1] });
  faces.forEach((_, f) => {
    const v = meshes[f]?.vertices;
    if (!v) return;
    for (const i of KEY_POINTS) out.push({ ...at(v, i), size: 15, color: DOT_RING }, { ...at(v, i), size: 9, color: DOT });
  });
  // onde cada mão (pinça aberta) ou o mouse agarraria agora
  const probes: Vec2[] = [...scene.hands.tracks.values()]
    .filter((t) => t.data.landmarks && now - t.lastSeen < 300 && !scene.isGrabbing(`h${t.id}`))
    .map((t) => t.data.point);
  if (hoverPointer && cfg.touchMode) probes.push(hoverPointer);
  for (const p of probes) {
    const hit = scene.findGrab(p, now);
    const f = hit ? faces.indexOf(hit.t) : -1;
    const v = meshes[f]?.vertices;
    if (hit && v) out.push({ ...at(v, hit.index), size: 30, color: HOVER }, { ...at(v, hit.index), size: 10, color: DOT });
  }
  return out;
}

function tick(now: number): void {
  schedule();
  if (video.readyState < 2 || !renderer) return;
  if (stats.lastRender) stats.renderFps = ema(stats.renderFps, 1000 / Math.max(1, now - stats.lastRender));
  stats.lastRender = now;

  // a detecção roda no ritmo dela (worker); o render usa os últimos landmarks
  void detector?.submit(video, now, cfg.handEvery);
  scene.prune(now);

  const faces = scene.visibleFaces(now);
  while (meshBuffers.length < faces.length) meshBuffers.push(new Float32Array(VERTEX_COUNT * 4));
  const layout = scene.layout;
  const meshes: FaceMesh[] =
    dev.skipMeshes || !layout
      ? []
      : faces.map((t, i) => ({
          vertices: scene.vertices(t.data, meshBuffers[i]),
          triangles: activeTriangles(layout.triangles, t.data.deform.disp),
        }));

  const markers: Marker[] = cfg.showPoints ? guideMarkers(faces, meshes, now) : [];
  for (const t of scene.hands.tracks.values()) {
    if (!t.data.landmarks || now - t.lastSeen > 300) continue;
    const grabbing = scene.isGrabbing(`h${t.id}`);
    const color: Marker['color'] = grabbing ? [0.2, 1, 0.4, 0.9] : t.data.pinch.closed ? [1, 0.6, 0.2, 0.9] : [1, 1, 1, 0.6];
    markers.push({ ...t.data.point, size: t.data.pinch.closed ? 26 : 16, color });
  }

  renderer.draw(video, viewport(), scene.layout, meshes, cfg.showMesh, markers);

  const hands = [...scene.hands.tracks.values()]
    .map((t) => `${t.data.side} ${t.data.pinch.closed ? 'FECHADA' : 'aberta'} (${t.data.pinch.ratio.toFixed(2)}) ${t.data.status}`)
    .join('\n    ');
  ui.setStats(
    `render ${stats.renderFps.toFixed(0)} fps | detecção ${stats.detectFps.toFixed(0)} fps (${stats.detectMs.toFixed(0)} ms)\n` +
      `delegate ${detector?.delegate ?? '…'} (${detector?.mode ?? '…'}) | vídeo ${video.videoWidth}x${video.videoHeight} | mão a cada ${cfg.handEvery}\n` +
      `rostos ${faces.length} (rastreados ${scene.faces.tracks.size}) | undo ${scene.history.size}\n` +
      `mãos: ${hands || '-'}`,
  );
}

window.addEventListener('pagehide', () => stopStream(cam?.stream));
