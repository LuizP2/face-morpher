import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraError, startCamera, toCameraError } from '../src/camera';
import { createConfig } from '../src/config';
import { createUi, SLIDERS } from '../src/ui';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('camera', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'unavailable'],
    ['OverconstrainedError', 'unavailable'],
    ['NotReadableError', 'busy'],
    ['Weird', 'unknown'],
  ])('%s -> %s', (name, kind) => {
    expect(toCameraError({ name }).kind).toBe(kind);
  });

  it('pede 640x480 ideal + facingMode e espelha só a frontal', async () => {
    const track = { getSettings: () => ({ facingMode: 'environment' }), stop: vi.fn() };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
    const gum = vi.fn().mockResolvedValue(stream);
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true });
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { value: 4 });
    Object.defineProperty(video, 'srcObject', { value: null, writable: true });
    video.play = vi.fn().mockResolvedValue(undefined);
    const st = await startCamera(video, 'environment', { width: 640, height: 480 });
    expect(gum.mock.calls[0][0].video).toMatchObject({ facingMode: { ideal: 'environment' }, width: { ideal: 640 } });
    expect(st.mirror).toBe(false);
    expect(video.playsInline && video.muted).toBe(true);
  });

  it('permissão negada vira mensagem clara', async () => {
    const gum = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true });
    const err = await startCamera(document.createElement('video'), 'user', { width: 640, height: 480 }).catch((e) => e);
    expect(err).toBeInstanceOf(CameraError);
    expect((err as CameraError).message).toMatch(/Permissão/);
  });
});

describe('ui', () => {
  const handlers = () => ({ start: vi.fn(), undo: vi.fn(), reset: vi.fn(), switchCamera: vi.fn(), configChanged: vi.fn() });
  const btnByText = (re: RegExp) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''))!;

  it('tela inicial -> botão chama start; mensagem de erro aparece', () => {
    const on = handlers();
    const ui = createUi(document.body, createConfig(false), on);
    ui.showStart('Permissão negada', 'Tentar de novo');
    expect(document.body.textContent).toContain('Permissão negada');
    btnByText(/Tentar de novo/).click();
    expect(on.start).toHaveBeenCalled();
  });

  it('botões e atalhos R/Z chamam reset/undo', () => {
    const on = handlers();
    createUi(document.body, createConfig(false), on);
    btnByText(/Resetar/).click();
    btnByText(/Desfazer/).click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z' }));
    expect(on.reset).toHaveBeenCalledTimes(2);
    expect(on.undo).toHaveBeenCalledTimes(2);
  });

  it('botão Pontos e tecla P alternam cfg.showPoints', () => {
    const cfg = createConfig(false);
    const on = handlers();
    createUi(document.body, cfg, on);
    btnByText(/Pontos/).click();
    expect(cfg.showPoints).toBe(true);
    expect(btnByText(/Pontos/).classList.contains('on')).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p' }));
    expect(cfg.showPoints).toBe(false);
    expect(on.configChanged).toHaveBeenCalledWith('showPoints');
  });

  it('toggle de toque altera cfg e o rótulo', () => {
    const cfg = createConfig(false);
    createUi(document.body, cfg, handlers());
    btnByText(/Toque: OFF/).click();
    expect(cfg.touchMode).toBe(true);
    expect(btnByText(/Toque: ON/)).toBeTruthy();
  });

  it('sliders editam a config ao vivo', () => {
    const cfg = createConfig(false);
    const on = handlers();
    createUi(document.body, cfg, on);
    const inputs = document.querySelectorAll<HTMLInputElement>('input[type=range]');
    expect(inputs).toHaveLength(SLIDERS.length);
    const brush = [...inputs].find((i) => i.dataset.key === 'brushRadius')!;
    brush.value = '0.8';
    brush.dispatchEvent(new Event('input'));
    expect(cfg.brushRadius).toBe(0.8);
    expect(on.configChanged).toHaveBeenCalledWith('brushRadius');
  });
});
