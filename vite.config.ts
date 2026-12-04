import { defineConfig } from 'vitest/config';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig({
  // no GitHub Pages o site fica em /face-morpher/
  base: process.env.BASE_PATH ?? '/',
  plugins: [basicSsl()],
  server: { host: true },
  preview: { host: true },
  test: { environment: 'happy-dom', include: ['tests/**/*.test.ts'] },
});
