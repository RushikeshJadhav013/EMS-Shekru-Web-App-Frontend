import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: true,
    port: 8080,
    proxy: {
      '/api': {
        target: 'https://api-testing.staffly.space',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
        secure: false,
      }
    }
  },
  plugins: [react()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  /* optimizeDeps: {
    noDiscovery: true,
    include: [],
  }, */
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/');
          if (!normalizedId.includes('/node_modules/')) {
            return undefined;
          }

          if (
            normalizedId.includes('/node_modules/react/') ||
            normalizedId.includes('/node_modules/react-dom/') ||
            normalizedId.includes('/node_modules/scheduler/')
          ) {
            return 'vendor';
          }

          if (
            normalizedId.includes('/node_modules/react-router') ||
            normalizedId.includes('/node_modules/@remix-run/router/')
          ) {
            return 'router';
          }

          if (normalizedId.includes('/node_modules/@radix-ui/')) {
            return 'ui';
          }

          if (
            normalizedId.includes('/node_modules/date-fns/') ||
            normalizedId.includes('/node_modules/clsx/') ||
            normalizedId.includes('/node_modules/tailwind-merge/') ||
            normalizedId.includes('/node_modules/class-variance-authority/')
          ) {
            return 'utils';
          }

          if (normalizedId.includes('/node_modules/lucide-react/')) {
            return 'icons';
          }

          if (
            normalizedId.includes('/node_modules/jspdf/') ||
            normalizedId.includes('/node_modules/html2canvas/') ||
            normalizedId.includes('/node_modules/dompurify/') ||
            normalizedId.includes('/node_modules/canvg/') ||
            normalizedId.includes('/node_modules/pako/') ||
            normalizedId.includes('/node_modules/fflate/')
          ) {
            return 'pdf';
          }

          return undefined;
        },
      },
    },
    chunkSizeWarningLimit: 1000,
    sourcemap: false,
  },
  base: mode === 'production' ? '/' : '/',
  preview: {
    port: 4173,
  },
}));
