import { debounce, PluginSettingTab, requireApiVersion, Setting } from 'obsidian'
import type { SettingDefinitionGroup, SettingDefinitionRender } from 'obsidian'
import { DEFAULT_NOTE_NAME, noteNameProblem } from '../core/folder-notes'
import type { NoteType } from '../core/folder-notes'
import { MAIN_SECTIONS } from '../core/pages'
import type { ContentCheck } from '../core/content'
import type { PostType } from '../core/post-types'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { HugoSite, PageFilter } from '../types'
import { PostTypeModal } from './post-type'
import { cleanDir } from './util'

export interface WorkbenchSettings {
  /** Only read by old versions of Obsidian, and to take over a path set before 0.3. Use plugin.hugoPath. */
  hugoPath: string
  /** Relative to the vault, or absolute. Empty: search in and around the vault. */
  siteFolder: string
  serverArgs: string
  /** Where missing translations are pointed out. Empty: the main sections. "*": everywhere. */
  translatedFolders: string[]
  requiredFields: string[]
  titleMax: number
  descriptionMax: number
  /** Checks of the text that are turned off. */
  ignoredChecks: ContentCheck[]
  followActive: boolean
  filter: PageFilter
  postTypes: PostType[]
  homeAtStartup: boolean
  /** Clicking a folder in the file explorer opens its note. */
  folderNotes: boolean
  /** Only while folderNotes is on, like the rest. */
  hideFolderNotes: boolean
  folderNoteName: string
  folderNotesBeside: boolean
  folderNoteType: NoteType
  /** Path of a note to start new ones from. Empty: none. */
  folderNoteTemplate: string
  autoFolderNotes: boolean
  excludedFolders: string[]
  /** Folders shown open in the collection list. Null until one is opened or closed: the main sections. */
  openCollections: string[] | null
  /** Last settings read from Hugo, so languages are still known when Hugo is not available. */
  lastSite: HugoSite | null
}

export const EMPTY_FILTER: PageFilter = { text: '', folder: MAIN_SECTIONS, language: '', draft: 'all', tag: '', from: '', to: '', missingLanguage: '' }

/** Also used when the field is empty: without --renderToMemory, drafts reach the publish folder. */
export const DEFAULT_SERVER_ARGS = '--renderToMemory --disableFastRender'

const CONTENT_CHECKS: [check: ContentCheck, name: string, desc: string][] = [
  ['comments', 'Find Obsidian comments', 'Text between %% signs, which is hidden in Obsidian but not on your site.'],
  ['wikilinks', 'Find wikilinks and embeds', 'Such as [[note]] and ![[image.png]], which Hugo shows as text.'],
  ['links', 'Find broken links and images', 'Links to notes and images that Hugo cannot find.'],
  ['highlights', 'Find highlights', 'Such as ==text==, unless your site turns them on.'],
  ['callouts', 'Find callouts', 'Such as > [!note], unless your theme has a template for them.'],
]

const DEFAULTS: WorkbenchSettings = {
  hugoPath: '',
  siteFolder: '',
  serverArgs: DEFAULT_SERVER_ARGS,
  translatedFolders: [],
  requiredFields: ['title', 'date'],
  titleMax: 60,
  descriptionMax: 160,
  ignoredChecks: [],
  followActive: true,
  filter: EMPTY_FILTER,
  postTypes: [],
  homeAtStartup: false,
  folderNotes: false,
  hideFolderNotes: true,
  folderNoteName: DEFAULT_NOTE_NAME,
  folderNotesBeside: false,
  folderNoteType: 'md',
  folderNoteTemplate: '',
  autoFolderNotes: false,
  excludedFolders: [],
  openCollections: null,
  lastSite: null,
}

export function mergeSettings(data: Partial<WorkbenchSettings> | null): WorkbenchSettings {
  return { ...DEFAULTS, ...data, filter: { ...EMPTY_FILTER, ...data?.filter } }
}

export class WorkbenchSettingTab extends PluginSettingTab {
  private cleanups: (() => void)[] = []
  private readonly reconnect = debounce(() => void this.plugin.store.reload(), 800, true)

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super(plugin.app, plugin) }

  /** Obsidian 1.13 and later draw the page from this and can search it. */
  getSettingDefinitions(): (SettingDefinitionRender | SettingDefinitionGroup)[] {
    const { settings, store } = this.plugin
    const main = store.site.mainSections
    const notesChanged = () => this.plugin.folderNotes.settingsChanged()
    return [
      ...(ON_COMPUTER ? [
        this.connection('Site folder', () => settings.siteFolder, (value) => {
          settings.siteFolder = value
          // Languages and folders of the previous site say nothing about this one.
          settings.lastSite = null
        }, () => `${store.paths ? `Using ${store.paths.siteRoot}. ` : ''}The folder with your Hugo config file, from the vault or as a full path. Leave empty to look in and around the vault.`),
        this.connection('Hugo path', () => this.plugin.hugoPath, (value) => { this.plugin.hugoPath = value }, () => {
          const found = store.cli ? `Using ${store.version ?? 'Hugo'} at ${store.cli.binary}.` : ''
          return [found, store.problem].filter(Boolean).join(' ') || `Leave empty to look in the usual places.${requireApiVersion('1.8.7') ? ' Each computer keeps its own path.' : ''}`
        }),
        this.text('Server arguments', 'Added to "hugo server -D -F" the next time the server starts. Leave empty for the default. Keep --renderToMemory: without it, drafts are written to the folder your site is published from.', () => settings.serverArgs, (value) => {
          settings.serverArgs = value
          void this.plugin.saveSettings()
        }, DEFAULT_SERVER_ARGS),
      ] : []),
      this.text('Translated folders', `Where the dashboard points out missing translations, separated by commas. Leave empty for ${main ? `the main sections of your site (${main.join(', ')})` : 'all folders'}, or enter * for all folders.`, () => settings.translatedFolders.join(', '), (value) => {
        settings.translatedFolders = value.split(',').map(cleanDir).filter(Boolean)
        this.checksChanged()
      }, main?.join(', ') ?? '*'),
      this.toggle('Open home at startup', 'Show the Hugo home page when this vault opens.', 'homeAtStartup'),
      {
        type: 'group',
        heading: 'Folder notes',
        items: [
          this.toggle('Open folder notes', 'Click a folder to open its note. In your site, that is its index.md or _index.md if it has one. Turn off other folder note plugins first.', 'folderNotes', notesChanged),
          this.toggle('Hide folder notes', 'Leave the note out of the file explorer when its folder opens it.', 'hideFolderNotes', notesChanged),
          this.text('Note name', 'What the note of a folder is called. {{folder_name}} is the name of the folder. You can also use one name for all, such as README.', () => settings.folderNoteName, (value) => {
              if (noteNameProblem(value)) return
              settings.folderNoteName = value.trim() || DEFAULT_NOTE_NAME
              void this.plugin.saveSettings()
              notesChanged()
            }, DEFAULT_NOTE_NAME),
          this.choice('Note location', 'Notes beside their folder need {{folder_name}} in their name. Index files are always in the folder.', { inside: 'In the folder', beside: 'Beside the folder' }, () => (settings.folderNotesBeside ? 'beside' : 'inside'), (value) => {
            settings.folderNotesBeside = value === 'beside'
            notesChanged()
          }),
          this.choice('New note type', 'All three open when you click a folder. Index files are always Markdown.', { md: 'Markdown', canvas: 'Canvas', ...(requireApiVersion('1.9.10') ? { base: 'Base' } : {}) }, () => settings.folderNoteType, (value) => { settings.folderNoteType = value as NoteType }),
          this.text('Note template', 'A note to copy into new folder notes outside your site, such as Templates/Folder. It can use {{title}}, {{date}} and {{time}}, or Templater.', () => settings.folderNoteTemplate, (value) => {
            settings.folderNoteTemplate = value.trim()
            void this.plugin.saveSettings()
          }),
          this.toggle('Create notes automatically', 'Give a folder a note when you make it in the file explorer. Not in your site, where you choose between a post and a collection.', 'autoFolderNotes'),
          this.text('Excluded folders', 'Folders without a note, with everything in them, separated by commas. * stands for any text, as in */attachments.', () => settings.excludedFolders.join(', '), (value) => {
            settings.excludedFolders = value.split(',').map(cleanDir).filter(Boolean)
            void this.plugin.saveSettings()
            notesChanged()
          }),
        ],
      },
      {
        type: 'group',
        heading: 'Post types',
        items: [...settings.postTypes.map((type) => this.postType(type)), {
          name: 'Add a post type',
          desc: 'Such as a diary, a note or a recipe. Each gets a button on the home page and a command.',
          render: (setting) => {
            setting.addButton((button) => button.setButtonText('Add').onClick(() => this.editType(null)))
          },
        }],
      },
      {
        type: 'group',
        heading: 'Checks',
        items: [
          this.text('Required fields', 'Front matter fields every page must have, separated by commas.', () => settings.requiredFields.join(', '), (value) => {
            settings.requiredFields = value.split(',').map((f) => f.trim()).filter(Boolean)
            this.checksChanged()
          }),
          this.limit('Longest title', 'titleMax'),
          this.limit('Longest description', 'descriptionMax'),
          ...CONTENT_CHECKS.map((check) => this.contentCheck(...check)),
        ],
      },
    ]
  }

  /** Only called by Obsidian before 1.13. */
  display() { this.drawPage() }

  private drawPage() {
    this.cleanUp()
    this.containerEl.empty()
    const draw = (item: SettingDefinitionRender) => {
      const setting = new Setting(this.containerEl).setName(item.name)
      if (item.desc) setting.setDesc(item.desc)
      const cleanup = (item.render as (setting: Setting) => void | (() => void))(setting)
      if (cleanup) this.cleanups.push(cleanup)
    }
    for (const item of this.getSettingDefinitions()) {
      if ('render' in item) draw(item)
      else {
        new Setting(this.containerEl).setName(item.heading ?? '').setHeading()
        for (const inner of item.items ?? []) draw(inner as SettingDefinitionRender)
      }
    }
  }

  hide() {
    this.cleanUp()
    super.hide()
  }

  private cleanUp() { for (const cleanup of this.cleanups.splice(0)) cleanup() }

  /** Obsidian may keep the definitions, so the value is read when the field is drawn. */
  private text(name: string, desc: string, value: () => string, change: (value: string) => void, placeholder = ''): SettingDefinitionRender {
    return {
      name,
      desc,
      render: (setting) => {
        setting.addText((text) => {
          text.inputEl.setAttribute('aria-label', name)
          text.setPlaceholder(placeholder).setValue(value()).onChange(change)
        })
      },
    }
  }

  private choice(name: string, desc: string, options: Record<string, string>, value: () => string, change: (value: string) => void): SettingDefinitionRender {
    return {
      name,
      desc,
      render: (setting) => {
        setting.addDropdown((dropdown) => {
          dropdown.selectEl.setAttribute('aria-label', name)
          dropdown.addOptions(options).setValue(value()).onChange((picked) => {
            change(picked)
            void this.plugin.saveSettings()
          })
        })
      },
    }
  }

  private toggle(name: string, desc: string, key: 'homeAtStartup' | 'folderNotes' | 'hideFolderNotes' | 'autoFolderNotes', changed?: () => void): SettingDefinitionRender {
    const { settings } = this.plugin
    return {
      name,
      desc,
      render: (setting) => {
        setting.addToggle((toggle) => {
          toggle.toggleEl.setAttribute('aria-label', name)
          toggle.setValue(settings[key]).onChange((value) => {
            settings[key] = value
            void this.plugin.saveSettings()
            changed?.()
          })
        })
      },
    }
  }

  /** A path that decides which site or Hugo is used. Its description follows what was found. */
  private connection(name: string, value: () => string, save: (value: string) => void, describe: () => string): SettingDefinitionRender {
    const field = this.text(name, describe(), value, (typed) => {
      save(typed.trim())
      void this.plugin.saveSettings()
      this.reconnect()
    }, 'Find automatically')
    return {
      ...field,
      render: (setting, group) => {
        field.render(setting, group)
        return this.plugin.store.onChange(() => { setting.setDesc(describe()) })
      },
    }
  }

  private postType(type: PostType): SettingDefinitionRender {
    const { postTypes } = this.plugin.settings
    return {
      name: [type.icon, type.name].filter(Boolean).join(' '),
      desc: type.path,
      render: (setting) => {
        const at = postTypes.indexOf(type)
        if (at > 0) {
          setting.addExtraButton((button) => button.setIcon('arrow-up').setTooltip(`Move ${type.name} up`).onClick(() => {
            postTypes.splice(at - 1, 0, ...postTypes.splice(at, 1))
            this.typesChanged()
          }))
        }
        setting.addButton((button) => {
          button.setButtonText('Edit').onClick(() => this.editType(type))
          button.buttonEl.setAttribute('aria-label', `Edit ${type.name}`)
        })
      },
    }
  }

  private editType(type: PostType | null) {
    const { postTypes } = this.plugin.settings
    new PostTypeModal(this.plugin, type, (saved) => {
      const at = type ? postTypes.indexOf(type) : postTypes.length
      postTypes.splice(at, 1, ...(saved ? [saved] : []))
      this.typesChanged()
    }).open()
  }

  private typesChanged() {
    void this.plugin.saveSettings()
    this.plugin.registerPostTypes()
    this.plugin.store.emit()
    this.refresh()
  }

  /** Shows the settings as they are now, if the page is open. */
  refresh() {
    if (!this.containerEl.isShown()) return
    // Before Obsidian 1.13 there is no update().
    if (requireApiVersion('1.13.0')) this.update()
    else this.drawPage()
  }

  private contentCheck(check: ContentCheck, name: string, desc: string): SettingDefinitionRender {
    const { settings } = this.plugin
    return {
      name, desc,
      render: (setting) => {
        setting.addToggle((toggle) => {
          toggle.toggleEl.setAttribute('aria-label', name)
          toggle.setValue(!settings.ignoredChecks.includes(check)).onChange((on) => {
            settings.ignoredChecks = [...settings.ignoredChecks.filter((c) => c !== check), ...(on ? [] : [check])]
            this.checksChanged()
          })
        })
      },
    }
  }

  private limit(name: string, key: 'titleMax' | 'descriptionMax'): SettingDefinitionRender {
    const field = this.text(name, 'In characters. Chinese, Japanese and Korean characters count as two.', () => String(this.plugin.settings[key]), (value) => {
      const limit = Number(value)
      if (!Number.isInteger(limit) || limit < 1) return
      this.plugin.settings[key] = limit
      this.checksChanged()
    })
    return {
      ...field,
      render: (setting, group) => {
        field.render(setting, group)
        const input = setting.controlEl.querySelector('input')
        if (input) Object.assign(input, { type: 'number', min: '1' })
      },
    }
  }

  private checksChanged() {
    void this.plugin.saveSettings()
    this.plugin.store.emit()
  }
}
