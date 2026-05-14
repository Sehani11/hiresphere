import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',  // nginx API gateway
        changeOrigin: true,
        ws: true,                         // enable WebSocket proxying for signaling
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
  },
});
