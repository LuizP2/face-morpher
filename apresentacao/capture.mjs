// Gera as imagens da apresentação rodando o app de verdade (dev server) sobre fotos
// placeholder, com câmera falsa. Uso: node apresentacao/capture.mjs
// Fotos: e2e/assets/u*.jpg (Unsplash, placeholder). Saída: apresentacao/img/*.png
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const OUT = new URL('./img/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

// fotos placeholder do Unsplash (licença Unsplash), baixadas na primeira execução
const ASSETS = new URL('../e2e/assets/', import.meta.url).pathname;
mkdirSync(ASSETS, { recursive: true });
const PHOTOS = { u2: '1507003211169-0a1dd7228f2d', u5: '1531123897727-8f129e1688ce', u11: '1531746020798-e6953c6e8e04' };
for (const [name, id] of Object.entries(PHOTOS)) {
  if (existsSync(`${ASSETS}${name}.jpg`)) continue;
  const res = await fetch(`https://images.unsplash.com/photo-${id}?w=720&q=80`);
  writeFileSync(`${ASSETS}${name}.jpg`, Buffer.from(await res.arrayBuffer()));
}

const server = spawn('node_modules/.bin/vite', ['--port', '5197', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => /Local/.test(String(d)) && res());
  setTimeout(() => rej(new Error('vite não subiu')), 20000);
});

// câmera falsa: desenha uma lista de fotos recortadas num canvas 640x480
const fakeCam = () => {
  window.__cam = { items: [], size: [480, 640] };
  const cache = {};
  const load = (src) =>
    (cache[src] ??= new Promise((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.src = src;
    }));
  navigator.mediaDevices.getUserMedia = async () => {
    const c = document.createElement('canvas');
    [c.width, c.height] = window.__cam.size;
    const g = c.getContext('2d');
    const imgs = {};
    setInterval(async () => {
      g.fillStyle = window.__cam.bg ?? '#2a2a30';
      g.fillRect(0, 0, c.width, c.height);
      for (const it of window.__cam.items) {
        const im = (imgs[it.src] ??= await load(it.src));
        const w = it.w;
        const h = (w * im.height) / im.width;
        g.save();
        if (it.clip) { g.beginPath(); g.rect(...it.clip); g.clip(); }
        g.translate(it.x, it.y);
        g.rotate(it.rot ?? 0);
        g.drawImage(im, -w / 2, -h / 2, w, h);
        g.restore();
      }
    }, 33);
    return c.captureStream(30);
  };
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 480, height: 640 }, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.addInitScript(fakeCam);
await page.goto('https://localhost:5197/');
await page.getByRole('button', { name: 'Iniciar câmera' }).click();
await page.addStyleTag({ content: '.ui{display:none!important}' });
await page.waitForFunction(() => window.__fm?.detector());

const setItems = (items) => page.evaluate((items) => (window.__cam.items = items), items);
const waitFaces = (n) =>
  page.waitForFunction((n) => window.__fm.scene.visibleFaces(performance.now()).length === n, n, { timeout: 60000 });
const settle = () => page.waitForTimeout(2500);
const shot = (name) => page.screenshot({ path: OUT + name + '.png' });
const mesh = (on) => page.evaluate((on) => (window.__fm.cfg.showMesh = on), on);
const reset = () => page.evaluate(() => window.__fm.scene.reset());

/**
 * Arrasta um vértice do rosto `face` (0 = mais à esquerda NA TELA) por (dx, dy) em
 * distâncias entre os olhos, em coordenadas de TELA (o vídeo é espelhado).
 */
const drag = (face, vtx, dx, dy, brush = 0.45) =>
  page.evaluate(
    ([face, vtx, dx, dy, brush]) => {
      const { scene, cfg } = window.__fm;
      cfg.brushRadius = brush;
      const faces = scene.visibleFaces(performance.now()).sort((a, b) => b.data.frame.origin.x - a.data.frame.origin.x);
      const d = faces[face].data;
      const v = scene.vertices(d);
      const x = v[vtx * 4];
      const y = v[vtx * 4 + 1];
      const s = d.frame.scale;
      scene.press('cap', { x, y });
      for (let i = 1; i <= 16; i++) scene.move('cap', { x: x - (dx * s * i) / 16, y: y + (dy * s * i) / 16 });
      scene.release('cap');
      cfg.brushRadius = 0.45;
    },
    [face, vtx, dx, dy, brush],
  );
// repete o arrasto em passos (cada arrasto é limitado a ~1.5 sigma)
const pull = async (face, vtx, dx, dy, times, brush) => {
  for (let i = 0; i < times; i++) await drag(face, vtx, dx, dy, brush);
};

// landmarks do MediaPipe usados: 1 nariz, 152 queixo, 10 testa, 234/454 laterais do rosto,
// 61/291 cantos da boca
const NOSE = 1, CHIN = 152, FOREHEAD = 10, SIDE_L = 454, SIDE_R = 234, MOUTH_L = 291, MOUTH_R = 61;

// ---- 1) uma pessoa: antes / malha / depois (vídeo em pé, como no celular) ----
const p5 = { src: '/e2e/assets/u5.jpg', x: 240, y: 330, w: 480 };
await setItems([p5]);
await waitFaces(1);
await settle();
await shot('a-antes');
await mesh(true);
await page.waitForTimeout(300);
await shot('a-malha');
await mesh(false);
await pull(0, NOSE, -0.55, 0.1, 3, 0.35); // nariz esticado para a esquerda da tela
await pull(0, SIDE_L, -0.5, 0, 2, 0.5); // lateral esquerda para fora
await pull(0, SIDE_R, 0.5, 0, 2, 0.5); // lateral direita para fora
await page.waitForTimeout(300);
await shot('a-depois');

// ---- 2) a deformação acompanha: mais perto+inclinada, mais longe+inclinada ----
await page.evaluate(() => (window.__cam.bg = '#9a3a3f')); // cor da parede da foto
await setItems([{ ...p5, x: 250, y: 360, w: 600, rot: 0.16 }]);
await settle();
await shot('b-move-1');
await setItems([{ ...p5, x: 225, y: 300, w: 470, rot: -0.14 }]);
await settle();
await shot('b-move-2');
await page.evaluate(() => (window.__cam.bg = null));
await reset();

// ---- 3) duas pessoas lado a lado (vídeo deitado) ----
await page.setViewportSize({ width: 640, height: 480 });
await page.evaluate(() => (window.__cam.size = [640, 480]));
await page.evaluate(() => window.__fm.cam?.stream);
// reabre a câmera com o novo tamanho
await page.evaluate(async () => {
  const v = document.getElementById('video');
  v.srcObject = await navigator.mediaDevices.getUserMedia({});
  await v.play();
});
await setItems([
  { src: '/e2e/assets/u2.jpg', x: 160, y: 250, w: 340, clip: [0, 0, 320, 480] },
  { src: '/e2e/assets/u11.jpg', x: 480, y: 250, w: 400, clip: [320, 0, 320, 480] },
]);
await waitFaces(2);
await settle();
await shot('c-duas-antes');
// face 0 = esquerda NA TELA (vídeo espelhado) = u11
await pull(0, FOREHEAD, 0, -0.5, 3, 0.6); // testa alta
await pull(1, SIDE_L, -0.5, 0.1, 2, 0.55); // bochechas largas
await pull(1, SIDE_R, 0.5, 0.1, 2, 0.55);
await pull(1, CHIN, 0, 0.5, 2, 0.45); // queixo comprido
await page.waitForTimeout(300);
await shot('c-duas-depois');
await reset();

await browser.close();
server.kill();
console.log('ok');
