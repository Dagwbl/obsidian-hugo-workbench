import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Starting Git is slow on Windows, and some tests do it dozens of times.
export default defineConfig({ resolve: { alias: { obsidian: fileURLToPath(new URL('tests/obsidian.ts', import.meta.url)) } }, test: { setupFiles: ['tests/setup.ts'], testTimeout: 30000 } })
