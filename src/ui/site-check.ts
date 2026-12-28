import { MarkdownView } from 'obsidian'
import { checkPage } from '../core/checks'
import { splitContent } from '../core/collections'
import { asText, getField, parseFrontMatter } from '../core/frontmatter'
import { expectsTranslation, translationGroups, translationStatus } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import { pageProblems } from './content'
import { messageOf } from './util'

export interface Problem {
  level: 'warn' | 'error'
  source: 'Hugo' | 'Content' | 'Properties' | 'Translations' | 'Workbench'
  message: string
  /** Only vault Markdown paths are navigable. */
  path?: string
  line?: number
  column?: number
  fixable?: boolean
}

export async function checkSite(plugin: HugoWorkbenchPlugin, signal: AbortSignal, progress: (status: string) => void, selected?: Set<string>) {
  const { app, store, settings } = plugin
  const { cli, paths } = store
  const findings: Problem[] = []
  signal.throwIfAborted()
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    const { view } = leaf
    if (view instanceof MarkdownView && view.file && store.isContent(view.file.path)) await view.save()
  }
  signal.throwIfAborted()
  // Report each translation group once, on a selected page when reviewing a publication.
  const all = store.all.sort((a, b) => Number(!!selected?.has(b.path)) - Number(!!selected?.has(a.path)) || a.path.localeCompare(b.path))
  // A publication only reads selected notes. The index supplies their translation peers.
  const pages = selected ? all.filter((page) => selected.has(page.path)) : all
  if (selected && selected.size !== pages.length) throw new Error('A selected page is missing from the site index. Refresh the selection.')
  const posts = splitContent(all).pages
  const keys = new Map<string, string>()
  // Bound file reads and image comparisons, and yield to the UI between batches.
  for (let i = 0; i < pages.length; i += 8) {
    signal.throwIfAborted()
    progress(`Checking pages · ${i} / ${pages.length}`)
    await Promise.all(pages.slice(i, i + 8).map(async (page) => {
      const { path } = page
      try {
        const file = app.vault.getFileByPath(path)
        if (!file) throw new Error('File no longer exists.')
        const text = await app.vault.cachedRead(file)
        const fm = parseFrontMatter(text)
        keys.set(path, asText(getField(fm.data, 'translationKey')))
        for (const { level, message } of checkPage(fm, settings)) {
          if (level !== 'ok') findings.push({ path, level, message, source: 'Properties' })
        }
        if (fm.error) return
        for (const problem of await pageProblems(plugin, page, text, fm)) {
          const { level, message, line, snippet, fix, needsFolder } = problem
          findings.push({ path, line, level, message: `${message} ${snippet}`, source: 'Content', fixable: !!(fix || needsFolder) })
        }
      } catch (e) {
        findings.push({ path, level: 'error', source: 'Workbench', message: messageOf(e) })
      }
    }))
    if (i + 8 < pages.length) await sleep(0)
  }

  signal.throwIfAborted()
  if (cli !== store.cli || paths !== store.paths) throw new Error('The site connection changed. Run the check again.')
  // Use the saved text even when the vault change event is still being processed.
  const current = posts.map((p) => ({ ...p, translationKey: keys.get(p.path) ?? p.translationKey }))
  const translations: Problem[] = []
  const keyed = new Map(current.filter((p) => p.translationKey).map((p) => [p.pathKey, p]))
  for (const group of translationGroups(current).values()) {
    const page = group[0]!
    const { path, translationKey } = page
    if (selected && !selected.has(path)) continue
    const peer = keyed.get(page.pathKey)
    if (!translationKey && peer) {
      translations.push({ path, level: 'warn', source: 'Translations', message: `Only some versions have a translation key. Check the key on ${peer.path} and set it on every translation.` })
    }
    const expected = group.some((p) => expectsTranslation(p, settings.translatedFolders, store.site))
    if (!expected && !translationKey) continue
    const { conflicts, missing } = translationStatus(page, group, store.site)
    const key = translationKey ? ` for “${translationKey}”` : ''
    if (expected && missing.length) translations.push({ path, level: 'warn', source: 'Translations', message: `Missing translations${key}: ${missing.join(', ')}` })
    if (conflicts.length) translations.push({ path, level: 'error', source: 'Translations', message: `Conflicting translations${key}: ${conflicts.join(', ')}` })
  }
  let generated: number | undefined
  if (cli && paths) {
    progress('Building the site in memory…')
    const build = await cli.diagnose(signal)
    generated = build.generated
    signal.throwIfAborted()
    for (const { level, message, file, line, column } of build.findings) {
      const target = file && paths.diagnosticPath(file)
      const path = target && /\.md$/i.test(target) ? app.vault.getFileByPath(target)?.path : undefined
      findings.push({ level, source: 'Hugo', message: path && file ? message.replace(file, () => path) : message, path, line, column })
    }
  } else if (ON_COMPUTER) {
    findings.push({ level: 'error', source: 'Workbench', message: store.problem ?? 'Hugo is unavailable. Check the site settings.' })
  }
  if (cli !== store.cli || paths !== store.paths) throw new Error('The site connection changed. Run the check again.')
  return { findings: translations.concat(findings), generated, pages: pages.length, built: !!cli && !!paths }
}
