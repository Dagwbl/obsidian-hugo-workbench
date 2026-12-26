import { debounce, PluginSettingTab, Setting } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import type { HugoSite, PageFilter } from '../types'

export interface WorkbenchSettings {
  hugoPath: string
  serverArgs: string
  requiredFields: string[]
  titleMax: number
  descriptionMax: number
  followActive: boolean
  filter: PageFilter
  /** Last settings read from Hugo, so languages are still known when Hugo is not available. */
  lastSite: HugoSite | null
}

export const EMPTY_FILTER: PageFilter = { text: '', folder: '', language: '', draft: 'all', tag: '', from: '', to: '', missingLanguage: '' }

/** Also used when the field is empty: without --renderToMemory, drafts reach the publish folder. */
export const DEFAULT_SERVER_ARGS = '--renderToMemory --disableFastRender'

const DEFAULTS: WorkbenchSettings = {
  hugoPath: '',
  serverArgs: DEFAULT_SERVER_ARGS,
  requiredFields: ['title', 'date'],
  titleMax: 60,
  descriptionMax: 160,
  followActive: true,
  filter: EMPTY_FILTER,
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
