import { defineConfig } from 'vitest/config'

// Kept apart from vite.config.ts on purpose: the engine is plain TypeScript,
// and the app's build plugins have no business loading under test.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'worker/**/*.test.ts'],
  },
})
