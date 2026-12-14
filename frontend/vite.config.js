import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the API runs on :5000. The proxy keeps everything on one
// origin, so no tokens ever need to cross origins and SSE / WebSocket work.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:5000', changeOrigin: false },
      '/ws': { target: 'ws://localhost:5000', ws: true },
    },
  },
});
