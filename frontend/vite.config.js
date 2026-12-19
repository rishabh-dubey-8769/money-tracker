import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    allowedHosts: ['.devtunnels.ms'],
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest, request) => {
            const origin = request.headers.origin;
            const host = String(
              request.headers['x-forwarded-host'] || request.headers.host || '',
            ).split(',')[0].trim();
            const originProtocol = origin?.startsWith('https://') ? 'https' : 'http';
            const forwardedProto = String(
              request.headers['x-forwarded-proto'] || (request.socket.encrypted ? 'https' : originProtocol),
            ).split(',')[0].trim();
            const pageOrigin = `${forwardedProto}://${host}`;
            if (origin && origin !== pageOrigin) {
              proxyRequest.destroy(new Error('Cross-origin API requests are not allowed through the development proxy.'));
              return;
            }
            proxyRequest.setHeader('origin', 'http://localhost:5173');
          });
        },
      },
    },
  },
  preview: {
    port: 4173,
  },
});