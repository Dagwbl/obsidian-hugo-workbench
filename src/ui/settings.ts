import { debounce, PluginSettingTab, requireApiVersion, setIcon, Setting } from 'obsidian'
import type { ExtraButtonComponent, SettingDefinitionGroup, SettingDefinitionItem, SettingDefinitionList, SettingDefinitionPage, SettingDefinitionRender, TextComponent } from 'obsidian'
import { DEFAULT_NOTE_NAME, needsFolderName, noteNameProblem } from '../core/folder-notes'
import type { NoteType } from '../core/folder-notes'
import { MAIN_SECTIONS } from '../core/pages'
import type { ContentCheck } from '../core/content'
import type { PostType } from '../core/post-types'
import { shortVersion } from '../hugo/cli'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { HugoSite, PageFilter } from '../types'
import { CHECK_NAMES } from './content'
import { PostTypeModal } from './post-type'
import { cleanDir, PathSuggest, readableUrl } from './util'

/** Those without a field on the settings page show up there once they are changed: see changedSettings. */
export interface WorkbenchSettings {
  /** Only read by old versions of Obsidian, and to take over a path set before 0.3. Use plugin.hugoPath. */
  hugoPath: string
  /** Relative to the vault, or absolute. Empty: search in and around the vault. */
  siteFolder: string
  serverArgs: string
  /** Where missing translations are pointed out. Empty: the main sections. "*": everywhere. */
  translatedFolders: string[]
  requiredFields: string[]
  /** Limits of search results. */
  titleMax: number
  descriptionMax: number
  /** Checks of the text that are turned off. */
  ignoredChecks: ContentCheck[]
  followActive: boolean
  filter: PageFilter
  postTypes: PostType[]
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
  /** Only used by old versions of Obsidian: whether the post details were put in the sidebar. */
  panelAdded: boolean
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
  titleMax: 60,
  descriptionMax: 160,
  ignoredChecks: [],
  followActive: true,
  filter: EMPTY_FILTER,
  postTypes: [],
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
  panelAdded: false,
  lastSite: null,
}

export function mergeSettings(data: Partial<WorkbenchSettings> | null): WorkbenchSettings {
  // Until 0.5 only tags could be picked.
  const { tags, ...filter }: Partial<PageFilter> & { tags?: string[] } = data?.filter ?? {}
  return { ...DEFAULTS, ...data, filter: { ...EMPTY_FILTER, ...(tags?.length ? { terms: { tags } } : {}), ...filter } }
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
const holds = (rule: boolean | (() => boolean) | undefined) => (typeof rule === 'function' ? rule() : rule ?? true)

export class WorkbenchSettingTab extends PluginSettingTab {
  icon = 'newspaper'
  private cleanups: (() => void)[] = []
  /** Name of the page that is open, before Obsidian 1.13. Null is the first page. */
  private openPage: string | null = null
  /** Whether the site and Hugo can be set by hand. Stays on, so that a field does not vanish while it is typed in. */
  private showConnection = false
  private readonly reconnect = debounce(() => void this.plugin.store.reload(), 800, true)

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super(plugin.app, plugin) }

  /** Obsidian 1.13 and later draw the pages from this and can search them. Before, drawPage does. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { type: 'group', cls: 'hwb-settings-status', items: [this.status(), ...this.connectionFields()] },
      {
        type: 'group',
        items: [
          this.toggle('Open home at startup', 'Show your posts when this vault opens.', 'homeAtStartup'),
          this.folderNotesPage(),
          this.hiddenFilesPage(),
        ],
      },
      this.postTypes(),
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
              this.redraw()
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
            if (drawn) return this.redraw()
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
    const changed = () => this.plugin.folderNotes.settingsChanged()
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
            this.toggle('Open folder notes', 'Click a folder to open its note. In your site, that is its index.md or _index.md if it has one. Turn off other folder note plugins first.', 'folderNotes', () => {
              changed()
              this.redraw()
            }),
          ],
        },
        {
          type: 'group',
          visible: on,
          items: [
            this.choice('Folders with a note', 'How their names look in the file explorer.', FOLDER_STYLES, () => settings.folderNoteStyle, (value) => {
              settings.folderNoteStyle = value as FolderStyle
              changed()
            }),
            this.text({
              name: 'Note name',
              desc: '{{folder_name}} is the name of the folder. You can also use one name for all, such as README.',
              value: () => settings.folderNoteName,
              placeholder: DEFAULT_NOTE_NAME,
              problem: (value) => noteNameProblem(value) ?? (settings.folderNotesBeside && needsFolderName(value) ? 'Notes beside their folder need {{folder_name}} in their name.' : null),
              save: (value) => {
                settings.folderNoteName = value.trim() || DEFAULT_NOTE_NAME
                changed()
              },
            }),
            this.toggle('Create notes automatically', 'Give a folder a note when you make it in the file explorer. Not in your site, where you choose between a post and a collection.', 'autoFolderNotes'),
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
                changed()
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
          this.toggle('Hide Hugo\'s own files', 'Themes, layouts, config, the built site and the like. Your content and static folders stay.', 'hideHugoFiles', () => hiddenFiles.refresh(), () => settings.hideHugoFiles || hiddenFiles.hugoFiles.length > 0),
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
        desc: `The Hugo program.${requireApiVersion('1.8.7') ? ' Each computer keeps its own path.' : ''}`,
        value: () => plugin.hugoPath,
        save: (value) => { plugin.hugoPath = value },
        visible,
      }, () => store.cli?.binary),
    ]
  }

  /** Settings without a field of their own, as almost nobody needs them. One that was changed must not be a mystery. */
  private changedSettings(): SettingDefinitionGroup[] {
    const { settings } = this.plugin
    const list = (value: string[]) => value.join(', ') || 'None'
    const rare: [name: string, keys: (keyof WorkbenchSettings)[], value: string][] = [
      ['Not pointed out in your text', ['ignoredChecks'], list(settings.ignoredChecks.map((check) => CHECK_NAMES[check]))],
      ['Required fields', ['requiredFields'], list(settings.requiredFields)],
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

  private postTypes(): SettingDefinitionList {
    const { postTypes } = this.plugin.settings
    return {
      type: 'list',
      heading: 'Post types',
      emptyState: 'No post types yet. Add one for your diary, notes or recipes: each gets its own button on the home page and a command.',
      items: postTypes.map((type) => this.postType(type)),
      addItem: { name: 'Add post type', action: () => this.editType(null) },
      onReorder: (from, to) => {
        const types = this.plugin.settings.postTypes
        types.splice(to, 0, ...types.splice(from, 1))
        this.typesChanged()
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
        // From 1.13 on, Obsidian adds a handle to drag it by.
        if (at > 0 && !requireApiVersion('1.13.0')) {
          setting.addExtraButton((button) => button.setIcon('arrow-up').setTooltip(`Move ${type.name} up`).onClick(() => {
            postTypes.splice(at - 1, 0, ...postTypes.splice(at, 1))
            this.typesChanged()
          }))
        }
        setting.addExtraButton((button) => button.setIcon('pencil').setTooltip(`Edit ${type.name}`).onClick(() => this.editType(type)))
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
          foundEl.setText(path ? `Using ${path}` : 'Not found')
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

  private choice(name: string, desc: string, options: Record<string, string>, value: () => string, change: (value: string) => void, visible?: () => boolean): SettingDefinitionRender {
    return {
      name,
      desc,
      ...(visible ? { visible } : {}),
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

  private toggle(name: string, desc: string, key: 'homeAtStartup' | 'hideHugoFiles' | 'folderNotes' | 'autoFolderNotes', changed?: () => void, visible?: () => boolean): SettingDefinitionRender {
    const { settings } = this.plugin
    return {
      name,
      desc,
      ...(visible ? { visible } : {}),
      render: (setting) => {
        setting.addToggle((toggle) => {
          toggle.toggleEl.setAttribute('aria-label', name)
          toggle.setValue(settings[key]).onChange((on) => {
            settings[key] = on
            changed?.()
            void this.plugin.saveSettings()
          })
        })
      },
    }
  }

  /** Only called by Obsidian before 1.13. */
  display() { this.drawPage() }

  /** The same pages for Obsidian before 1.13, which has no pages of its own. */
  private drawPage() {
    this.cleanUp()
    const { containerEl } = this
    containerEl.empty()
    const items = this.getSettingDefinitions()
    const pages = items.flatMap((item) => ('items' in item ? item.items ?? [] : [])).filter((item): item is SettingDefinitionPage => 'type' in item)
    const page = pages.find(({ name }) => name === this.openPage)
    if (page) {
      new Setting(containerEl).setName(page.name).setHeading().then((setting) => {
        setting.settingEl.addClass('hwb-settings-back')
        setting.addExtraButton((button) => {
          button.setIcon('arrow-left').setTooltip('Back').onClick(() => this.goTo(null))
          setting.settingEl.prepend(button.extraSettingsEl)
        })
      })
    }
    for (const item of page?.items ?? items) this.drawGroup(item as SettingDefinitionGroup | SettingDefinitionList)
  }

  private drawGroup(group: SettingDefinitionGroup | SettingDefinitionList) {
    if (!holds(group.visible)) return
    const el = this.containerEl.createDiv({ cls: ['hwb-settings-group', ...(group.cls ? [group.cls] : [])] })
    const add = 'addItem' in group ? group.addItem : undefined
    if (group.heading) {
      const heading = new Setting(el).setName(group.heading).setHeading()
      if (add) heading.addButton((button) => button.setButtonText(add.name).onClick(() => add.action(button.buttonEl)))
    }
    for (const item of group.items ?? []) {
      if (!holds(item.visible)) continue
      const setting = new Setting(el).setName(item.name)
      if (item.desc) setting.setDesc(item.desc)
      if ('type' in item) this.drawPageLink(setting, item)
      else {
        const cleanup = ((item as SettingDefinitionRender).render as (setting: Setting) => void | (() => void))(setting)
        if (cleanup) this.cleanups.push(cleanup)
      }
    }
    if (!group.items?.length && 'emptyState' in group && group.emptyState) el.createDiv({ cls: 'hwb-hint', text: group.emptyState as string })
  }

  private drawPageLink(setting: Setting, { name, displayValue }: SettingDefinitionPage) {
    setting.settingEl.addClass('hwb-settings-link')
    setting.controlEl.createSpan({ cls: 'hwb-settings-value', text: typeof displayValue === 'function' ? displayValue() : displayValue ?? '' })
    setting.addExtraButton((button) => {
      button.setIcon('chevron-right').setTooltip(`Open ${name}`)
      // A click on the button also reaches the row.
      setting.settingEl.addEventListener('click', () => this.goTo(name))
    })
  }

  private goTo(page: string | null) {
    this.openPage = page
    this.drawPage()
    this.containerEl.scrollTop = 0
    this.containerEl.querySelector<HTMLElement>('.clickable-icon')?.focus({ preventScroll: true })
  }

  hide() {
    this.cleanUp()
    this.openPage = null
    this.showConnection = false
    super.hide()
  }

  private cleanUp() { for (const cleanup of this.cleanups.splice(0)) cleanup() }

  /** Shows or hides what depends on another setting. */
  private redraw() {
    if (requireApiVersion('1.13.0')) this.refreshDomState()
    else this.drawPage()
  }

  /** Shows the settings as they are now, if the page is open. */
  refresh() {
    if (!this.containerEl.isShown()) return
    // Before Obsidian 1.13 there is no update().
    if (requireApiVersion('1.13.0')) this.update()
    else this.drawPage()
  }
}
