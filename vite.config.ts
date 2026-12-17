import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

/** Adds a Content Security Policy to built pages. The relay is the only other origin. */
function contentSecurityPolicy(): Plugin {
  let policy = ''
  return {
    name: 'toco-csp',
    apply: 'build',
    configResolved(config) {
      const relay = config.env.VITE_RELAY_URL
      const origin = relay ? new URL(relay).origin : ''
      const connect = ["'self'"]
      if (origin) connect.push(origin, origin.replace(/^http/, 'ws'))
      policy = [
        "default-src 'self'",
        'connect-src ' + connect.join(' '),
        "img-src 'self' blob: data:",
        // Charts are SVG markup with inline style attributes.
        "style-src 'self' 'unsafe-inline'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
      ].join('; ')
    },
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head',
      },
    ],
  }
}

// `--mode demo` adds seed.html, which fills the log with a fictional family.
export default defineConfig(({ mode }) => ({
  base: '/toco/',
  build: {
    outDir: mode === 'demo' ? 'dist-demo' : 'dist',
    rollupOptions: {
      input: ['index.html', 'view.html', ...(mode === 'demo' ? ['seed.html'] : [])],
    },
  },
  plugins: [
    contentSecurityPolicy(),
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
        navigateFallbackDenylist: [/view\.html$/, /seed\.html$/],
        cacheId: 'toco-app',
        globPatterns: ['**/*.{js,css,html,webmanifest,ttf,png,txt}'],
        // The follow page holds no state, so it loads fresh whenever the network
        // answers. A precached copy would stay old until the family app's Update.
        globIgnores: ['**/view.html'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('/view.html'),
            handler: 'NetworkFirst',
            options: { cacheName: 'toco-view', networkTimeoutSeconds: 4 },
          },
        ],
      },
    }),
  ],
}))
