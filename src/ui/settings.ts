import { debounce, PluginSettingTab, setIcon } from 'obsidian'
import type { ExtraButtonComponent, SettingDefinitionGroup, SettingDefinitionItem, SettingDefinitionList, SettingDefinitionPage, SettingDefinitionRender, TextComponent } from 'obsidian'
import { DEFAULT_NOTE_NAME, needsFolderName, noteNameProblem } from '../core/folder-notes'
import type { NoteType } from '../core/folder-notes'
import { MAIN_SECTIONS } from '../core/pages'
import type { ContentCheck } from '../core/content'
import { POST_TYPE_SOURCES } from '../core/post-types'
import type { PostType, PostTypeSource } from '../core/post-types'
import { PUBLISH_SITES, publishUrl } from '../core/publish'
import type { PublishUrls } from '../core/publish'
import { shortVersion } from '../hugo/cli'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { HugoSite, PageFilter } from '../types'
import { CHECK_NAMES } from './content'
import { PostTypeModal } from './post-type'
import { cleanDir, PathSuggest, readableUrl } from './util'

/** Those without a field on the settings page show up there once they are changed: see changedSettings. */
export interface WorkbenchSettings {
  /** Import a pre-0.3 path on devices that have no local path yet. */
  hugoPath: string
  /** Relative to the vault, or absolute. Empty: search in and around the vault. */
  siteFolder: string
  serverArgs: string
  /** Where missing translations are pointed out. Empty: the main sections. "*": everywhere. */
  translatedFolders: string[]
  requiredFields: string[]
  ignoredPropertyFields: string[]
  /** Limits of search results. */
  titleMax: number
  descriptionMax: number
  /** Checks of the text that are turned off. */
  ignoredChecks: ContentCheck[]
  followActive: boolean
  filter: PageFilter
  postTypes: PostType[]
  postTypeSource: PostTypeSource
  publishUrls: PublishUrls
  homeAtStartup: boolean
  /** Whether the column with categories and tags is open on the home page. */
  termsColumn: boolean
  /** Clicking a folder in the file explorer opens its note. */
  folderNotes: boolean
  /** Only while folderNotes is on, like the rest. */
  hideFolderNotes: boolean
  /** How a folder with a note looks in the file explorer. */
  folderNoteStyle: FolderStyle
  folderNoteName: string
  folderNotesBeside: boolean
  folderNoteType: NoteType
  /** Path of a note to start new ones from. Empty: none. */
  folderNoteTemplate: string
  autoFolderNotes: boolean
  excludedFolders: string[]
  /** Leaves Hugo's own files and folders out of the file explorer. */
  hideHugoFiles: boolean
  /** Other paths to leave out, or with "!" in front to keep. "*" is any text. */
  hiddenFiles: string[]
  /** Last settings read from Hugo, so languages are still known when Hugo is not available. */
  lastSite: HugoSite | null
}

export type FolderStyle = keyof typeof FOLDER_STYLES
const FOLDER_STYLES = { underline: 'Underline', bold: 'Bold', italic: 'Italic', 'bold-italic': 'Bold italic', none: 'Like other folders' }

export const EMPTY_FILTER: PageFilter = { text: '', folder: MAIN_SECTIONS, language: '', draft: 'all', terms: {}, from: '', to: '', missingLanguage: '' }

/** Also used when the field is empty: without --renderToMemory, drafts reach the publish folder. */
export const DEFAULT_SERVER_ARGS = '--renderToMemory --disableFastRender'

const DEFAULTS: WorkbenchSettings = {
  hugoPath: '',
  siteFolder: '',
  serverArgs: DEFAULT_SERVER_ARGS,
  translatedFolders: [],
  requiredFields: ['title', 'date'],
  ignoredPropertyFields: ['date', 'description'],
  titleMax: 60,
  descriptionMax: 160,
  ignoredChecks: [],
  followActive: true,
  filter: EMPTY_FILTER,
  postTypes: [],
  postTypeSource: 'choose',
  publishUrls: { testing: '', public: '' },
  homeAtStartup: false,
  termsColumn: true,
  folderNotes: false,
  hideFolderNotes: true,
  folderNoteStyle: 'underline',
  folderNoteName: DEFAULT_NOTE_NAME,
  folderNotesBeside: false,
  folderNoteType: 'md',
  folderNoteTemplate: '',
  autoFolderNotes: false,
  excludedFolders: [],
  hideHugoFiles: false,
  hiddenFiles: [],
  lastSite: null,
}

export function mergeSettings(data: (Partial<WorkbenchSettings> & { detectPostTypes?: boolean }) | null): WorkbenchSettings {
  const { detectPostTypes, ...saved } = data ?? {}
  // Until 0.5 only tags could be picked.
  const { tags, ...filter }: Partial<PageFilter> & { tags?: string[] } = data?.filter ?? {}
  return {
    ...DEFAULTS, ...saved,
    postTypeSource: saved.postTypeSource ?? (detectPostTypes === false ? 'manual' : DEFAULTS.postTypeSource),
    publishUrls: { ...DEFAULTS.publishUrls, ...saved.publishUrls },
    filter: { ...EMPTY_FILTER, ...(tags?.length ? { terms: { tags } } : {}), ...filter },
  }
}

/** A line of text that is saved as it is typed. */
interface TextOptions {
  name: string
  desc: string
  value: () => string
  save: (value: string) => void
  placeholder?: string
  /** Why this cannot be saved, or null. */
  problem?: (value: string) => string | null
  /** Paths to offer while typing. */
  suggest?: () => string[]
  /** Takes several, separated by commas. */
  list?: boolean
  visible?: () => boolean
}

const splitList = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean)

export class WorkbenchSettingTab extends PluginSettingTab {
  icon = 'newspaper'
  /** Whether the site and Hugo can be set by hand. Stays on, so that a field does not vanish while it is typed in. */
  private showConnection = false
  private readonly reconnect = debounce(() => void this.plugin.store.reload(), 800, true)

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super(plugin.app, plugin) }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { type: 'group', cls: 'hwb-settings-status', items: [this.status(), ...this.connectionFields()] },
      this.publishSettings(),
      {
        type: 'group',
        items: [
          { name: 'Open home at startup', desc: 'Show your posts when this vault opens.', control: { type: 'toggle', key: 'homeAtStartup' } },
          this.folderNotesPage(),
          this.hiddenFilesPage(),
        ],
      },
      { name: 'Post shortcut source', desc: 'Choose what Home uses to suggest shortcuts. Custom post types stay available in every mode.', control: { type: 'dropdown', key: 'postTypeSource', options: POST_TYPE_SOURCES } },
      this.detectedPostTypes(),
      this.customPostTypes(),
      ...this.changedSettings(),
    ]
  }

  /** Whether the site was found, in the first place people look when something is wrong. */
  private status(): SettingDefinitionRender {
    const { store } = this.plugin
    return {
      name: 'Your site',
      aliases: ['connection', 'status', 'version'],
      render: (setting) => {
        const icon = createSpan({ cls: 'hwb-status-icon', attr: { 'aria-hidden': 'true' } })
        setting.settingEl.prepend(icon)
        // On a phone, Obsidian keeps rows with this class on one line.
        setting.settingEl.addClass('hwb-status-row', 'mod-toggle')
        setting.descEl.setAttribute('role', 'status')
        let shown = ''
        let again!: ExtraButtonComponent
        let edit: ExtraButtonComponent | null = null
        setting.addExtraButton((button) => {
          again = button.setIcon('refresh-cw').setTooltip('Check again').onClick(() => {
            setting.setDesc('Checking…')
            shown = ''
            void store.reload()
          })
        })
        if (ON_COMPUTER) {
          setting.addExtraButton((button) => {
            edit = button.setIcon('settings-2').setTooltip('Choose the site or Hugo yourself').onClick(() => {
              this.showConnection = !this.showConnection
              this.refreshDomState()
              this.containerEl.querySelector<HTMLElement>('.hwb-status-row .hwb-edit-site')?.focus()
            })
            button.extraSettingsEl.addClass('hwb-edit-site')
          })
        }
        let drawn = false
        const show = () => {
          const { problem, ready, site } = store
          again.extraSettingsEl.toggle(!!problem)
          edit?.extraSettingsEl.toggle(!problem)
          if (problem && !this.showConnection) {
            this.showConnection = true
            // Only once this row is on the page.
            if (drawn) return this.refreshDomState()
          }
          const state = problem ? 'warning' : ready ? 'ok' : 'busy'
          const count = store.content.pages.length
          const facts = [
            ready ? `${count.toLocaleString()} ${count === 1 ? 'page' : 'pages'}` : '',
            site.languages.map((l) => l.label || l.key).join(', '),
            store.version ? `Hugo ${shortVersion(store.version)}` : '',
          ].filter(Boolean).join(' · ')
          const text = problem ?? (ready ? facts : 'Reading pages…')
          const signature = [state, text].join('|')
          // Setting equal text again would make screen readers repeat it.
          if (signature === shown) return
          shown = signature
          setting.settingEl.dataset.state = state
          setIcon(icon, { warning: 'alert-triangle', ok: 'circle-check', busy: 'loader' }[state])
          setting.setName(problem ? 'Your site needs attention' : readableUrl(site.baseUrl).replace(/^https?:\/\/|\/$/g, '') || 'Your site')
          setting.setDesc(text)
        }
        show()
        drawn = true
        const stop = store.onChange(show)
        // Obsidian draws into the same row again, and only clears its own parts.
        return () => {
          stop()
          icon.remove()
        }
      },
    }
  }

  private folderNotesPage(): SettingDefinitionPage {
    const { settings } = this.plugin
    const on = () => settings.folderNotes
    const { vault } = this.app
    return {
      type: 'page',
      name: 'Folder notes',
      desc: 'Click a folder in the file explorer to open its note.',
      displayValue: () => (settings.folderNotes ? 'On' : 'Off'),
      items: [
        {
          type: 'group',
          items: [
            {
              name: 'Open folder notes',
              desc: 'Click a folder to open its note. In your site, that is its index.md or _index.md if it has one. Turn off other folder note plugins first.',
              control: { type: 'toggle', key: 'folderNotes' },
            },
          ],
        },
        {
          type: 'group',
          visible: on,
          items: [
            {
              name: 'Folders with a note',
              desc: 'How their names look in the file explorer.',
              control: { type: 'dropdown', key: 'folderNoteStyle', options: FOLDER_STYLES },
            },
            {
              name: 'Note name',
              desc: '{{folder_name}} is the name of the folder. You can also use one name for all, such as README.',
              control: {
                type: 'text', key: 'folderNoteName', placeholder: DEFAULT_NOTE_NAME,
                validate: (value) => noteNameProblem(value) ?? (settings.folderNotesBeside && needsFolderName(value) ? 'Notes beside their folder need {{folder_name}} in their name.' : undefined),
              },
            },
            {
              name: 'Create notes automatically',
              desc: 'Give a folder a note when you make it in the file explorer. Not in your site, where you choose between a post and a collection.',
              control: { type: 'toggle', key: 'autoFolderNotes' },
            },
            this.text({
              name: 'Note template',
              desc: 'A note to copy into new folder notes outside your site. It can use {{title}}, {{date}} and {{time}}, or Templater.',
              value: () => settings.folderNoteTemplate,
              placeholder: 'None',
              suggest: () => vault.getMarkdownFiles().map((file) => file.path.replace(/\.md$/i, '')),
              problem: (value) => (!value.trim() || this.app.metadataCache.getFirstLinkpathDest(value.trim().replace(/\.md$/i, ''), '') ? null : 'There is no note with this name yet.'),
              save: (value) => { settings.folderNoteTemplate = value.trim() },
            }),
            this.text({
              name: 'Excluded folders',
              desc: 'Folders without a note, with everything in them. Separate them with commas. * stands for any text, as in */attachments.',
              value: () => settings.excludedFolders.join(', '),
              placeholder: 'None',
              list: true,
              suggest: () => vault.getAllFolders().map((folder) => folder.path),
              save: (value) => {
                settings.excludedFolders = splitList(value).map(cleanDir).filter(Boolean)
                this.plugin.folderNotes.settingsChanged()
              },
            }),
          ],
        },
      ],
    }
  }

  private hiddenFilesPage(): SettingDefinitionPage {
    const { hiddenFiles, settings } = this.plugin
    const { vault } = this.app
    return {
      type: 'page',
      name: 'Hidden files',
      desc: 'Leave files and folders out of the file explorer. Links and search still find them.',
      displayValue: () => (settings.hideHugoFiles || settings.hiddenFiles.length ? 'On' : 'Off'),
      items: [{
        type: 'group',
        items: [
          // Not when the vault is only the content folder.
          {
            name: "Hide Hugo's own files",
            desc: 'Themes, layouts, config, the built site and the like. Your content and static folders stay.',
            visible: () => settings.hideHugoFiles || hiddenFiles.hugoFiles.length > 0,
            control: { type: 'toggle', key: 'hideHugoFiles' },
          },
          this.text({
            name: 'Also hide',
            desc: 'Or right-click a file or folder and choose "Hide in file explorer". Separate paths with commas. * stands for any text, as in *.pdf, and ! in front keeps something visible.',
            value: () => settings.hiddenFiles.join(', '),
            placeholder: 'None',
            list: true,
            suggest: () => vault.getAllLoadedFiles().map((file) => file.path),
            save: (value) => {
              settings.hiddenFiles = splitList(value).map((part) => (part.startsWith('!') ? `!${cleanDir(part.slice(1))}` : cleanDir(part))).filter((part) => part && part !== '!')
              hiddenFiles.refresh()
            },
          }),
        ],
      }],
    }
  }

  /** Only shown when they are needed: most sites and programs are found without them. */
  private connectionFields(): SettingDefinitionRender[] {
    const { plugin } = this
    const { settings, store } = plugin
    if (!ON_COMPUTER) return []
    const visible = () => this.showConnection || !!store.problem
    return [
      this.connection({
        name: 'Site folder',
        desc: 'The folder with your Hugo config file, from the vault or as a full path.',
        value: () => settings.siteFolder,
        suggest: () => this.app.vault.getAllFolders().map((folder) => folder.path),
        save: (value) => {
          settings.siteFolder = value
          // Languages and folders of the previous site say nothing about this one.
          settings.lastSite = null
        },
        visible,
      }, () => store.paths?.siteRoot),
      this.connection({
        name: 'Hugo path',
        desc: 'The Hugo program. Each computer keeps its own path.',
        value: () => plugin.hugoPath,
        save: (value) => { plugin.hugoPath = value },
        visible,
      }, () => store.detectedBinary ?? undefined),
    ]
  }

  /** Settings without a field of their own, as almost nobody needs them. One that was changed must not be a mystery. */
  private changedSettings(): SettingDefinitionGroup[] {
    const { settings } = this.plugin
    const list = (value: string[]) => value.join(', ') || 'None'
    const rare: [name: string, keys: (keyof WorkbenchSettings)[], value: string][] = [
      ['Not pointed out in your text', ['ignoredChecks'], list(settings.ignoredChecks.map((check) => CHECK_NAMES[check]))],
      ['Required fields', ['requiredFields'], list(settings.requiredFields)],
      ['Ignored property checks', ['ignoredPropertyFields'], list(settings.ignoredPropertyFields)],
      ['Folders that need translations', ['translatedFolders'], list(settings.translatedFolders)],
      ['Longest title and description', ['titleMax', 'descriptionMax'], `${settings.titleMax} and ${settings.descriptionMax} characters`],
      ['Server arguments', ['serverArgs'], settings.serverArgs],
      ['Folder notes in the file explorer', ['hideFolderNotes'], settings.hideFolderNotes ? 'Hidden' : 'Shown'],
      ['Place of folder notes', ['folderNotesBeside'], settings.folderNotesBeside ? 'Beside the folder' : 'In the folder'],
      ['New folder notes', ['folderNoteType'], { md: 'Markdown', canvas: 'Canvas', base: 'Base' }[settings.folderNoteType]],
    ]
    const changed = rare.filter(([, keys]) => keys.some((key) => JSON.stringify(settings[key]) !== JSON.stringify(DEFAULTS[key])))
    if (!changed.length) return []
    return [{
      type: 'group',
      heading: 'Changed from the default',
      items: changed.map(([name, keys, value]): SettingDefinitionRender => ({
        name,
        desc: value,
        render: (setting) => {
          setting.addExtraButton((button) => button.setIcon('rotate-ccw').setTooltip(`Reset: ${name}`).onClick(() => {
            // A copy, so that nothing can change the defaults.
            Object.assign(settings, structuredClone(Object.fromEntries(keys.map((key) => [key, DEFAULTS[key]]))))
            void this.plugin.saveSettings()
            this.plugin.folderNotes.settingsChanged()
            this.plugin.store.emit()
            this.refresh()
          }))
        },
      })),
    }]
  }

  private publishSettings(): SettingDefinitionGroup {
    const { settings } = this.plugin
    return {
      type: 'group', heading: 'Publish',
      items: (Object.keys(PUBLISH_SITES) as (keyof PublishUrls)[]).map((site) => this.text({
        name: `${PUBLISH_SITES[site]} URL`,
        desc: 'Optional link shown in Publish. Does not change where Git pushes.',
        placeholder: 'https://example.com/',
        value: () => settings.publishUrls[site],
        save: (value) => {
          const url = publishUrl(value)
          if (url !== null) settings.publishUrls = { ...settings.publishUrls, [site]: url }
        },
        problem: (value) => publishUrl(value) === null ? 'Enter a full HTTP or HTTPS URL.' : null,
      })),
    }
  }

  private detectedPostTypes(): SettingDefinitionList {
    const custom = new Set(this.plugin.settings.postTypes.map((type) => type.id))
    const detected = this.plugin.postTypes.filter((type) => !custom.has(type.id))
    return {
      type: 'list', heading: 'Detected post types',
      emptyState: 'No additional shortcuts detected. Customized shortcuts are listed below.',
      items: detected.map((type) => this.postType(type, 'detected')),
    }
  }

  private customPostTypes(): SettingDefinitionList {
    const { postTypes } = this.plugin.settings
    return {
      type: 'list',
      heading: 'Custom post types',
      emptyState: 'Add a custom post type for a date-based diary, a specific archetype, or another shortcut the vault cannot infer.',
      items: postTypes.map((type) => this.postType(type)),
      addItem: { name: 'Add post type', action: () => this.editType(null) },
      onReorder: (from, to) => {
        const types = this.plugin.settings.postTypes
        types.splice(to, 0, ...types.splice(from, 1))
        this.typesChanged()
      },
    }
  }

  private postType(type: PostType, mode: 'custom' | 'detected' = 'custom'): SettingDefinitionRender {
    return {
      id: type.id,
      name: [type.icon, type.name].filter(Boolean).join(' '),
      desc: type.archetype ? `${type.path} · Archetype: ${type.archetype}` : type.path,
      render: (setting) => {
        setting.addExtraButton((button) => button.setIcon('pencil').setTooltip(`Edit ${type.name}`).onClick(() => this.editType(type, mode)))
      },
    }
  }

  private editType(type: PostType | null, mode: 'custom' | 'detected' = 'custom') {
    new PostTypeModal(this.plugin, type, (saved) => {
      const { postTypes } = this.plugin.settings
      const at = type ? postTypes.findIndex((item) => item.id === type.id) : -1
      if (at !== -1) postTypes.splice(at, 1, ...(saved ? [saved] : []))
      else if (saved) postTypes.push(saved)
      this.typesChanged()
    }, mode).open()
  }

  private typesChanged() {
    void this.plugin.saveSettings()
    this.plugin.store.emit()
    this.refresh()
  }

  private text(options: TextOptions): SettingDefinitionRender {
    const { name, desc, value, save, placeholder = '', problem, suggest, list, visible } = options
    return {
      name,
      desc,
      ...(visible ? { visible } : {}),
      render: (setting) => {
        const errorEl = setting.infoEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
        const check = (typed: string) => {
          const message = problem?.(typed) ?? ''
          errorEl.setText(message)
          input.inputEl.toggleClass('hwb-invalid', !!message)
          input.inputEl.setAttribute('aria-invalid', String(!!message))
          return !message
        }
        let input!: TextComponent
        setting.addText((text) => {
          input = text
          text.inputEl.setAttribute('aria-label', name)
          text.setPlaceholder(placeholder).setValue(value()).onChange((typed) => {
            // What was typed stays on screen, with the reason. The last good value stays in use.
            if (!check(typed)) return
            save(typed)
            void this.plugin.saveSettings()
          })
          if (suggest) new PathSuggest(this.app, text.inputEl, suggest, !!list)
        })
        check(value())
        return () => errorEl.remove()
      },
    }
  }

  /** A path that decides which site or Hugo is used. Shows what was found. */
  private connection(options: TextOptions, found: () => string | undefined): SettingDefinitionRender {
    const field = this.text({
      ...options,
      placeholder: 'Find automatically',
      save: (value) => {
        options.save(value.trim())
        this.reconnect()
      },
    })
    return {
      ...field,
      render: (setting, group) => {
        const clear = field.render(setting, group)
        const foundEl = setting.infoEl.createDiv({ cls: 'hwb-found' })
        const show = () => {
          const path = found()
          foundEl.setText(path ? `Found ${path}` : 'Not found')
        }
        show()
        const stop = this.plugin.store.onChange(show)
        return () => {
          stop()
          clear?.()
          foundEl.remove()
        }
      },
    }
  }

  async setControlValue(key: string, value: unknown) {
    if (key === 'folderNoteName' && typeof value === 'string') value = value.trim() || DEFAULT_NOTE_NAME
    await super.setControlValue(key, value)
    if (key === 'folderNotes' || key === 'folderNoteStyle' || key === 'folderNoteName') this.plugin.folderNotes.settingsChanged()
    if (key === 'hideHugoFiles') this.plugin.hiddenFiles.refresh()
    if (key === 'postTypeSource') {
      this.plugin.store.emit()
      this.refresh()
    }
  }

  hide() {
    this.showConnection = false
    super.hide()
  }

  /** Shows the settings as they are now, if the page is open. */
  refresh() {
    if (!this.containerEl?.isShown()) return
    this.update()
  }
}
