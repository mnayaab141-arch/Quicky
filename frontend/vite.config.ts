import { defineConfig, loadEnv, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const backendProxy: ProxyOptions = {
    target: env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:5000',
    changeOrigin: true,
    configure(proxy) {
      proxy.on('proxyReq', (proxyRequest) => {
        proxyRequest.removeHeader('origin');
      });
    },
  };

  return {
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('leaflet')) return 'vendor-maps';
            if (id.includes('firebase')) return 'vendor-firebase';
            if (id.includes('framer-motion')) return 'vendor-motion';
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('react-router') || id.includes('react-dom') || id.includes('react')) return 'vendor-react';
            return 'vendor-misc';
          },
        },
      },
    },
    server: {
      proxy: {
        '/api': backendProxy,
        '/health': backendProxy,
        '/ready': backendProxy,
        '/uploads': backendProxy,
      },
    },
  };
});
