import type { HugoSite } from '../types'
import { wildcard } from './folder-notes'

/** What Hugo keeps beside the content and nobody writes in. Not static, where people put their images. */
const FOLDERS = ['archetypes', 'assets', 'config', 'data', 'i18n', 'layouts', 'node_modules', 'public', 'resources', 'themes']
/** Only listed when Obsidian shows all file types. */
const FILES = [
  ...['hugo', 'config'].flatMap((name) => ['toml', 'yaml', 'yml', 'json'].map((type) => `${name}.${type}`)),
  'hugo_stats.json', 'go.mod', 'go.sum', 'package.json', 'package-lock.json',
]

/** Hugo's own files and folders in the vault, whether they exist or not. Never one that has content in it, or is in the content. */
export function hugoFiles(site: HugoSite, toVault: (sitePath: string) => string | null): string[] {
  const content = [site.contentDir, ...site.languages.map((l) => l.contentDir)]
  const below = (path: string, folder: string) => !folder || path === folder || path.startsWith(`${folder}/`)
  return [...new Set([...FOLDERS, ...(site.publishDir ? [site.publishDir] : []), ...FILES])]
    .flatMap((path) => toVault(path) || [])
    .filter((path) => !content.some((dir) => below(path, dir) || below(dir, path)))
}

/** The pattern for one path. A comma would split it in the settings, and a "!" in front means the opposite. */
const patternFor = (path: string) => path.replace(/^!|,/g, '*')

/** Tells which paths are hidden. "*" is any text, "!" in front makes an exception, and the last pattern that fits counts. */
export function hiddenBy(patterns: string[]): (path: string) => boolean {
  const rules = patterns.map((pattern) => {
    const shown = pattern.startsWith('!')
    return { hidden: !shown, fits: new RegExp(`^${wildcard(shown ? pattern.slice(1) : pattern)}$`) }
  }).reverse()
  return (path) => rules.find(({ fits }) => fits.test(path))?.hidden ?? false
}

/** The user's patterns after hiding or showing one path. `standard` are the patterns that come before them. */
export function withHidden(path: string, hidden: boolean, patterns: string[], standard: string[]): string[] {
  const pattern = patternFor(path)
  const rest = patterns.filter((p) => p !== pattern && p !== `!${pattern}`)
  if (hiddenBy([...standard, ...rest])(path) === hidden) return rest
  return [...rest, hidden ? pattern : `!${pattern}`]
}

/** The user's patterns after a file or folder got another path, or the same array when none was about it. */
export function withRenamed(oldPath: string, path: string, patterns: string[]): string[] {
  const [from, to] = [patternFor(oldPath), patternFor(path)]
  const renamed = patterns.map((pattern) => {
    const mark = pattern.startsWith('!') ? '!' : ''
    const rest = pattern.slice(mark.length)
    return rest === from || rest.startsWith(`${from}/`) ? mark + to + rest.slice(from.length) : pattern
  })
  return renamed.some((pattern, i) => pattern !== patterns[i]) ? renamed : patterns
}
