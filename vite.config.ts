import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig({
  // The Cloudflare plugin runs worker/ in the Workers runtime during dev and
  // builds it alongside the app, so /api behaves locally the way it deploys.
  plugins: [react(), cloudflare()],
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
})
