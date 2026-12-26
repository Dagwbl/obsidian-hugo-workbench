import obsidianmd from 'eslint-plugin-obsidianmd'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['main.js', 'node_modules/', '*.mjs', 'tests/', 'package.json', 'vitest.config.*'] },
  ...obsidianmd.configs.recommended,
  { files: ['src/**/*.ts'], languageOptions: { parserOptions: { project: './tsconfig.json' } } },
  // Runs without Obsidian in the tests, where there is no window.
  { files: ['src/hugo/**/*.ts'], rules: { 'obsidianmd/prefer-window-timers': 'off' } },
)
