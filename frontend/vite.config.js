import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rollupOptions: {
      input: ['index.html', 'sports-demo.html'],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000' },
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy: { '/api': process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000' },
  },
});
