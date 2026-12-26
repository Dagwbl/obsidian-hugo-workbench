import { debounce, PluginSettingTab, requireApiVersion, setIcon, Setting } from 'obsidian'
import type { SettingDefinitionGroup, SettingDefinitionItem, SettingDefinitionList, SettingDefinitionPage, SettingDefinitionRender, TextComponent } from 'obsidian'
import { DEFAULT_NOTE_NAME, needsFolderName, noteNameProblem } from '../core/folder-notes'
import type { NoteType } from '../core/folder-notes'
import { MAIN_SECTIONS } from '../core/pages'
import type { ContentCheck } from '../core/content'
import type { PostType } from '../core/post-types'
import { shortVersion } from '../hugo/cli'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { HugoSite, PageFilter } from '../types'
import { contentFolders } from './new-post'
import { PostTypeModal } from './post-type'
import { cleanDir, PathSuggest, readableUrl } from './util'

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
  /** How a folder with a note looks in the file explorer. */
  folderNoteStyle: FolderStyle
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

export type FolderStyle = keyof typeof FOLDER_STYLES
const FOLDER_STYLES = { underline: 'Underline', bold: 'Bold', italic: 'Italic', 'bold-italic': 'Bold italic', none: 'Like other folders' }

export const EMPTY_FILTER: PageFilter = { text: '', folder: MAIN_SECTIONS, language: '', draft: 'all', tag: '', from: '', to: '', missingLanguage: '' }

/** Also used when the field is empty: without --renderToMemory, drafts reach the publish folder. */
export const DEFAULT_SERVER_ARGS = '--renderToMemory --disableFastRender'

const CONTENT_CHECKS: [check: ContentCheck, name: string, desc: string][] = [
  ['comments', 'Obsidian comments', '%%text%% is hidden here, but readers of your site can see it.'],
  ['wikilinks', 'Wikilinks and embeds', '[[note]] and ![[image.png]], which Hugo shows as text.'],
  ['links', 'Broken links and images', 'Links to notes and images that Hugo cannot find.'],
  ['highlights', 'Highlights', '==text==, unless your site turns them on.'],
  ['callouts', 'Callouts', '> [!note], unless your theme has a template for them.'],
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
  folderNoteStyle: 'underline',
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
  private readonly reconnect = debounce(() => void this.plugin.store.reload(), 800, true)

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super(plugin.app, plugin) }

  /** Obsidian 1.13 and later draw the pages from this and can search them. Before, drawPage does. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      { type: 'group', cls: 'hwb-settings-status', items: [this.status()] },
      {
        type: 'group',
        items: [
          this.toggle('Open home at startup', 'Show the Hugo home page when this vault opens.', 'homeAtStartup'),
          this.folderNotesPage(),
          this.checksPage(),
          ...(ON_COMPUTER ? [this.connectionPage()] : []),
        ],
      },
      this.postTypes(),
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
        setting.addExtraButton((button) => button.setIcon('refresh-cw').setTooltip('Check again').onClick(() => {
          setting.setDesc('Checking…')
          void store.reload()
        }))
        let shown = ''
        const show = () => {
          const { problem, ready, site } = store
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
            this.toggle('Hide folder notes', 'Leave the note out of the file explorer when its folder opens it.', 'hideFolderNotes', changed, on),
            this.choice('Folders with a note', 'How their names look in the file explorer.', FOLDER_STYLES, () => settings.folderNoteStyle, (value) => {
              settings.folderNoteStyle = value as FolderStyle
              changed()
            }, on),
          ],
        },
        {
          type: 'group',
          heading: 'Name and place',
          visible: on,
          items: [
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
            this.choice('Note location', 'Beside the folder needs {{folder_name}} in the note name. Index files are always in the folder.', { inside: 'In the folder', beside: 'Beside the folder' }, () => (settings.folderNotesBeside ? 'beside' : 'inside'), (value) => {
              settings.folderNotesBeside = value === 'beside'
              changed()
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
        {
          type: 'group',
          heading: 'New notes',
          visible: on,
          items: [
            this.toggle('Create notes automatically', 'Give a folder a note when you make it in the file explorer. Not in your site, where you choose between a post and a collection.', 'autoFolderNotes'),
            this.choice('New note type', 'All of them open when you click a folder. Index files are always Markdown.', { md: 'Markdown', canvas: 'Canvas', ...(requireApiVersion('1.9.10') ? { base: 'Base' } : {}) }, () => settings.folderNoteType, (value) => { settings.folderNoteType = value as NoteType }),
            this.text({
              name: 'Note template',
              desc: 'A note to copy into new folder notes outside your site. It can use {{title}}, {{date}} and {{time}}, or Templater.',
              value: () => settings.folderNoteTemplate,
              placeholder: 'None',
              suggest: () => vault.getMarkdownFiles().map((file) => file.path.replace(/\.md$/i, '')),
              problem: (value) => (!value.trim() || this.app.metadataCache.getFirstLinkpathDest(value.trim().replace(/\.md$/i, ''), '') ? null : 'There is no note with this name yet.'),
              save: (value) => { settings.folderNoteTemplate = value.trim() },
            }),
          ],
        },
      ],
    }
  }

  private checksPage(): SettingDefinitionPage {
    const { settings, store } = this.plugin
    const wholeNumber = (value: string) => (/^[1-9]\d*$/.test(value.trim()) ? null : 'Enter a whole number, 1 or more.')
    const limit = (name: string, key: 'titleMax' | 'descriptionMax') => this.text({
      name,
      desc: 'In characters. Chinese, Japanese and Korean characters count as two.',
      value: () => String(settings[key]),
      problem: wholeNumber,
      save: (value) => {
        settings[key] = Number(value)
        store.emit()
      },
    }, (input) => {
      input.inputEl.inputMode = 'numeric'
      input.inputEl.addClass('hwb-number-input')
    })
    return {
      type: 'page',
      name: 'Checks',
      desc: 'What to look for in your posts before they go online.',
      displayValue: () => {
        const on = CONTENT_CHECKS.filter(([check]) => !settings.ignoredChecks.includes(check)).length
        return on === CONTENT_CHECKS.length ? 'All on' : `${on} of ${CONTENT_CHECKS.length} on`
      },
      items: [
        { type: 'group', heading: 'Text that looks different on your site', items: CONTENT_CHECKS.map((check) => this.contentCheck(...check)) },
        {
          type: 'group',
          heading: 'Front matter',
          items: [
            this.text({
              name: 'Required fields',
              desc: 'Fields every page must have, separated by commas.',
              value: () => settings.requiredFields.join(', '),
              placeholder: 'None',
              save: (value) => {
                settings.requiredFields = splitList(value)
                store.emit()
              },
            }),
            limit('Longest title', 'titleMax'),
            limit('Longest description', 'descriptionMax'),
          ],
        },
        {
          type: 'group',
          heading: 'Translations',
          visible: () => store.site.languages.length > 1 || settings.translatedFolders.length > 0,
          items: [this.text({
            name: 'Translated folders',
            desc: 'Where to point out missing translations, separated by commas. Leave empty for the main sections of your site, or enter * for all folders.',
            value: () => settings.translatedFolders.join(', '),
            placeholder: store.site.mainSections?.join(', ') ?? 'All folders',
            list: true,
            suggest: () => contentFolders(this.plugin),
            save: (value) => {
              settings.translatedFolders = splitList(value).map(cleanDir).filter(Boolean)
              store.emit()
            },
          })],
        },
      ],
    }
  }

  private connectionPage(): SettingDefinitionPage {
    const { plugin } = this
    const { settings, store } = plugin
    return {
      type: 'page',
      name: 'Site and Hugo',
      desc: 'Only needed when your site or Hugo is not found by itself.',
      displayValue: () => (settings.siteFolder || plugin.hugoPath ? 'Set by hand' : 'Automatic'),
      status: () => (store.problem ? 'warning' : null),
      items: [
        { type: 'group', cls: 'hwb-settings-status', items: [this.status()] },
        {
          type: 'group',
          items: [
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
            }, () => store.paths?.siteRoot),
            this.connection({
              name: 'Hugo path',
              desc: `The Hugo program.${requireApiVersion('1.8.7') ? ' Each computer keeps its own path.' : ''}`,
              value: () => plugin.hugoPath,
              save: (value) => { plugin.hugoPath = value },
            }, () => store.cli?.binary),
            this.text({
              name: 'Server arguments',
              desc: 'Added to "hugo server -D -F" the next time the preview starts. Keep --renderToMemory: without it, drafts are written to the folder your site is published from.',
              value: () => (settings.serverArgs === DEFAULT_SERVER_ARGS ? '' : settings.serverArgs),
              placeholder: DEFAULT_SERVER_ARGS,
              save: (value) => { settings.serverArgs = value.trim() || DEFAULT_SERVER_ARGS },
            }, (input) => { input.inputEl.addClass('hwb-wide-input') }),
          ],
        },
      ],
    }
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

  private text(options: TextOptions, more?: (text: TextComponent) => void): SettingDefinitionRender {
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
          more?.(text)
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

  private toggle(name: string, desc: string, key: 'homeAtStartup' | 'folderNotes' | 'hideFolderNotes' | 'autoFolderNotes', changed?: () => void, visible?: () => boolean): SettingDefinitionRender {
    const { settings } = this.plugin
    return this.toggleRow(name, desc, () => settings[key], (value) => {
      settings[key] = value
      changed?.()
    }, visible)
  }

  private contentCheck(check: ContentCheck, name: string, desc: string): SettingDefinitionRender {
    const { settings, store } = this.plugin
    return this.toggleRow(name, desc, () => !settings.ignoredChecks.includes(check), (on) => {
      settings.ignoredChecks = [...settings.ignoredChecks.filter((c) => c !== check), ...(on ? [] : [check])]
      store.emit()
    })
  }

  private toggleRow(name: string, desc: string, value: () => boolean, change: (value: boolean) => void, visible?: () => boolean): SettingDefinitionRender {
    return {
      name,
      desc,
      ...(visible ? { visible } : {}),
      render: (setting) => {
        setting.addToggle((toggle) => {
          toggle.toggleEl.setAttribute('aria-label', name)
          toggle.setValue(value()).onChange((on) => {
            change(on)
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
