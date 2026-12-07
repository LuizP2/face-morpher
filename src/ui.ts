// Interface em DOM puro: tela inicial, barra de botões, painel de debug com sliders, atalhos.
import type { Config } from './config';

export interface UiHandlers {
  start(): void;
  undo(): void;
  reset(): void;
  switchCamera(): void;
  /** Chamado quando um parâmetro muda no painel (o valor já está em cfg). */
  configChanged(key: keyof Config): void;
}

type NumKey = { [K in keyof Config]: Config[K] extends number ? K : never }[keyof Config];

interface SliderDef {
  key: NumKey;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const SLIDERS: SliderDef[] = [
  { key: 'pinchClose', label: 'Pinça fecha <', min: 0.05, max: 0.6, step: 0.01 },
  { key: 'pinchOpen', label: 'Pinça abre >', min: 0.1, max: 0.8, step: 0.01 },
  { key: 'pinchConfirmFrames', label: 'Frames de confirmação', min: 1, max: 6, step: 1 },
  { key: 'brushRadius', label: 'Raio do pincel', min: 0.15, max: 1.2, step: 0.01 },
  { key: 'grabRadius', label: 'Raio de captura', min: 0.2, max: 2, step: 0.05 },
  { key: 'maxDisplacement', label: 'Deslocamento máx.', min: 0.2, max: 3, step: 0.05 },
  { key: 'innerRingScale', label: 'Anel interno', min: 1.1, max: 1.8, step: 0.05 },
  { key: 'outerRingScale', label: 'Anel externo', min: 1.5, max: 2.8, step: 0.05 },
  { key: 'euroMinCutoff', label: 'One Euro min cutoff', min: 0.05, max: 5, step: 0.05 },
  { key: 'euroBeta', label: 'One Euro beta', min: 0, max: 0.2, step: 0.002 },
  { key: 'euroDCutoff', label: 'One Euro d cutoff', min: 0.1, max: 5, step: 0.1 },
  { key: 'numFaces', label: 'Máx. rostos', min: 1, max: 4, step: 1 },
  { key: 'handEvery', label: 'Mão a cada N frames', min: 1, max: 4, step: 1 },
  { key: 'minDetectionConfidence', label: 'Confiança mínima', min: 0.1, max: 0.9, step: 0.05 },
];

const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children);
  return el;
};

export interface Ui {
  root: HTMLElement;
  showStart(message?: string, buttonLabel?: string): void;
  hideStart(): void;
  setStatus(text: string): void;
  setStats(text: string): void;
  setTouchMode(on: boolean): void;
  setCameraSwitch(visible: boolean): void;
  toast(text: string): void;
  syncSliders(): void;
}

export function createUi(container: HTMLElement, cfg: Config, on: UiHandlers): Ui {
  const btn = (label: string, title: string, onClick: () => void) =>
    h('button', { type: 'button', className: 'btn', title, onclick: onClick }, label);

  // tela inicial
  const startMsg = h('p', { className: 'start-msg' });
  const startBtn = btn('Iniciar câmera', 'Iniciar câmera', () => on.start());
  const start = h(
    'div',
    { className: 'start' },
    h('h1', {}, 'Face Morpher'),
    h('p', {}, 'Faça uma pinça perto do rosto e arraste para deformar. No celular, use o modo toque.'),
    startBtn,
    startMsg,
  );

  // barra de baixo
  const touchBtn = btn('', 'Modo toque', () => {
    cfg.touchMode = !cfg.touchMode;
    sync();
    on.configChanged('touchMode');
  });
  const camBtn = btn('⇄ Câmera', 'Trocar câmera', () => on.switchCamera());
  const pointsBtn = btn('◉ Pontos', 'Mostrar pontos para puxar (P)', () => togglePoints());
  const debugBtn = btn('⚙ Debug', 'Painel de debug (D)', () => toggleDebug());
  const bar = h(
    'div',
    { className: 'bar' },
    btn('↶ Desfazer', 'Desfazer (Z)', () => on.undo()),
    btn('⟲ Resetar', 'Resetar (R)', () => on.reset()),
    camBtn,
    touchBtn,
    pointsBtn,
    debugBtn,
  );

  // painel de debug
  const stats = h('pre', { className: 'stats' });
  const inputs = new Map<NumKey, [HTMLInputElement, HTMLSpanElement]>();
  const rows = SLIDERS.map((s) => {
    const out = h('span', { className: 'val' });
    const input = h('input', { type: 'range', min: String(s.min), max: String(s.max), step: String(s.step) });
    input.dataset.key = s.key;
    input.oninput = () => {
      cfg[s.key] = Number(input.value);
      out.textContent = input.value;
      on.configChanged(s.key);
    };
    inputs.set(s.key, [input, out]);
    return h('label', { className: 'row' }, h('span', {}, s.label), input, out);
  });
  const meshBox = h('input', { type: 'checkbox' });
  meshBox.onchange = () => {
    cfg.showMesh = meshBox.checked;
    on.configChanged('showMesh');
  };
  const panel = h(
    'div',
    { className: 'debug hidden' },
    stats,
    h('label', { className: 'row' }, h('span', {}, 'Mostrar malha/landmarks'), meshBox),
    ...rows,
  );

  const status = h('div', { className: 'status hidden' });
  const toastEl = h('div', { className: 'toast' });
  const root = h('div', { className: 'ui' }, start, status, panel, toastEl, bar);
  container.append(root);

  function syncSliders(): void {
    for (const [key, [input, out]] of inputs) {
      input.value = String(cfg[key]);
      out.textContent = String(cfg[key]);
    }
    meshBox.checked = cfg.showMesh;
  }
  function sync(): void {
    touchBtn.textContent = cfg.touchMode ? '☝ Toque: ON' : '☝ Toque: OFF';
    touchBtn.classList.toggle('on', cfg.touchMode);
    syncSliders();
  }
  function togglePoints(): void {
    cfg.showPoints = !cfg.showPoints;
    pointsBtn.classList.toggle('on', cfg.showPoints);
    on.configChanged('showPoints');
  }
  function toggleDebug(): void {
    const hidden = panel.classList.toggle('hidden');
    debugBtn.classList.toggle('on', !hidden);
  }
  let toastTimer = 0;

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
    const k = e.key.toLowerCase();
    if (k === 'r' && !e.ctrlKey && !e.metaKey) on.reset();
    else if (k === 'z') on.undo();
    else if (k === 'd') toggleDebug();
    else if (k === 'p') togglePoints();
    else return;
    e.preventDefault();
  });

  sync();
  return {
    root,
    showStart(message = '', label = 'Iniciar câmera') {
      start.classList.remove('hidden');
      bar.classList.add('hidden');
      startMsg.textContent = message;
      startBtn.textContent = label;
      startBtn.disabled = false;
    },
    hideStart() {
      start.classList.add('hidden');
      bar.classList.remove('hidden');
    },
    setStatus(text) {
      status.textContent = text;
      status.classList.toggle('hidden', !text);
    },
    setStats(text) {
      if (!panel.classList.contains('hidden')) stats.textContent = text;
    },
    setTouchMode(onOff) {
      cfg.touchMode = onOff;
      sync();
    },
    setCameraSwitch(visible) {
      camBtn.classList.toggle('hidden', !visible);
    },
    toast(text) {
      toastEl.textContent = text;
      toastEl.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 1400);
    },
    syncSliders,
  };
}
