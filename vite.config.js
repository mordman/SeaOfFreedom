import { defineConfig } from 'vite';

// @dimforge/rapier3d-compat инлайнит WASM как base64, поэтому отдельный wasm-плагин не нужен.
// Мы исключаем пакет из предусборки esbuild, чтобы Vite отдавал его как обычный ES-модуль:
// это гарантирует корректную инициализацию WASM и в dev, и в production-сборке.
export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173
  },
  preview: {
    host: '0.0.0.0',
    port: 4173
  },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 4096
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat']
  }
});
