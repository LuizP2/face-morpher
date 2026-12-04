// Teste ponta a ponta no Chromium headless com câmera falsa (foto de teste do MediaPipe num
// canvas animável). Uso: node e2e/run.mjs   (sobe o Vite sozinho)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

// imagens de teste oficiais do MediaPipe (baixadas na primeira execução)
const ASSETS = new URL('./assets/', import.meta.url).pathname;
mkdirSync(ASSETS, { recursive: true });
for (const name of ['portrait.jpg', 'thumb_up.jpg']) {
  if (existsSync(ASSETS + name)) continue;
  const res = await fetch(`https://storage.googleapis.com/mediapipe-assets/${name}`);
  writeFileSync(ASSETS + name, Buffer.from(await res.arrayBuffer()));
}

const server = spawn('node_modules/.bin/vite', ['--port', '5199', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => /Local/.test(String(d)) && res());
  setTimeout(() => rej(new Error('vite não subiu')), 20000);
});

const fakeCam = () => {
  window.__cam = { mode: 'one', dx: 0, dy: 0, s: 1 };
  navigator.mediaDevices.getUserMedia = async () => {
    const img = new Image();
    img.src = '/e2e/assets/portrait.jpg';
    await img.decode();
    const hand = new Image();
    hand.src = '/e2e/assets/thumb_up.jpg';
    await hand.decode();
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const g = c.getContext('2d');
    const put = (cx, cy, h) => g.drawImage(img, cx - (h * 820) / 1024 / 2, cy - h / 2, (h * 820) / 1024, h);
    setInterval(() => {
      const { mode, dx, dy, s } = window.__cam;
      g.fillStyle = '#556';
      g.fillRect(0, 0, 640, 480);
      if (mode === 'hand') g.drawImage(hand, 0, 0, 640, 480);
      else if (mode === 'one') put(320 + dx, 240 + dy, 520 * s);
      else {
        // só a cabeça (recorte 380x460 da foto), uma de cada lado
        const w = 260 * s, h = (w * 460) / 380;
        g.drawImage(img, 220, 0, 380, 460, 170 + dx - w / 2, 240 + dy - h / 2, w, h);
        g.drawImage(img, 220, 0, 380, 460, 470 - dx - w / 2, 240 + dy - h / 2, w, h);
      }
    }, 33);
    return c.captureStream(30);
  };
};

const log = (...a) => console.log('[e2e]', ...a);
let failures = 0;
const check = (ok, msg) => {
  log(ok ? 'OK  ' : 'FAIL', msg);
  if (!ok) failures++;
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  page.on('console', (m) => m.type() === 'error' && log('console.error:', m.text()));
  page.on('pageerror', (e) => log('pageerror:', e.message));
  await page.addInitScript(fakeCam);
  await page.goto('https://localhost:5199/');
  await page.screenshot({ path: OUT + '0-start.png' });
  await page.getByRole('button', { name: 'Iniciar câmera' }).click();

  const state = () =>
    page.evaluate(() => {
      const { scene, viewport, detector } = window.__fm;
      const now = performance.now();
      const faces = scene.visibleFaces(now).map((t) => {
        const vp = viewport();
        const s = Math.max(vp.width / vp.videoWidth, vp.height / vp.videoHeight);
        const ox = (vp.width - vp.videoWidth * s) / 2;
        const oy = (vp.height - vp.videoHeight * s) / 2;
        const toScreen = (x, y) => ({ x: vp.mirror ? vp.width - (ox + x * s) : ox + x * s, y: oy + y * s });
        let maxDisp = 0;
        for (let i = 0; i < t.data.deform.disp.length; i += 2)
          maxDisp = Math.max(maxDisp, Math.hypot(t.data.deform.disp[i], t.data.deform.disp[i + 1]));
        return {
          id: t.id,
          nose: toScreen(t.data.base[2], t.data.base[3]),
          cheek: toScreen(t.data.base[234 * 2], t.data.base[234 * 2 + 1]),
          scale: t.data.frame.scale,
          maxDisp,
        };
      });
      return { faces, delegate: `${detector()?.delegate} (${detector()?.mode})`, history: scene.history.size };
    });
  const waitFaces = (n) =>
    page.waitForFunction((n) => window.__fm?.detector() && window.__fm.scene.visibleFaces(performance.now()).length === n, n, {
      timeout: 90000,
    });

  await waitFaces(1);
  let st = await state();
  log('delegate:', st.delegate);
  check(st.faces.length === 1, 'detectou 1 rosto');

  // 1) sem deformação a imagem tem que ser idêntica ao vídeo (espera o toast sumir)
  await page.waitForTimeout(1800);
  await page.evaluate(() => (window.__fm.dev.skipMeshes = true));
  await page.waitForTimeout(300);
  const a = await page.screenshot({ path: OUT + '1a-video.png' });
  await page.evaluate(() => (window.__fm.dev.skipMeshes = false));
  await page.waitForTimeout(300);
  const b = await page.screenshot({ path: OUT + '1b-mesh.png' });
  const diff = await page.evaluate(
    async ([a, b]) => {
      const load = async (s) => {
        const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
        const c = new OffscreenCanvas(im.width, im.height);
        const g = c.getContext('2d');
        g.drawImage(im, 0, 0);
        return g.getImageData(0, 0, im.width, im.height).data;
      };
      const [x, y] = [await load(a), await load(b)];
      let max = 0, sum = 0, big = 0;
      for (let i = 0; i < x.length; i += 4)
        for (let k = 0; k < 3; k++) {
          const d = Math.abs(x[i + k] - y[i + k]);
          max = Math.max(max, d);
          sum += d;
          if (d > 8) big++;
        }
      return { max, mean: sum / (x.length * 0.75), big };
    },
    [a.toString('base64'), b.toString('base64')],
  );
  log('diff vídeo x malha:', diff);
  check(diff.mean < 0.5 && diff.big < 50, 'render da malha sem deformação é idêntico ao vídeo');

  // 2) arrasto no modo toque
  await page.getByRole('button', { name: /Toque/ }).click();
  st = await state();
  const n = st.faces[0].nose;
  await page.mouse.move(n.x, n.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(n.x + i * 4, n.y + i * 2);
  await page.mouse.up();
  const c = st.faces[0].cheek;
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(c.x - i * 5, c.y);
  await page.mouse.up();
  await page.waitForTimeout(200);
  await page.screenshot({ path: OUT + '2-deformed.png' });
  await page.evaluate(() => (window.__fm.cfg.showMesh = true));
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + '2b-deformed-mesh.png', clip: { x: 40, y: 0, width: 350, height: 360 } });
  await page.evaluate(() => (window.__fm.cfg.showMesh = false));
  st = await state();
  const id0 = st.faces[0].id;
  check(st.faces[0].maxDisp > 0.2 && st.history === 2, `deformou (max ${st.faces[0].maxDisp.toFixed(2)}, undo ${st.history})`);

  // 3) acompanha o rosto ao mover e afastar
  await page.evaluate(() => Object.assign(window.__cam, { dx: -60, dy: 20, s: 0.7 }));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + '3-moved.png' });
  st = await state();
  check(st.faces[0]?.id === id0 && st.faces[0].maxDisp > 0.2, `deformação mantida no mesmo ID após mover/afastar ${JSON.stringify(st.faces)} id0=${id0}`);

  // 4) undo e reset
  await page.getByRole('button', { name: /Desfazer/ }).click();
  check((await state()).history === 1, 'undo desfez 1 arrasto');
  await page.keyboard.press('r');
  check((await state()).faces[0].maxDisp === 0, 'reset (tecla R) zerou');

  // 5) duas pessoas, deformação independente
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => Object.assign(window.__cam, { mode: 'two', dx: 0, dy: 0, s: 1 }));
  await waitFaces(2);
  await page.waitForTimeout(500);
  st = await state();
  // em retrato o "cover" corta as laterais: usa o rosto que está na tela
  const left = st.faces.find((f) => f.nose.x > 0 && f.nose.x < 640);
  await page.mouse.move(left.nose.x, left.nose.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(left.nose.x, left.nose.y - i * 3);
  await page.mouse.up();
  await page.waitForTimeout(300);
  st = await state();
  const L = st.faces.find((f) => f.id === left.id);
  const R = st.faces.find((f) => f.id !== left.id);
  check(st.faces.length === 2 && L?.maxDisp > 0.1 && R?.maxDisp === 0, `dois rostos com deformações independentes ${JSON.stringify(st.faces)}`);
  await page.evaluate(() => (window.__fm.cfg.showMesh = true));
  await page.getByRole('button', { name: /Debug/ }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: OUT + '5-two-faces-debug.png' });

  const fps = await page.evaluate(async () => {
    const v = document.getElementById('video');
    let n = 0;
    const t0 = performance.now();
    await new Promise((res) => { const f = () => (++n < 30 ? v.requestVideoFrameCallback(f) : res()); v.requestVideoFrameCallback(f); });
    return (n * 1000) / (performance.now() - t0);
  });
  log('frames de vídeo/s na página:', fps.toFixed(1), '|', await page.locator('.stats').textContent());

  // 6) paisagem
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: OUT + '6-landscape.png' });
  st = await state();
  check(st.faces.length === 2, 'continua rastreando em paisagem');

  // 7) HandLandmarker detecta mão (no worker)
  await page.evaluate(() => Object.assign(window.__cam, { mode: 'hand' }));
  const gotHand = await page
    .waitForFunction(() => window.__fm.scene.hands.tracks.size > 0, null, { timeout: 30000 })
    .then(() => true, () => false);
  await page.screenshot({ path: OUT + '7-hand.png' });
  check(gotHand, 'mão detectada (indicador da pinça na tela)');
} finally {
  await browser.close();
  server.kill();
}
log(failures ? `${failures} falha(s)` : 'tudo certo');
process.exit(failures ? 1 : 0);
