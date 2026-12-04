// Copia o runtime WASM do tasks-vision para public/wasm (sem CDN em runtime).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const src = `${root}node_modules/@mediapipe/tasks-vision/wasm`;
const dst = `${root}public/wasm`;
if (!existsSync(src)) {
  console.warn('[copy-wasm] @mediapipe/tasks-vision ainda não instalado, pulando.');
} else {
  mkdirSync(dst, { recursive: true });
  cpSync(src, dst, { recursive: true });
  console.log('[copy-wasm] wasm copiado para public/wasm');
}
