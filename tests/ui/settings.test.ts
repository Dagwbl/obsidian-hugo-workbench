import { expect, it, vi } from 'vitest'
import type HugoWorkbenchPlugin from '../../src/main'
import { DEFAULT_NOTE_NAME } from '../../src/core/folder-notes'
import { mergeSettings, WorkbenchSettingTab } from '../../src/ui/settings'
import { PageStore } from '../../src/ui/store'
import { HugoCli } from '../../src/hugo/cli'
import { tempDir } from '../hugo/helpers'
import { FileSystemAdapter } from 'obsidian'

vi.mock('obsidian', () => ({
  Platform: { isDesktop: true },
  moment: vi.fn(),
  Component: class {},
  FileSystemAdapter: class {},
  AbstractInputSuggest: class {},
  debounce: (fn: unknown) => fn,
  PluginSettingTab: class {
    containerEl = { isShown: () => true }
    update = vi.fn()
    constructor(readonly app: unknown, private plugin: HugoWorkbenchPlugin) {}
    setControlValue(key: string, value: unknown) {
      Object.assign(this.plugin.settings, { [key]: value })
      return this.plugin.saveData(this.plugin.settings)
    }
  },
}))
vi.mock('../../src/ui/content', () => ({ CHECK_NAMES: {} }))
vi.mock('../../src/ui/post-type', () => ({ PostTypeModal: class {} }))

it('saves native controls, updates the explorer and normalizes empty folder note names', async () => {
  const plugin = {
    app: { vault: {} }, settings: mergeSettings({ folderNoteName: 'README', siteFolder: 'blog' }), postTypes: [],
    saveData: vi.fn(), hiddenFiles: { refresh: vi.fn() }, folderNotes: { settingsChanged: vi.fn() },
  }
  const tab = new WorkbenchSettingTab(plugin as unknown as HugoWorkbenchPlugin)
  const pages = tab.getSettingDefinitions().flatMap((item) => 'type' in item && item.type === 'group' ? item.items ?? [] : [])
  const page = pages.find((row) => row.name === 'Folder notes')
  if (!page || !('items' in page)) throw new Error('Missing folder notes page')
  const options = page.items?.[1]
  if (typeof options?.visible !== 'function') throw new Error('Missing folder note visibility rule')
  expect(options.visible()).toBe(false)
  await tab.setControlValue('folderNotes', true)
  expect(options.visible()).toBe(true)
  await tab.setControlValue('folderNoteName', '  ')
  await tab.setControlValue('hideHugoFiles', true)
  expect(plugin.saveData).toHaveBeenCalledTimes(3)
  expect(plugin.settings).toMatchObject({ folderNotes: true, folderNoteName: DEFAULT_NOTE_NAME, hideHugoFiles: true, siteFolder: 'blog' })
  expect(plugin.folderNotes.settingsChanged).toHaveBeenCalledTimes(2)
  expect(plugin.hiddenFiles.refresh).toHaveBeenCalledOnce()
})

it('loads older settings without sharing the new URL defaults between vaults', () => {
  const first = mergeSettings(null)
  first.publishUrls.testing = 'https://example.github.io/'
  expect(mergeSettings(null).publishUrls).toEqual({ testing: '', public: '' })
  expect(mergeSettings({ detectPostTypes: false }).postTypeSource).toBe('manual')
  expect(mergeSettings({ postTypeSource: 'archetypes' }).postTypeSource).toBe('archetypes')
})

it('refreshes settings when the source changes even if the shortcut list remains empty', async () => {
  const plugin = {
    app: { vault: {} }, settings: mergeSettings(null), postTypes: [],
    saveData: vi.fn(), store: { emit: vi.fn() },
  }
  const tab = new WorkbenchSettingTab(plugin as unknown as HugoWorkbenchPlugin)
  await tab.setControlValue('postTypeSource', 'archetypes')
  expect(plugin.settings.postTypeSource).toBe('archetypes')
  expect(plugin.saveData).toHaveBeenCalledOnce()
  expect(plugin.store.emit).toHaveBeenCalledOnce()
  expect(tab.update).toHaveBeenCalledOnce()
})

it('lists detected and customized shortcuts separately with edit controls', () => {
  const detected = { id: 'archetype/essay', name: 'Essay', path: 'posts/essay/{{title}}', archetype: 'essay', icon: '', language: '', askTitle: true, entry: '' }
  const custom = { ...detected, id: 'letter', name: 'Letter', path: 'letter/{{title}}' }
  const plugin = {
    app: { vault: {} }, settings: mergeSettings({ postTypes: [custom] }), postTypes: [custom, detected],
  }
  const tab = new WorkbenchSettingTab(plugin as unknown as HugoWorkbenchPlugin)
  const lists = tab.getSettingDefinitions().flatMap((item) => 'type' in item && item.type === 'list'
    ? [[item.heading, item.items?.map((row) => row.name)]] : [])
  expect(lists).toEqual([
    ['Detected post types', ['Essay']], ['Custom post types', ['Letter']],
  ])
})

it('keeps the vault readable and stops before loading config on unsupported Hugo', async () => {
  const root = await tempDir({ 'hugo.toml': '' })
  const adapter = Object.assign(Object.create(FileSystemAdapter.prototype), { getBasePath: () => root })
  const store = new PageStore({
    app: { vault: { adapter, getMarkdownFiles: () => [] } },
    settings: mergeSettings(null), adoptHugoPath: () => process.execPath,
  } as unknown as HugoWorkbenchPlugin)
  using version = vi.spyOn(HugoCli.prototype, 'version').mockResolvedValue('hugo v0.159.9')
  using site = vi.spyOn(HugoCli.prototype, 'site')
  await store.reload()
  expect(version).toHaveBeenCalledOnce()
  expect(site).not.toHaveBeenCalled()
  expect(store.ready).toBe(true)
  expect(store.cli).toBeNull()
  expect(store.problem).toContain('0.160.0')
})
