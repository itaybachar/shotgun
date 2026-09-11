import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig({
  // The Cloudflare plugin runs worker/ in the Workers runtime during dev and
  // builds it alongside the app, so /api behaves locally the way it deploys.
  plugins: [react(), cloudflare()],
  server: {
    // Stays on 5173 for a normal `npm run dev` — an API key referrer-restricted
    // to that origin keeps working. PORT lets a second instance run alongside.
    port: Number(process.env.PORT) || 5173,
  },
})
