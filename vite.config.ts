import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 5185, host: true },
  // havok は wasm を import.meta.url で探すので、事前まとめから外す
  optimizeDeps: { exclude: ['@babylonjs/havok'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
