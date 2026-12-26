import { Modal, Notice, Setting } from 'obsidian'
import type { TextComponent, ToggleComponent } from 'obsidian'
import { expectedUrl, moveProblem, renamed } from '../core/move'
import type { Rename } from '../core/move'
import { inFolder } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { relocate, report } from './move'
import { collectionTitles, contentFolders, folderProblem, FolderSuggest, matchFolder } from './new-post'
import { cleanDir, messageOf, readableUrl } from './util'

/** How many addresses are shown as an example. */
const EXAMPLES = 3

const parentOf = (folder: string) => folder.slice(0, Math.max(0, folder.lastIndexOf('/')))
const nameOf = (folder: string) => folder.slice(folder.lastIndexOf('/') + 1)
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** Renames or moves the folder of a collection with everything in it, and keeps the old addresses working. */
export class MoveCollectionModal extends Modal {
  private parent: string
  private name: string
  private redirect: boolean
  /** Every page whose address may change. */
  private readonly pages: PageEntry[]
  private busy = false
  private closed = false
  private listEl!: HTMLElement
  private hintEl!: HTMLElement
  private redirectToggle!: ToggleComponent
  private statusEl!: HTMLElement
  private errorEl!: HTMLElement
  private moveButton!: HTMLButtonElement

  constructor(private readonly plugin: HugoWorkbenchPlugin, private readonly folder: string, private readonly into: string | null = null) {
    super(plugin.app)
    const { pages, collections } = plugin.store.content
    this.pages = [...pages, ...collections].filter((p) => inFolder(p, folder))
    this.parent = into ?? parentOf(folder)
    this.name = nameOf(folder)
    // Nobody can have a link to a draft.
    this.redirect = this.pages.some((p) => !p.draft)
  }

  onOpen() {
    const { contentEl, plugin } = this
    this.setTitle(`Rename or move ${this.folder}`)
    contentEl.addClass('hwb-new-post')
    let nameField: TextComponent | null = null
    new Setting(contentEl).setName('Folder name').setDesc('Part of the address. The title is in the page of the collection.').addText((text) => {
      nameField = text.setValue(this.name).onChange((value) => {
        this.name = value
        this.changed()
      })
      text.inputEl.setAttribute('aria-label', 'Folder name')
    })
    new Setting(contentEl).setName('Inside').setDesc('Empty is the top of the site.').addText((text) => {
      const pick = (value: string) => {
        this.parent = value
        this.changed()
      }
      text.inputEl.setAttribute('aria-label', 'Inside')
      text.setValue(this.parent).onChange(pick)
      new FolderSuggest(this.app, text.inputEl, contentFolders(plugin).filter((folder) => !inFolder({ folder }, this.folder)), collectionTitles(plugin), pick)
    })
    this.listEl = contentEl.createDiv({ cls: 'hwb-move-list', attr: { 'aria-live': 'polite' } })
    new Setting(contentEl).setName('Redirect the old addresses')
      .setDesc(this.redirect ? 'Links to the old addresses keep working. Drafts get no redirect.' : 'Not needed: nothing in it has been on your site.')
      .addToggle((toggle) => {
        this.redirectToggle = toggle.setValue(this.redirect).onChange((value) => { this.redirect = value })
        toggle.toggleEl.setAttribute('aria-label', 'Redirect the old addresses')
      })
    this.hintEl = contentEl.createDiv({ cls: 'hwb-hint' })
    this.statusEl = contentEl.createDiv({ cls: 'hwb-hint', attr: { role: 'status' } })
    this.errorEl = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
    this.moveButton = buttons.createEl('button', { text: 'Move', cls: 'mod-cta', attr: { type: 'button' } })
    this.moveButton.addEventListener('click', () => void this.submit())
    buttons.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close())
    this.changed()
    window.setTimeout(() => {
      if (this.into === null) nameField?.inputEl.select()
      else this.moveButton.focus()
    }, 0)
  }

  onClose() {
    this.closed = true
    this.contentEl.empty()
  }

  private target(): { folder: string; renames: Rename[] } | { problem: string } {
    const { app: { vault }, plugin: { store } } = this
    if (!store.cli) return { problem: 'Moving needs Hugo, to find the old and new addresses.' }
    if (store.problem) return { problem: store.problem }
    const broken = this.pages.find((p) => p.error)
    if (broken) return { problem: `The front matter of ${broken.path} has a mistake. Correct it first.` }
    const name = this.name.trim()
    if (!name) return { problem: '' }
    if (/[\\/]/.test(name)) return { problem: 'A folder name cannot contain / or \\. Use "Inside" to move it.' }
    const folder = [matchFolder(this.plugin, this.parent), name].filter(Boolean).join('/')
    if (folder === this.folder) return { problem: '' }
    const issue = folderProblem(folder)
    if (issue) return { problem: issue }
    if (inFolder({ folder }, this.folder)) return { problem: 'A collection cannot go inside itself.' }
    const problem = moveProblem([], folder, store.content.pages)
    if (problem) return { problem }
    const twin = store.content.pages.find((p) => p.translationKey === folder)
    if (twin) return { problem: `${twin.path} already uses this address.` }

    // Languages may each have a content folder of their own.
    const dirs = new Set([store.site.contentDir, ...store.site.languages.map((l) => l.contentDir)].map(cleanDir))
    const at = (dir: string, inside: string) => [dir, inside].filter(Boolean).join('/')
    const taken = [...dirs].map((dir) => at(dir, folder)).find((path) => vault.getAbstractFileByPath(path))
    if (taken) return { problem: `${taken} already exists.` }
    const renames = [...dirs].filter((dir) => vault.getFolderByPath(at(dir, this.folder))).map((dir) => ({ from: at(dir, this.folder), to: at(dir, folder) }))
    return renames.length ? { folder, renames } : { problem: `${this.folder} no longer exists.` }
  }

  private changed() {
    const target = this.target()
    const ready = 'folder' in target
    this.listEl.empty()
    this.hintEl.setText(ready ? this.hint(target.folder) : '')
    if (ready) this.renderExamples(target.folder)
    this.errorEl.setText(ready ? '' : target.problem)
    this.moveButton.setText(ready && parentOf(target.folder) === parentOf(this.folder) ? 'Rename' : 'Move')
    this.moveButton.disabled = this.busy || !ready
    this.redirectToggle.setDisabled(this.busy)
  }

  private renderExamples(folder: string) {
    const posts = this.pages.filter((p) => p.kind === 'page')
    const inner = this.pages.length - posts.length
    this.listEl.createDiv({ text: `${count(posts.length, 'post', 'posts')} and ${count(inner, 'collection page', 'collection pages')} move, with their files.` })
    const listed = posts.filter((p) => p.permalink)
    for (const { permalink, folder: from } of listed.slice(0, EXAMPLES)) {
      const next = expectedUrl(permalink!, from, renamed(from, [{ from: this.folder, to: folder }]))
      const row = this.listEl.createDiv({ cls: 'hwb-move-row' })
      row.createDiv({ cls: 'hwb-move-old', text: readableUrl(permalink!) })
      row.createDiv({ text: next ? `→ ${readableUrl(next)}` : 'The address should stay the same.' })
    }
    if (listed.length) this.listEl.createDiv({ cls: 'hwb-hint', text: `Expected addresses${listed.length > EXAMPLES ? `, and ${(listed.length - EXAMPLES).toLocaleString()} more like these` : ''}. Hugo has the last word after the move. Links in your other notes are updated.` })
  }

  /** What moving cannot take care of. */
  private hint(folder: string): string {
    const { site, content } = this.plugin.store
    const [top = '', newTop = ''] = [this.folder, folder].map((f) => f.split('/')[0])
    if (top === newTop) return ''
    const lines = []
    if (this.folder === top) {
      if (site.mainSections?.includes(top)) lines.push(`Your Hugo settings name ${top} in mainSections. Change it there too, or these posts leave your main sections.`)
      lines.push(`Menus, permalinks, layouts and archetypes made for ${top} do not follow.`)
      if (!content.collections.some((p) => p.folder === top)) lines.push(`${top} has no page of its own, so its own address gets no redirect.`)
    } else lines.push(`These posts leave ${top}. Your theme may show them differently.`)
    return lines.join(' ')
  }

  private async submit() {
    const target = this.target()
    if (this.busy || !('folder' in target)) return
    this.busy = true
    this.changed()
    const { folder, renames } = target
    const step = (text: string) => { if (!this.closed) this.statusEl.setText(text) }
    const { redirect } = this
    try {
      const problems = await relocate(this.plugin, this.pages, renames, (page) => redirect && !page.draft, step, () => this.follow(folder, renames))
      this.close()
      report(`${this.folder} is now ${folder}.`, `${this.folder} is now ${folder}, but check this:`, problems)
    } catch (e) {
      const message = `The collection was not moved. ${messageOf(e)}`
      this.busy = false
      if (this.closed) {
        new Notice(message, 0)
        return
      }
      step('')
      this.changed()
      this.errorEl.setText(message)
    }
  }

  /** Settings of this plugin that name the folder. */
  private follow(folder: string, renames: Rename[]) {
    const { settings } = this.plugin
    const next = (value: string) => renamed(value, [{ from: this.folder, to: folder }])
    settings.filter.folder = next(settings.filter.folder)
    settings.openCollections = settings.openCollections?.map(next) ?? null
    settings.translatedFolders = settings.translatedFolders.map(next)
    settings.excludedFolders = settings.excludedFolders.map((path) => renamed(path, renames))
    for (const type of settings.postTypes) type.path = next(type.path)
    void this.plugin.saveSettings()
  }
}
