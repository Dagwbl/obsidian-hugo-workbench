import { debounce, PluginSettingTab, Setting } from 'obsidian'
import { MAIN_SECTIONS } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import type { HugoSite, PageFilter } from '../types'
import { cleanDir } from './util'

export interface WorkbenchSettings {
  hugoPath: string
  /** Relative to the vault, or absolute. Empty: search in and around the vault. */
  siteFolder: string
  serverArgs: string
  /** Where missing translations are pointed out. Empty: the main sections. "*": everywhere. */
  translatedFolders: string[]
  requiredFields: string[]
  titleMax: number
  descriptionMax: number
  followActive: boolean
  filter: PageFilter
  /** Folders shown open in the collection list. Null until one is opened or closed: the main sections. */
  openCollections: string[] | null
  /** Last settings read from Hugo, so languages are still known when Hugo is not available. */
  lastSite: HugoSite | null
}

export const EMPTY_FILTER: PageFilter = { text: '', folder: MAIN_SECTIONS, language: '', draft: 'all', tag: '', from: '', to: '', missingLanguage: '' }

/** Also used when the field is empty: without --renderToMemory, drafts reach the publish folder. */
export const DEFAULT_SERVER_ARGS = '--renderToMemory --disableFastRender'

const DEFAULTS: WorkbenchSettings = {
  hugoPath: '',
  siteFolder: '',
  serverArgs: DEFAULT_SERVER_ARGS,
  translatedFolders: [],
  requiredFields: ['title', 'date'],
  titleMax: 60,
  descriptionMax: 160,
  followActive: true,
  filter: EMPTY_FILTER,
  openCollections: null,
  lastSite: null,
}

export function mergeSettings(data: Partial<WorkbenchSettings> | null): WorkbenchSettings {
  return { ...DEFAULTS, ...data, filter: { ...EMPTY_FILTER, ...data?.filter } }
}

export class WorkbenchSettingTab extends PluginSettingTab {
  private unsubscribe: (() => void) | null = null
  private readonly reconnect = debounce(() => void this.plugin.store.reload(), 800, true)

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super(plugin.app, plugin) }

  display() {
    const { containerEl, plugin } = this
    const { settings } = plugin
    this.unsubscribe?.()
    containerEl.empty()

    const folder = new Setting(containerEl)
      .setName('Site folder')
      .addText((text) => text
        .then(({ inputEl }) => inputEl.setAttribute('aria-label', 'Site folder'))
        .setPlaceholder('Find automatically')
        .setValue(settings.siteFolder)
        .onChange((value) => {
          settings.siteFolder = value.trim()
          // Languages and folders of the previous site say nothing about this one.
          settings.lastSite = null
          void plugin.saveSettings()
          this.reconnect()
        }))
    const hugo = new Setting(containerEl)
      .setName('Hugo path')
      .addText((text) => text
        .then(({ inputEl }) => inputEl.setAttribute('aria-label', 'Hugo path'))
        .setPlaceholder('Find automatically')
        .setValue(settings.hugoPath)
        .onChange((value) => {
          settings.hugoPath = value.trim()
          void plugin.saveSettings()
          this.reconnect()
        }))
    const describe = () => {
      const { cli, version, problem } = plugin.store
      const found = cli ? `Using ${version ?? 'Hugo'} at ${cli.binary}.` : ''
      hugo.setDesc([found, problem].filter(Boolean).join(' ') || 'Leave empty to look in the usual places.')
      const { paths } = plugin.store
      folder.setDesc(`${paths ? `Using ${paths.siteRoot}. ` : ''}The folder with your Hugo config file, from the vault or as a full path. Leave empty to look in and around the vault.`)
    }
    describe()
    this.unsubscribe = plugin.store.onChange(describe)

    new Setting(containerEl)
      .setName('Server arguments')
      .setDesc('Added to "hugo server -D -F" the next time the server starts. Leave empty for the default. Keep --renderToMemory: without it, drafts are written to the folder your site is published from.')
      .addText((text) => text
        .then(({ inputEl }) => inputEl.setAttribute('aria-label', 'Server arguments'))
        .setPlaceholder(DEFAULT_SERVER_ARGS)
        .setValue(settings.serverArgs)
        .onChange((value) => {
          settings.serverArgs = value
          void plugin.saveSettings()
        }))

    const main = plugin.store.site.mainSections
    new Setting(containerEl)
      .setName('Translated folders')
      .setDesc(`Where the dashboard points out missing translations, separated by commas. Leave empty for ${main ? `the main sections of your site (${main.join(', ')})` : 'all folders'}, or enter * for all folders.`)
      .addText((text) => text
        .then(({ inputEl }) => inputEl.setAttribute('aria-label', 'Translated folders'))
        .setPlaceholder(main?.join(', ') ?? '*')
        .setValue(settings.translatedFolders.join(', '))
        .onChange((value) => {
          settings.translatedFolders = value.split(',').map(cleanDir).filter(Boolean)
          this.checksChanged()
        }))

    new Setting(containerEl).setName('Checks').setHeading()

    new Setting(containerEl)
      .setName('Required fields')
      .setDesc('Front matter fields every page must have, separated by commas.')
      .addText((text) => text
        .then(({ inputEl }) => inputEl.setAttribute('aria-label', 'Required fields'))
        .setValue(settings.requiredFields.join(', '))
        .onChange((value) => {
          settings.requiredFields = value.split(',').map((f) => f.trim()).filter(Boolean)
          this.checksChanged()
        }))

    this.addLimit('Longest title', 'titleMax')
    this.addLimit('Longest description', 'descriptionMax')
  }

  hide() {
    this.unsubscribe?.()
    this.unsubscribe = null
    super.hide()
  }

  private addLimit(name: string, key: 'titleMax' | 'descriptionMax') {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc('In characters. Chinese, Japanese and Korean characters count as two.')
      .addText((text) => {
        text.inputEl.type = 'number'
        text.inputEl.min = '1'
        text.inputEl.setAttribute('aria-label', name)
        text.setValue(String(this.plugin.settings[key])).onChange((value) => {
          const limit = Number(value)
          if (!Number.isInteger(limit) || limit < 1) return
          this.plugin.settings[key] = limit
          this.checksChanged()
        })
      })
  }

  private checksChanged() {
    void this.plugin.saveSettings()
    this.plugin.store.emit()
  }
}
