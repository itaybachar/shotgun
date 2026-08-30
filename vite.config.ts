import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Stays on 5173 for a normal `npm run dev` — an API key referrer-restricted
    // to that origin keeps working. PORT lets a second instance run alongside.
    port: Number(process.env.PORT) || 5173,
  },
})
