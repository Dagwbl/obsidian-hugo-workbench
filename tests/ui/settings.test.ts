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
    app: { vault: {} }, settings: mergeSettings({ folderNoteName: 'README', siteFolder: 'blog' }),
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
