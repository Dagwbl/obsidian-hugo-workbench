import { defineConfig } from 'vitest/config'

// Starting Git is slow on Windows, and some tests do it dozens of times.
export default defineConfig({ test: { setupFiles: ['tests/setup.ts'], testTimeout: 30000 } })
