// Baixa os modelos .task oficiais para public/models (versão fixa "1").
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const base = 'https://storage.googleapis.com/mediapipe-models';
const models = {
  'face_landmarker.task': `${base}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
  'hand_landmarker.task': `${base}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
};
const dir = fileURLToPath(new URL('../public/models/', import.meta.url));
mkdirSync(dir, { recursive: true });
for (const [name, url] of Object.entries(models)) {
  if (existsSync(dir + name) && !process.argv.includes('--force')) {
    console.log(`[models] ${name} já existe`);
    continue;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(dir + name, Buffer.from(await res.arrayBuffer()));
  console.log(`[models] ${name} baixado`);
}
