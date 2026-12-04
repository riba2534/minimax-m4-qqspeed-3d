import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 相对路径，站点放在任何子路径下都能跑
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: { main: 'index.html' } },
  },
  server: { host: '127.0.0.1' },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
