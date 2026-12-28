import { expect, it, vi } from 'vitest'
import type HugoWorkbenchPlugin from '../../src/main'
import { groupFindings } from '../../src/ui/publication-report'
import { checkSite } from '../../src/ui/site-check'
import { buildPage, translationStatus } from '../../src/core/pages'
import { SitePaths } from '../../src/hugo/site-folder'

const platform = vi.hoisted(() => ({ ON_COMPUTER: true }))
vi.mock('../../src/node', async (original) => ({
  ...await original<typeof import('../../src/node')>(),
  get ON_COMPUTER() { return platform.ON_COMPUTER },
}))
vi.mock('obsidian', () => ({ MarkdownView: class {} }))
vi.mock('../../src/ui/util', () => ({ messageOf: (e: Error) => e.message }))
vi.mock('../../src/ui/content', () => ({
  pageProblems: async () => [{ level: 'warn', message: 'Unresolved', snippet: '[[link]]', line: 8, fix: {} }],
}))

function fixture() {
  const root = process.cwd()
  const site = {
    baseUrl: '/', contentDir: 'content', defaultLanguage: 'en',
    languages: ['en', 'fr', 'es'].map((key) => ({ key, label: key, weight: 1, contentDir: 'content' })),
  }
  const text = '---\ntitle: Example\ndescription: Test\n---\n'
  const all = ['a.md', 'a.fr.md'].map((name) => buildPage('content/' + name, text, site))
  const cli = { diagnose: vi.fn(async () => ({ generated: 12, findings: [
    { level: 'error', message: 'Reference failed', file: 'content/a.md', line: 12, column: 3 },
    { level: 'warn', message: 'No layout', file: '../outside.md', line: 1 },
  ] })) }
  const store = {
    all, site, cli, paths: new SitePaths(root, root),
    statusOf: (page: typeof all[number]) => translationStatus(page, all, site),
  }
  const plugin = {
    store, settings: { translatedFolders: ['*'], requiredFields: ['date'], titleMax: 60, descriptionMax: 160 },
    app: { workspace: { getLeavesOfType: () => [] }, vault: {
      getFileByPath: (path: string) => ({ path }), cachedRead: async () => text,
    } },
  } as unknown as HugoWorkbenchPlugin
  return { plugin, cli }
}

it('combines Hugo diagnostics and vault findings and counts a missing translation once', async () => {
  const { plugin } = fixture()
  const report = await checkSite(plugin, new AbortController().signal, vi.fn())
  expect(report).toMatchObject({ built: true, pages: 2, generated: 12 })
  expect(report.findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: 'Hugo', path: 'content/a.md', level: 'error', line: 12, column: 3 }),
    expect.objectContaining({ source: 'Hugo', message: 'No layout', path: undefined }),
    expect.objectContaining({ source: 'Properties', message: 'Required field "date" is missing' }),
    expect.objectContaining({ source: 'Content', line: 8, fixable: true }),
  ]))
  expect(report.findings.filter((p) => p.source === 'Translations').map((p) => p.message)).toEqual(['Missing translations: es'])
})

it('cancels a vault scan before starting Hugo', async () => {
  const { plugin, cli } = fixture()
  const controller = new AbortController()
  await expect(checkSite(plugin, controller.signal, () => controller.abort())).rejects.toMatchObject({ name: 'AbortError' })
  expect(cli.diagnose).not.toHaveBeenCalled()
})

it('distinguishes mobile vault checks from a missing desktop installation', async () => {
  const { plugin } = fixture()
  plugin.store.cli = null
  plugin.store.paths = null
  const run = () => checkSite(plugin, new AbortController().signal, vi.fn())
  expect((await run()).findings.some((p) => p.source === 'Workbench')).toBe(true)
  platform.ON_COMPUTER = false
  try {
    const report = await run()
    expect(report.built).toBe(false)
    expect(report.findings.some((p) => p.source === 'Workbench')).toBe(false)
    expect(report.findings.some((p) => p.source === 'Content')).toBe(true)
  } finally { platform.ON_COMPUTER = true }
})

it('keeps whole-site failures separate from selected and other page findings', async () => {
  const { plugin } = fixture()
  const selected = new Set(['content/a.md'])
  const report = await checkSite(plugin, new AbortController().signal, vi.fn(), selected)
  const { build, chosen, other, failed } = groupFindings(report.findings, selected)
  expect(failed).toBe(true)
  expect(build).toHaveLength(2)
  expect(chosen.map((p) => p.source)).toEqual(['Translations', 'Properties', 'Content'])
  expect(report.pages).toBe(1)
  expect(other).toEqual([])
  expect(groupFindings(chosen, selected).failed).toBe(false)
})

it('uses freshly saved keys for selected posts, conflicts and partially keyed groups', async () => {
  const { plugin } = fixture()
  const { store, app } = plugin
  for (const post of store.all) post.translationKey = 'journey'
  store.all.push(buildPage('content/b.fr.md', '', store.site), buildPage('content/b.es.md', '', store.site))
  app.vault.cachedRead = async (file) => file.path.endsWith('es.md') ? '' : '---\ntranslationKey: journey\n---\n'
  const selected = new Set(['content/b.fr.md'])
  const { findings } = await checkSite(plugin, new AbortController().signal, vi.fn(), selected)
  const issues = findings.filter((p) => p.source === 'Translations')
  expect(issues.filter((p) => selected.has(p.path!))).toMatchObject([
    { message: 'Missing translations for “journey”: es' },
    { level: 'error', message: 'Conflicting translations for “journey”: content/a.fr.md, content/b.fr.md' },
  ])
  expect(issues).toHaveLength(2)
  const full = await checkSite(plugin, new AbortController().signal, vi.fn())
  expect(full.findings.some((p) => p.path === 'content/b.es.md' && p.message.includes('Only some versions'))).toBe(true)
})
