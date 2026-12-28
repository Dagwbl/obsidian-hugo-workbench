import { Modal, Notice, Setting } from 'obsidian'
import type { App, ToggleComponent } from 'obsidian'
import { asText, getField, parseFrontMatter, setFrontMatterList } from '../core/frontmatter'
import { aliasesAfterMove, bundleProblem, expectedUrl, moveProblem, planBundle, planMove, renamed } from '../core/move'
import type { Rename } from '../core/move'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { createParent, saveOpenEditors } from './actions'
import { collectionTitles, contentFolders, folderProblem, FolderSuggest, matchFolder } from './new-post'
import { messageOf, readableUrl } from './util'

/** How many problems a message lists. */
const SHOWN = 8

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
    if (this.clashing.length) return { problem: `${this.clashing.join(' and ')} claim the same language. Check their translation keys and language settings first.` }
    const broken = this.versions.find((p) => p.error)
    if (broken) return { problem: `The front matter of ${broken.path} has a mistake. Correct it first.` }
    if (!this.folder.trim()) return { problem: '' }
    const folder = matchFolder(this.plugin, this.folder)
    const issue = folderProblem(folder)
    if (issue) return { problem: issue }
    const renames = planMove(this.versions, folder, store.site)
    if (!renames.length) return { problem: 'It is already there.' }
    if (new Set(renames.map((r) => r.to)).size !== renames.length) return { problem: 'Two translations would move to the same path.' }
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
    this.busy = true
    this.changed()
    const step = (text: string) => { if (!this.closed) this.statusEl.setText(text) }
    try {
      const problems = await relocate(this.plugin, this.versions, target.renames, this.redirect, step)
      this.close()
      report(`Moved to ${target.folder || 'the top of the site'}.`, 'Moved, but check this:', problems)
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
}

export function report(done: string, check: string, problems: string[]) {
  new Notice(problems.length ? `${check}\n${[...problems.slice(0, SHOWN), ...(problems.length > SHOWN ? [`And ${problems.length - SHOWN} more.`] : [])].join('\n')}` : done, problems.length ? 0 : undefined)
}

/** Gives a page a folder of its own, for its images and other files. Returns what was renamed: nothing if it failed. */
export async function giveFolder(plugin: HugoWorkbenchPlugin, page: PageEntry): Promise<Rename[]> {
  const { store } = plugin
  try {
    if (!store.cli || store.problem) throw new Error(store.problem ?? 'Still looking for Hugo. Try again in a moment.')
    const { existing, conflicts } = store.statusOf(page)
    if (conflicts.length) throw new Error(`${conflicts.join(' and ')} claim the same language. Check their translation keys and language settings first.`)
    const versions = Object.values(existing).flatMap((path) => store.get(path) ?? [])
    const problem = bundleProblem(versions, store.all)
    if (problem) throw new Error(problem)
    const renames = planBundle(versions)
    const problems = await relocate(plugin, versions, renames, versions.some((p) => !p.draft))
    report('The post has its own folder now. Files you put in it belong to the post.', 'The post has its own folder now, but check this:', problems)
    return renames
  } catch (e) {
    new Notice(`Nothing was changed. ${messageOf(e)}`)
    return []
  }
}

/**
 * Renames files or folders and keeps the old addresses of `versions` working. Rejects if nothing moved; returns what went
 * wrong afterwards. `moved` is called in between.
 */
export async function relocate(
  plugin: HugoWorkbenchPlugin, versions: PageEntry[], renames: Rename[], redirect: boolean | ((page: PageEntry) => boolean),
  step: (text: string) => void = () => {}, moved: () => void = () => {},
): Promise<string[]> {
  const { app, store } = plugin
  const buildError = () => store.cli?.check().then(() => null, messageOf) ?? null
  step('Checking the site as it is now…')
  for (const { path } of versions) {
    const file = app.vault.getFileByPath(path)
    if (file) await saveOpenEditors(app, file)
  }
  const [errorBefore] = await Promise.all([buildError(), store.refreshList()])
  if (store.problem) throw new Error(store.problem)
  const old = versions.map((page) => ({ path: page.path, url: store.get(page.path)?.permalink ?? null, redirect: typeof redirect === 'boolean' ? redirect : redirect(page) }))
  step('Moving…')
  await renameAll(app, renames)
  moved()
  step('Checking the new addresses…')
  const problems = await keepAddresses(plugin, old.map((page) => ({ ...page, path: renamed(page.path, renames) })))
  // Other pages may name the old file in a ref shortcode, which stops the whole site from building.
  const error = errorBefore === null ? await buildError() : null
  return error ? [...problems, `Hugo can no longer build the site:\n${error}`] : problems
}

/** Writes redirects from what Hugo reports. Returns what went wrong: the files have moved by now. */
async function keepAddresses({ app, store }: HugoWorkbenchPlugin, moved: { path: string; url: string | null; redirect: boolean }[]): Promise<string[]> {
  const problems: string[] = []
  try {
    for (let i = 0; moved.some(({ path }) => !store.get(path)); i++) {
      if (i === 100) {
        if (moved.every(({ path }) => !store.get(path))) throw new Error('Obsidian has not picked up the moved files.')
        // Something else renamed one of them. The others still need their redirects.
        break
      }
      await sleep(100)
    }
    await store.refreshList()
    if (store.problem) throw new Error(store.problem)
  } catch (e) {
    return [`No redirect was added. ${messageOf(e)}`]
  }
  for (const { path, url, redirect } of moved) {
    try {
      const now = store.get(path)?.permalink
      const file = app.vault.getFileByPath(path)
      if (!url || !now || !file) {
        if (redirect) problems.push(`${path} has no redirect, because Hugo gave it no address.`)
        continue
      }
      await app.vault.process(file, (text) => {
        const field = getField(parseFrontMatter(text).data, 'aliases')
        const before = (Array.isArray(field) ? field : [field]).map(asText).filter(Boolean)
        const after = aliasesAfterMove(before, url, now, redirect, store.site)
        return JSON.stringify(before) === JSON.stringify(after) ? text : setFrontMatterList(text, 'aliases', after)
      })
    } catch (e) {
      problems.push(`${path} has no redirect from ${readableUrl(url ?? '')}. ${messageOf(e)}`)
    }
  }
  return problems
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
