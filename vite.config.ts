import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig(({ mode }) => {
  // Workers Builds deploys every push to main. A build there without the Maps
  // key still succeeds — as the demo, for everyone — so it has to fail instead.
  // Branch builds only upload a version and never go live, so they may skip it.
  if (process.env.WORKERS_CI_BRANCH === 'main' && !loadEnv(mode, process.cwd(), 'VITE_').VITE_GMAPS_KEY) {
    throw new Error(
      'VITE_GMAPS_KEY is not set for this production build. Add it under the Worker\'s ' +
        'Settings > Build > Variables and secrets, or the deploy would ship demo mode.',
    )
  }

  return {
    // The Cloudflare plugin runs worker/ in the Workers runtime during dev and
    // builds it alongside the app, so /api behaves locally the way it deploys.
    plugins: [react(), cloudflare()],
    // Which build a feedback message came from: the commit Workers Builds built.
    define: {
      __APP_VERSION__: JSON.stringify(process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7) ?? 'local'),
    },
    environments: {
      // The legal pages are plain HTML so they read without JavaScript; the
      // Worker serves /privacy and /terms from these files. Scoped to the client
      // build — at the top level the Worker's build would take them as entries.
      client: {
        build: {
          rollupOptions: {
            input: {
              main: resolve(import.meta.dirname, 'index.html'),
              privacy: resolve(import.meta.dirname, 'privacy.html'),
              terms: resolve(import.meta.dirname, 'terms.html'),
            },
          },
        },
      },
    },
    server: {
      // Stays on 5173 for a normal `npm run dev` — an API key referrer-restricted
      // to that origin keeps working. PORT lets a second instance run alongside.
      port: Number(process.env.PORT) || 5173,
    },
  }
})
