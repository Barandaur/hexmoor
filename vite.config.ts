import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Hexmoor',
        short_name: 'Hexmoor',
        description: 'Hex-island trading game with bots, replays and move review',
        theme_color: '#1d3b4f',
        background_color: '#0f2230',
        display: 'standalone',
        orientation: 'any',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,json}'],
        runtimeCaching: [{ urlPattern: /\/music\/.*\.mp3$/, handler: 'CacheFirst', options: { cacheName: 'music', rangeRequests: true } }],
      },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'] },
});
