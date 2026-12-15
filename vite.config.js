import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base lets the same build run on GitHub Pages project paths,
  // custom domains and local preview servers without changes.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});
