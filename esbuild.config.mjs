import esbuild from 'esbuild'
import { builtinModules } from 'node:module'

const production = process.argv[2] === 'production'
const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian', 'electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
  format: 'cjs',
  target: 'es2022',
  // Phones have no Node.js, so packages must not bring their Node.js versions.
  platform: 'browser',
  // Obsidian gives plugins require, not import.
  supported: { 'dynamic-import': false },
  sourcemap: production ? false : 'inline',
  minify: production,
  outfile: 'main.js',
})
if (production) { await context.rebuild(); await context.dispose() } else { await context.watch() }
