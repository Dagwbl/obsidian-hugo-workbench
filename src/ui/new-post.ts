import { AbstractInputSuggest, Modal, Notice, normalizePath, Setting } from 'obsidian'
import type { App, TextComponent } from 'obsidian'
import { slugify } from '../core/checks'
import { buildCollections, flatten } from '../core/collections'
import { buildPage } from '../core/pages'
import { postPlace } from '../core/post-types'
import type { PostType } from '../core/post-types'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { HugoSite } from '../types'
import { createPage, openPage } from './actions'
import { cleanDir, dateFormatter, messageOf, withAncestors } from './util'

type Target = { path: string } | { hint: string } | { problem: string }

/** Offers folders by path or by the title of their collection. */
export class FolderSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, input: HTMLInputElement, private readonly folders: string[], private readonly titles: Map<string, string>, private readonly pick: (folder: string) => void) { super(app, input) }

  getSuggestions(query: string) {
    const text = query.toLowerCase()
    return this.folders.filter((folder) => folder.toLowerCase().includes(text) || !!this.titles.get(folder)?.toLowerCase().includes(text))
  }

  renderSuggestion(folder: string, el: HTMLElement) {
    el.setText(folder)
    const title = this.titles.get(folder)
    if (title) el.createSpan({ cls: 'hwb-suggest-title', text: title })
  }

  selectSuggestion(folder: string) {
    this.setValue(folder)
    this.pick(folder)
    this.close()
  }
}

/** Where a new page goes. The suffix is left out only where the folder alone gives the language. */
export function newPostPath(site: HugoSite, language: string, folder: string, name: string): string {
  const dir = cleanDir(site.languages.find((l) => l.key === language)?.contentDir ?? site.contentDir)
  const base = [dir, folder, name].filter(Boolean).join('/')
  const separateDirs = new Set(site.languages.map((l) => cleanDir(l.contentDir))).size > 1
  const plainWorks = site.languages.length === 1 || (separateDirs && buildPage(`${base}.md`, '', site).language === language)
  return normalizePath(plainWorks ? `${base}.md` : `${base}.${language}.md`)
}

/** Every folder below the content folders. */
export function contentFolders({ app, store }: HugoWorkbenchPlugin): string[] {
  const dirs = [...new Set(store.site.languages.map((l) => cleanDir(l.contentDir)))].sort((a, b) => b.length - a.length)
  const inVault = app.vault.getAllFolders().flatMap(({ path }) => {
    const dir = dirs.find((d) => d === '' ? path !== '/' : path.startsWith(`${d}/`))
    return dir === undefined ? [] : [dir ? path.slice(dir.length + 1) : path]
  })
  return [...new Set([...inVault, ...store.all.flatMap((p) => withAncestors(p.folder))])].sort((a, b) => a.localeCompare(b))
}

export function collectionTitles({ store }: HugoWorkbenchPlugin): Map<string, string> {
  const { collections, pages } = store.content
  return new Map(flatten(buildCollections(pages, collections, '', store.site)).map(({ collection }) => [collection.folder, collection.title]))
}

/** macOS and Windows treat "Posts" and "posts" as one folder, but Hugo and Obsidian do not. */
export function matchFolder(plugin: HugoWorkbenchPlugin, value: string): string {
  const typed = cleanDir(value)
  const known = contentFolders(plugin)
  return known.includes(typed) ? typed : known.find((f) => f.toLowerCase() === typed.toLowerCase()) ?? typed
}

export function folderProblem(folder: string): string | null {
  if (/[:*?"<>|]/.test(folder)) return 'A folder cannot contain : * ? " < > or |.'
  return folder.split('/').some((part) => part.startsWith('.')) ? 'Obsidian hides names that start with a dot.' : null
}

export class NewPostModal extends Modal {
  private readonly type: PostType | null
  /** One moment for the whole window, so the filename does not change while typing. */
  private readonly formatDate = dateFormatter()
  private folder: string
  private language: string
  private postTitle = ''
  private name: string
  private nameEdited = false
  private busy = false
  private closed = false
  private nameField!: TextComponent
  private pathEl!: HTMLElement
  private errorEl!: HTMLElement
  private createButton!: HTMLButtonElement

  constructor(private readonly plugin: HugoWorkbenchPlugin, defaults: { folder?: string; language?: string; type?: PostType } = {}) {
    super(plugin.app)
    const { store } = plugin
    const active = this.app.workspace.getActiveFile()
    const page = active ? store.get(active.path) : undefined
    this.type = defaults.type ?? null
    const place = this.type && postPlace(this.type, '', this.formatDate)
    this.name = place?.name ?? ''
    this.folder = place?.folder ?? (defaults.folder || page?.folder || '')
    this.language = this.type ? this.type.language || store.site.defaultLanguage : defaults.language || page?.language || store.site.defaultLanguage
    if (!store.site.languages.some((l) => l.key === this.language)) this.language = store.site.languages[0]!.key
  }

  onOpen() {
    const { contentEl, plugin } = this
    const { site } = plugin.store
    this.setTitle(this.type ? `New ${this.type.name}` : 'New post')
    contentEl.addClass('hwb-new-post')

    new Setting(contentEl).setName('Title').addText((text) => {
      text.onChange((value) => {
        this.postTitle = value.trim()
        if (!this.nameEdited) {
          this.name = this.type ? postPlace(this.type, value, this.formatDate).name : slugify(value)
          this.nameField.inputEl.value = this.name
        }
        this.changed()
      })
      text.inputEl.setAttribute('aria-label', 'Title')
      this.submitOnEnter(text.inputEl)
      window.setTimeout(() => text.inputEl.focus(), 0)
    })

    new Setting(contentEl).setName('Folder').setDesc('Inside the content folder. Created if it does not exist.').addText((text) => {
      const pick = (value: string) => {
        this.folder = value
        this.changed()
      }
      text.inputEl.setAttribute('aria-label', 'Folder')
      text.setPlaceholder('posts').setValue(this.folder).onChange(pick)
      new FolderSuggest(this.app, text.inputEl, contentFolders(plugin), collectionTitles(plugin), pick)
    })

    if (site.languages.length > 1) {
      new Setting(contentEl).setName('Language').addDropdown((dropdown) => {
        dropdown.selectEl.setAttribute('aria-label', 'Language')
        for (const { key, label } of site.languages) dropdown.addOption(key, label || key)
        dropdown.setValue(this.language).onChange((value) => {
          this.language = value
          this.changed()
        })
      })
    }

    new Setting(contentEl).setName('Filename').addText((text) => {
      this.nameField = text.setValue(this.name)
      text.inputEl.setAttribute('aria-label', 'Filename')
      text.onChange((value) => {
        this.name = value
        this.nameEdited = value.trim() !== ''
        this.changed()
      })
      this.submitOnEnter(text.inputEl)
    })

    this.pathEl = contentEl.createDiv({ cls: 'hwb-path-preview', attr: { 'aria-live': 'polite' } })
    this.errorEl = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
    this.createButton = buttons.createEl('button', { text: 'Create post', cls: 'mod-cta', attr: { type: 'button' } })
    this.createButton.addEventListener('click', () => void this.submit())
    buttons.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close())
    this.changed()
  }

  onClose() {
    this.closed = true
    this.contentEl.empty()
  }

  private submitOnEnter(input: HTMLInputElement) {
    input.addEventListener('keydown', (evt) => {
      if (evt.key !== 'Enter' || evt.isComposing) return
      evt.preventDefault()
      void this.submit()
    })
  }

  /** The path to create, or the reason there is none yet. */
  private target(): Target {
    const { store } = this.plugin
    const { site } = store
    if (ON_COMPUTER && !store.cli) return { problem: store.problem ?? 'Still looking for Hugo. Close this window and try again in a moment.' }
    const folder = matchFolder(this.plugin, this.folder)
    let name = this.name.trim().replace(/\.md$/i, '')
    const suffix = site.languages.find((l) => name.toLowerCase().endsWith(`.${l.key.toLowerCase()}`))
    if (suffix) name = name.slice(0, -suffix.key.length - 1)
    if (!name) return { hint: 'Enter a title or a filename.' }
    if (/[\\/:*?"<>|]/.test(name)) return { problem: 'A filename cannot contain \\ / : * ? " < > or |.' }
    const folderIssue = folderProblem(folder)
    if (folderIssue) return { problem: folderIssue }
    if (name.startsWith('.')) return { problem: 'Obsidian hides names that start with a dot.' }

    const path = newPostPath(site, this.language, folder, name)
    if (this.app.vault.getAbstractFileByPath(path)) return { problem: `${path} already exists.` }
    const bundle = this.app.vault.getFolderByPath(path.slice(0, path.lastIndexOf('/') + 1) + name)?.children.find((f) => /^index\.(.+\.)?md$/.test(f.name))
    if (bundle) return { problem: `${bundle.path} already uses this name.` }
    const { pathKey, language } = buildPage(path, '', site)
    const twin = store.all.find((p) => p.pathKey === pathKey && p.language === language)?.path
    if (twin) return { problem: `${twin} is already this page in this language.` }
    return { path }
  }

  private changed() {
    const target = this.target()
    this.pathEl.setText('path' in target ? target.path : 'hint' in target ? target.hint : '')
    this.errorEl.setText('problem' in target ? target.problem : '')
    this.createButton.disabled = this.busy || !('path' in target)
    this.createButton.setText(this.busy ? 'Creating…' : 'Create post')
  }

  private async submit() {
    const target = this.target()
    if (this.busy || !('path' in target)) return
    const { path } = target
    this.busy = true
    this.changed()
    try {
      await createPage(this.plugin, path, this.type?.archetype ?? '', this.postTitle)
    } catch (e) {
      if (this.closed) {
        new Notice(`The post was not created. ${messageOf(e)}`)
        return
      }
      this.busy = false
      this.changed()
      this.errorEl.setText(messageOf(e))
      return
    }
    this.close()
    await openPage(this.app, path)
  }
}
