import { Modal, Notice, Setting } from 'obsidian'
import type { App, ToggleComponent } from 'obsidian'
import { asText, getField, parseFrontMatter, setFrontMatterList } from '../core/frontmatter'
import { aliasesAfterMove, expectedUrl, moveProblem, planMove, renamed } from '../core/move'
import type { Rename } from '../core/move'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { createParent, saveOpenEditors } from './actions'
import { collectionTitles, contentFolders, folderProblem, FolderSuggest, matchFolder } from './new-post'
import { messageOf, readableUrl } from './util'

/** Moves a page, with its translations and its files, and keeps its old addresses working. */
export class MovePostModal extends Modal {
  private folder = ''
  private redirect: boolean
  private readonly versions: PageEntry[]
  private readonly clashing: string[]
  private busy = false
  private closed = false
  private listEl!: HTMLElement
  private redirectEl!: Setting
  private redirectToggle!: ToggleComponent
  private statusEl!: HTMLElement
  private errorEl!: HTMLElement
  private moveButton!: HTMLButtonElement

  constructor(private readonly plugin: HugoWorkbenchPlugin, private readonly page: PageEntry) {
    super(plugin.app)
    const { store } = plugin
    const { existing, conflicts } = store.statusOf(page)
    this.versions = Object.values(existing).flatMap((path) => store.get(path) ?? [])
    this.clashing = conflicts
    // Nobody can have a link to a draft.
    this.redirect = this.versions.some((p) => !p.draft)
  }

  onOpen() {
    const { contentEl, plugin } = this
    this.setTitle(`Move "${this.page.title}"`)
    contentEl.addClass('hwb-new-post')
    new Setting(contentEl).setName('Collection').setDesc(`Now in ${this.page.folder || 'the content folder itself'}.`).addText((text) => {
      const pick = (value: string) => {
        this.folder = value
        this.changed()
      }
      text.inputEl.setAttribute('aria-label', 'Collection')
      text.setPlaceholder('posts/note').onChange(pick)
      new FolderSuggest(this.app, text.inputEl, contentFolders(plugin), collectionTitles(plugin), pick)
    })
    this.listEl = contentEl.createDiv({ cls: 'hwb-move-list', attr: { 'aria-live': 'polite' } })
    this.redirectEl = new Setting(contentEl).setName('Redirect the old address').addToggle((toggle) => {
      this.redirectToggle = toggle.setValue(this.redirect).onChange((value) => { this.redirect = value })
      toggle.toggleEl.setAttribute('aria-label', 'Redirect the old address')
    })
    this.redirectEl.setDesc(this.redirect ? 'Links to the old address keep working.' : 'Not needed for a draft: it has never been on your site.')
    this.statusEl = contentEl.createDiv({ cls: 'hwb-hint', attr: { role: 'status' } })
    this.errorEl = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
    this.moveButton = buttons.createEl('button', { text: 'Move', cls: 'mod-cta', attr: { type: 'button' } })
    this.moveButton.addEventListener('click', () => void this.submit())
    buttons.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close())
    this.changed()
  }

  onClose() {
    this.closed = true
    this.contentEl.empty()
  }

  private target(): { folder: string; renames: Rename[] } | { problem: string } {
    const { store } = this.plugin
    if (!store.cli) return { problem: 'Moving needs Hugo, to find the old and new addresses.' }
    if (store.problem) return { problem: store.problem }
    if (this.clashing.length) return { problem: `${this.clashing.join(' and ')} claim the same language. Rename one of them first.` }
    const broken = this.versions.find((p) => p.error)
    if (broken) return { problem: `The front matter of ${broken.path} has a mistake. Correct it first.` }
    if (!this.folder.trim()) return { problem: '' }
    const folder = matchFolder(this.plugin, this.folder)
    const issue = folderProblem(folder)
    if (issue) return { problem: issue }
    const renames = planMove(this.versions, folder, store.site)
    if (!renames.length) return { problem: 'It is already there.' }
    const problem = moveProblem(this.versions, folder, store.content.pages)
    if (problem) return { problem }
    const taken = renames.find(({ to }) => this.app.vault.getAbstractFileByPath(to))
    return taken ? { problem: `${taken.to} already exists.` } : { folder, renames }
  }

  private changed() {
    const target = this.target()
    const ready = 'folder' in target
    this.listEl.empty()
    if (ready) {
      for (const page of this.versions) {
        const next = page.permalink && expectedUrl(page.permalink, page.folder, target.folder)
        const row = this.listEl.createDiv({ cls: 'hwb-move-row' })
        row.createDiv({ cls: 'hwb-move-old', text: page.permalink ? readableUrl(page.permalink) : page.path })
        row.createDiv({ text: next ? `→ ${readableUrl(next)}` : page.permalink ? 'The address should stay the same.' : `→ ${renamed(page.path, target.renames)}` })
      }
      this.listEl.createDiv({ cls: 'hwb-hint', text: 'Expected addresses. Hugo has the last word after the move. Links to this note in your other notes are updated.' })
    }
    this.errorEl.setText(ready ? '' : target.problem)
    this.moveButton.disabled = this.busy || !ready
    this.redirectToggle.setDisabled(this.busy)
  }

  private async submit() {
    const target = this.target()
    if (this.busy || !('folder' in target)) return
    const { store } = this.plugin
    this.busy = true
    this.changed()
    const step = (text: string) => { if (!this.closed) this.statusEl.setText(text) }
    try {
      step('Checking the site as it is now…')
      for (const { path } of this.versions) {
        const file = this.app.vault.getFileByPath(path)
        if (file) await saveOpenEditors(this.app, file)
      }
      const [builds] = await Promise.all([this.buildError().then((e) => e === null), store.refreshList()])
      if (store.problem) throw new Error(store.problem)
      const old = this.versions.map(({ path }) => ({ path, url: store.get(path)?.permalink ?? null }))
      step('Moving…')
      await renameAll(this.app, target.renames)
      const moved = old.map(({ path, url }) => ({ path: renamed(path, target.renames), url }))
      step('Checking the new addresses…')
      const problems = await this.keepAddresses(moved)
      this.close()
      new Notice(problems.length ? `Moved, but check this:\n${problems.join('\n')}` : `Moved to ${target.folder}.`, problems.length ? 0 : undefined)
      // Other pages may name the old file in a ref shortcode, which stops the whole site from building.
      const error = builds ? await this.buildError() : null
      if (error) new Notice(`Since the move, Hugo cannot build the site:\n${error}`, 0)
    } catch (e) {
      const message = `The post was not moved. ${messageOf(e)}`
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

  /** Writes redirects from what Hugo reports. Returns what went wrong: the files have moved by now. */
  private async keepAddresses(moved: { path: string; url: string | null }[]): Promise<string[]> {
    const { store } = this.plugin
    const problems: string[] = []
    try {
      for (let i = 0; moved.some(({ path }) => !store.get(path)); i++) {
        if (i === 100) throw new Error('Obsidian has not picked up the moved files.')
        await sleep(100)
      }
      await store.refreshList()
      if (store.problem) throw new Error(store.problem)
    } catch (e) {
      return [`No redirect was added. ${messageOf(e)}`]
    }
    for (const { path, url } of moved) {
      try {
        const now = store.get(path)?.permalink
        const file = this.app.vault.getFileByPath(path)
        if (!url || !now || !file) {
          if (this.redirect) problems.push(`${path} has no redirect, because Hugo gave it no address.`)
          continue
        }
        const edit = (text: string) => {
          const field = getField(parseFrontMatter(text).data, 'aliases')
          const before = (Array.isArray(field) ? field : [field]).map(asText).filter(Boolean)
          const after = aliasesAfterMove(before, url, now, this.redirect, store.site)
          return JSON.stringify(before) === JSON.stringify(after) ? text : setFrontMatterList(text, 'aliases', after)
        }
        await this.app.vault.process(file, edit)
      } catch (e) {
        problems.push(`${path} has no redirect from ${readableUrl(url ?? '')}. ${messageOf(e)}`)
      }
    }
    return problems
  }

  private async buildError(): Promise<string | null> {
    try {
      await this.plugin.store.cli?.check()
      return null
    } catch (e) {
      return messageOf(e)
    }
  }
}

/** All or nothing: one version left behind would no longer be a translation of the others. */
async function renameAll(app: App, renames: Rename[]) {
  const done: Rename[] = []
  const rename = async ({ from, to }: Rename) => {
    const file = app.vault.getAbstractFileByPath(from)
    if (!file) throw new Error(`${from} no longer exists.`)
    if (await app.vault.adapter.exists(to)) throw new Error(`${to} already exists.`)
    await createParent(app, to)
    // Also updates links between notes, as moving a file in Obsidian does.
    await app.fileManager.renameFile(file, to)
  }
  try {
    for (const item of renames) {
      await rename(item)
      done.push(item)
    }
  } catch (e) {
    for (const { from, to } of done.reverse()) await rename({ from: to, to: from })
    throw e
  }
}
