import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/toco/',
  build: { rollupOptions: { input: ['index.html', 'view.html'] } },
  plugins: [
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Toco: contraction timer',
        short_name: 'Toco',
        id: './',
        scope: './',
        start_url: './',
        display: 'standalone',
        background_color: '#F1F3EE',
        theme_color: '#F1F3EE',
        icons: [192, 512].map((size) => ({
          src: 'icon-' + size + '.png',
          sizes: size + 'x' + size,
          type: 'image/png',
        })),
      },
      workbox: {
        navigateFallbackDenylist: [/view\.html$/],
        cacheId: 'toco-app',
        globPatterns: ['**/*.{js,css,html,webmanifest,ttf,png,txt}'],
      },
    }),
  ],
})
