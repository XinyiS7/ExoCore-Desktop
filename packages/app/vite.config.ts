import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command }) => ({
  // Production lives under /app/; dev serves at the root of :5176.
  base: command === 'build' ? '/app/' : '/',
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'public',
      filename: 'sw.js',
      registerType: 'autoUpdate',
      devOptions: { enabled: false },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      manifest: {
        id: 'exocore-app',
        name: 'ExoCore V4',
        short_name: 'ExoCore',
        description: 'ExoCore V4 — unified App Shell (P1A preview)',
        theme_color: '#101217',
        background_color: '#101217',
        display: 'fullscreen',
        display_override: ['fullscreen', 'standalone'],
        start_url: '/app/',
        scope: '/app/',
        // Bump ?v= with every icon redraw: Chrome/Edge key the installed PWA
        // desktop icon cache on the icon URL, so an unchanged URL keeps the
        // stale Windows shortcut icon even after a reinstall.
        icons: [
          { src: 'icon-512x512.png?v=20261216', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-192x192.png?v=20261216', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'favicon.svg?v=20261216', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 5176,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/media': { target: 'http://127.0.0.1:8000', changeOrigin: true },
    },
  },
  preview: {
    port: 5176,
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
}));
