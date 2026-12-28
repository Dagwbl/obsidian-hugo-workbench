import { expect, it, vi } from 'vitest'
import type { App, TFile } from 'obsidian'
import { buildPage } from '../../src/core/pages'
import { openTranslationPair, prepareTranslation } from '../../src/ui/translations'
import type HugoWorkbenchPlugin from '../../src/main'

vi.mock('obsidian', () => ({ Modal: class {}, Platform: { isPhone: false } }))
vi.mock('../../src/ui/actions', () => ({ editLeaf: vi.fn(), saveOpenEditors: vi.fn(), createParent: vi.fn() }))
vi.mock('../../src/ui/util', () => ({ messageOf: String }))

it('splits tabs in the same group, reuses the new pair and focuses the translation', async () => {
  const source = { path: 'a.md' } as TFile
  const target = { path: 'a.fr.md' } as TFile
  const tab = (path: string, parent: number) => ({
    parent, getRoot: () => 0, getViewState: () => ({ state: { file: path } }), openFile: vi.fn(),
  })
  const left = tab(source.path, 1)
  const right = tab(target.path, 2)
  const tabs = [left, tab(target.path, 1)]
  const workspace = { getLeavesOfType: () => tabs, getMostRecentLeaf: () => left,
    revealLeaf: vi.fn(), setActiveLeaf: vi.fn(), createLeafBySplit: vi.fn(() => { tabs.push(right); return right }) }
  const app = { workspace } as unknown as App
  await openTranslationPair(app, source, target)
  await openTranslationPair(app, source, target)
  expect(workspace.createLeafBySplit).toHaveBeenCalledExactlyOnceWith(left, 'vertical')
  expect(right.openFile).toHaveBeenCalledExactlyOnceWith(target, { active: true, state: { mode: 'source' } })
  expect(workspace.setActiveLeaf).toHaveBeenLastCalledWith(right, { focus: true })
})

it('refuses source changes and newly occupied targets before writing', async () => {
  const site = { baseUrl: '/', contentDir: 'content', defaultLanguage: 'en', languages: ['en', 'fr'].map((key) => ({ key, label: key, contentDir: 'content', weight: 1 })) }
  const text = '---\ntranslationKey: source\n---\nNew body'
  const page = buildPage('content/trip.md', text, site)
  const file = { path: page.path }
  const vault = { getFileByPath: () => file, read: vi.fn(async () => text), getAbstractFileByPath: () => null, adapter: { exists: vi.fn(async () => false) }, create: vi.fn() }
  const store = { site, all: [page], build: (path: string, body: string) => buildPage(path, body, site) }
  const plugin = { app: { vault }, store } as unknown as HugoWorkbenchPlugin
  const run = () => prepareTranslation(plugin, page, { language: 'fr', filename: '', title: '', copy: true }, { path: 'content/trip.fr.md', existing: false })
  vault.read.mockResolvedValueOnce(text).mockResolvedValueOnce(text + '!')
  await expect(run()).rejects.toThrow(/source changed/)
  vault.adapter.exists.mockResolvedValueOnce(true)
  await expect(run()).rejects.toThrow(/already exists/)
  store.all.push(buildPage('content/other.fr.md', text, site))
  await expect(run()).rejects.toThrow(/destination changed/)
  expect(vault.create).not.toHaveBeenCalled()
})
