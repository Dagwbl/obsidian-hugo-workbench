import { Modal, Setting } from 'obsidian'
import type { TextComponent } from 'obsidian'
import { setFrontMatterValue } from '../core/frontmatter'
import { buildPage } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { createParent, openPage, usesToml } from './actions'
import { collectionTitles, contentFolders, folderProblem, FolderSuggest, matchFolder, newPostPath } from './new-post'
import { messageOf } from './util'

/** Gives a folder, new or existing, its _index file. */
export class NewCollectionModal extends Modal {
  private folder: string
  /** What the folder field starts with when only the folder above is known. */
  private readonly start: string
  private language: string
  private name = ''
  private description = ''
  private busy = false
  private titleField!: TextComponent
  private pathEl!: HTMLElement
  private hintEl!: HTMLElement
  private errorEl!: HTMLElement
  private createButton!: HTMLButtonElement

  constructor(private readonly plugin: HugoWorkbenchPlugin, defaults: { folder?: string; parent?: string; language?: string } = {}) {
    super(plugin.app)
    const { site } = plugin.store
    this.start = defaults.parent ? `${defaults.parent}/` : ''
    this.folder = defaults.folder ?? this.start
    this.language = defaults.language || site.defaultLanguage
    if (!site.languages.some((l) => l.key === this.language)) this.language = site.languages[0]!.key
  }

  onOpen() {
    const { contentEl, plugin } = this
    const { site } = plugin.store
    this.setTitle(this.folder && !this.start ? `Create a page for ${this.folder}` : 'New collection')
    contentEl.addClass('hwb-new-post')

    new Setting(contentEl).setName('Folder').setDesc('Inside the content folder, such as posts/travel.').addText((text) => {
      const pick = (value: string) => {
        this.folder = value
        this.changed()
      }
      text.inputEl.setAttribute('aria-label', 'Folder')
      text.setPlaceholder('posts/travel').setValue(this.folder).onChange(pick)
      new FolderSuggest(this.app, text.inputEl, contentFolders(plugin), collectionTitles(plugin), pick)
      if (this.start) window.setTimeout(() => {
        text.inputEl.focus()
        text.inputEl.setSelectionRange(this.start.length, this.start.length)
      }, 0)
    })
    new Setting(contentEl).setName('Title').addText((text) => {
      this.titleField = text
      text.inputEl.setAttribute('aria-label', 'Title')
      text.onChange((value) => { this.name = value.trim() })
      if (this.folder && !this.start) window.setTimeout(() => text.inputEl.focus(), 0)
    })
    new Setting(contentEl).setName('Description').setDesc('Optional. Many themes show it above the posts.').addText((text) => {
      text.inputEl.setAttribute('aria-label', 'Description')
      text.onChange((value) => { this.description = value.trim() })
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
    this.pathEl = contentEl.createDiv({ cls: 'hwb-path-preview', attr: { 'aria-live': 'polite' } })
    this.hintEl = contentEl.createDiv({ cls: 'hwb-hint' })
    this.errorEl = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
    this.createButton = buttons.createEl('button', { text: 'Create collection', cls: 'mod-cta', attr: { type: 'button' } })
    this.createButton.addEventListener('click', () => void this.submit())
    buttons.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close())
    this.changed()
  }

  onClose() { this.contentEl.empty() }

  private target(): { folder: string; path: string } | { problem: string } {
    const { store } = this.plugin
    const folder = matchFolder(this.plugin, this.folder)
    if (!folder || (this.start && this.folder === this.start)) return { problem: '' }
    const issue = folderProblem(folder)
    if (issue) return { problem: issue }
    const post = store.content.pages.find((p) => p.bundle && `${folder}/`.startsWith(`${p.translationKey.slice(0, -'index'.length)}`))
    if (post) return { problem: `${folder} belongs to the post "${post.title}".` }
    const path = newPostPath(store.site, this.language, folder, '_index')
    const { language, translationKey } = buildPage(path, '', store.site)
    const existing = store.all.find((p) => p.translationKey === translationKey && p.language === language)
    return existing ? { problem: `${existing.path} already exists.` } : { folder, path }
  }

  private changed() {
    const target = this.target()
    const ready = 'path' in target
    this.pathEl.setText(ready ? target.path : '')
    this.titleField.setPlaceholder(ready ? target.folder.slice(target.folder.lastIndexOf('/') + 1) : '')
    // Only below the top level: a top folder is a section already.
    const takesPosts = ready && target.folder.includes('/') && this.plugin.store.content.pages.some((p) => `${p.folder}/`.startsWith(`${target.folder}/`))
    this.hintEl.setText(takesPosts ? 'The posts in this folder will be listed on this page. Your theme may stop listing them on the page above it.' : '')
    this.errorEl.setText(ready ? '' : target.problem)
    this.createButton.disabled = this.busy || !ready
  }

  private async submit() {
    const target = this.target()
    if (this.busy || !('path' in target)) return
    const { folder, path } = target
    const { vault } = this.app
    this.busy = true
    this.changed()
    try {
      if (await vault.adapter.exists(path)) throw new Error(`${path} already exists.`)
      const fence = await usesToml(this.plugin) ? '+++' : '---'
      let text = setFrontMatterValue(`${fence}\n${fence}\n`, 'title', this.name || folder.slice(folder.lastIndexOf('/') + 1))
      if (this.description) text = setFrontMatterValue(text, 'description', this.description)
      await createParent(this.app, path)
      await vault.create(path, text)
      this.close()
      await openPage(this.app, path)
    } catch (e) {
      this.busy = false
      this.changed()
      this.errorEl.setText(`The collection was not created. ${messageOf(e)}`)
    }
  }
}
