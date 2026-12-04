import { defineConfig } from 'vitest/config';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig({
  plugins: [basicSsl()],
  server: { host: true },
  preview: { host: true },
  test: { environment: 'happy-dom', include: ['tests/**/*.test.ts'] },
});
