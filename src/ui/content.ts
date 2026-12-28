import { getLinkpath, MarkdownView, Modal, Notice } from 'obsidian'
import type { App, TFile } from 'obsidian'
import { applyFixes, checkContent } from '../core/content'
import type { ContentCheck, ContentProblem } from '../core/content'
import { parseFrontMatter } from '../core/frontmatter'
import { renamed } from '../core/move'
import { editorColumn } from '../hugo/diagnostics'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { PageEntry } from '../types'
import { openPage, saveOpenEditors } from './actions'
import { giveFolder } from './move'
import { iconButton, messageOf } from './util'

export const CHECK_NAMES: Record<ContentCheck, string> = {
  comments: 'Obsidian comments', wikilinks: 'Wikilinks and embeds', links: 'Broken links and images', highlights: 'Highlights', callouts: 'Callouts',
}

async function sameFile(app: App, a: TFile, b: TFile): Promise<boolean> {
  if (a.stat.size !== b.stat.size) return false
  const [x, y] = (await Promise.all([a, b].map((file) => app.vault.readBinary(file)))).map((data) => new Uint8Array(data)) as [Uint8Array, Uint8Array]
  return x.every((byte, i) => byte === y[i])
}

/** Checks the text of a page for what Hugo would show differently from Obsidian. */
export function pageProblems(plugin: HugoWorkbenchPlugin, page: PageEntry, text: string, fm = parseFrontMatter(text)): Promise<ContentProblem[]> {
  const { app, store } = plugin
  const { vault } = app
  const { bodyStart, error } = fm
  // Without an end to the front matter there is no telling where the text starts.
  if (error) return Promise.resolve([])
  const copies = new Map<string, string>()
  return checkContent(text, bodyStart, {
    page, site: store.site, now: Date.now(), ignored: plugin.settings.ignoredChecks,
    pageAt: (path) => store.get(path),
    pageAtUrl: (url) => store.pageAtUrl(url),
    anchors: (path) => store.anchors(path),
    exists: (path) => vault.getFileByPath(path) !== null,
    resolve: (link) => app.metadataCache.getFirstLinkpathDest(getLinkpath(link), page.path)?.path ?? null,
    staticAddress: (path) => {
      const inSite = store.toSite(path)
      return inSite?.startsWith('static/') ? inSite.slice('static/'.length) : null
    },
    isPublished: (address, tree) => store.isPublished(address, tree),
    place: async (path, folder) => {
      const file = vault.getFileByPath(path)!
      const dot = file.name.lastIndexOf('.')
      for (let n = 1; ; n++) {
        const to = `${folder}/${n === 1 ? file.name : `${file.name.slice(0, dot)}-${n}${file.name.slice(dot)}`}`
        const planned = copies.get(to)
        if (planned === path) return { path: to, copy: true }
        const there = vault.getFileByPath(to)
        if (there && await sameFile(app, file, there)) return { path: to, copy: false }
        if (planned || there || await vault.adapter.exists(to)) continue
        copies.set(to, path)
        return { path: to, copy: true }
      }
    },
  })
}

/** Opens the page with the cursor on a line, counted from 1. */
export async function openAtLine(app: App, path: string, line: number, column = 1) {
  await openPage(app, path)
  const view = app.workspace.getLeavesOfType('markdown').map((leaf) => leaf.view)
    .find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === path)
  if (!view) return
  const row = Math.max(0, Math.min(line - 1, view.editor.lastLine()))
  const at = { line: row, ch: editorColumn(view.editor.getLine(row), column) }
  view.editor.setCursor(at)
  view.editor.scrollIntoView({ from: at, to: at }, true)
  view.editor.focus()
}

/** Shows what would change in one post, and changes it on request. */
export class FixContentModal extends Modal {
  private closed = false
  /** Vault paths that were changed, old names included. */
  private readonly touched = new Set<string>()

  constructor(private readonly plugin: HugoWorkbenchPlugin, private path: string, private readonly onDone: (path: string, touched: string[]) => void = () => {}) { super(plugin.app) }

  onOpen() {
    this.modalEl.addClass('hwb-fix')
    this.setTitle('Convert links and images for Hugo')
    void this.load()
  }

  onClose() {
    this.closed = true
    this.contentEl.empty()
    this.onDone(this.path, [...this.touched])
  }

  private async read() {
    const file = this.app.vault.getFileByPath(this.path)
    if (!file) throw new Error(`${this.path} no longer exists.`)
    await saveOpenEditors(this.app, file)
    const text = await this.app.vault.read(file)
    const page = this.plugin.store.build(this.path, text)
    return { file, text, page, problems: await pageProblems(this.plugin, page, text) }
  }

  private async load() {
    const { contentEl } = this
    try {
      const { text, page, problems } = await this.read()
      if (this.closed) return
      contentEl.empty()
      const fixes = problems.flatMap(({ line, fix }) => (fix ? [{ line, fix }] : []))
      const rest = problems.filter((p) => !p.fix)
      const waiting = rest.filter((p) => p.needsFolder).length

      if (!problems.length) contentEl.createEl('p', { text: 'Nothing to convert. Hugo can show this post as it is.' })
      if (fixes.length) {
        const list = contentEl.createDiv({ cls: 'hwb-fix-list' })
        for (const { line, fix } of fixes) {
          const row = list.createDiv({ cls: 'hwb-move-row' })
          row.createDiv({ cls: 'hwb-move-old', text: `Line ${line}: ${text.slice(fix.start, fix.end)}` })
          row.createDiv({ text: `→ ${fix.text}` })
          if (fix.copy) row.createDiv({ cls: 'hwb-hint', text: `Copies ${fix.copy.from} to ${fix.copy.to}` })
        }
      }
      if (waiting) {
        const folder = contentEl.createDiv({ cls: 'hwb-notice' })
        folder.createSpan({ cls: 'hwb-notice-text', text: `${waiting === 1 ? '1 file has' : `${waiting} files have`} to go in a folder of this post. Its address stays the same.` })
        if (ON_COMPUTER) {
          const button = folder.createEl('button', { text: 'Give it a folder', attr: { type: 'button' } })
          button.addEventListener('click', () => {
            button.disabled = true
            void this.makeFolder(page)
          })
        } else folder.createSpan({ text: 'You can do that on your computer.' })
      }
      if (rest.length) {
        contentEl.createEl('p', { cls: 'hwb-hint', text: 'To correct by hand:' })
        renderProblems(contentEl, rest, (line) => {
          this.close()
          void openAtLine(this.app, this.path, line)
        })
      }
      const error = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
      const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
      if (fixes.length) {
        const convert = buttons.createEl('button', { text: `Convert ${fixes.length === 1 ? '1 place' : `${fixes.length} places`}`, cls: 'mod-cta', attr: { type: 'button' } })
        convert.addEventListener('click', () => {
          convert.disabled = true
          this.convert(text).then(() => this.close(), (e: unknown) => {
            convert.disabled = false
            error.setText(messageOf(e))
          })
        })
      }
      buttons.createEl('button', { text: fixes.length ? 'Cancel' : 'Close', attr: { type: 'button' } }).addEventListener('click', () => this.close())
    } catch (e) {
      if (!this.closed) contentEl.setText(messageOf(e))
    }
  }

  private async makeFolder(page: PageEntry) {
    const renames = await giveFolder(this.plugin, this.plugin.store.get(page.path) ?? page)
    for (const { from, to } of renames) this.touched.add(from).add(to)
    this.path = renamed(this.path, renames)
    if (!this.closed) await this.load()
  }

  private async convert(shown: string) {
    const { file, text, problems } = await this.read()
    if (text !== shown) throw new Error('The post has changed in the meantime. Close this window and open it again.')
    const fixes = problems.flatMap((p) => p.fix ?? [])
    const { vault } = this.app
    const copies = new Map(fixes.flatMap(({ copy }) => (copy ? [[copy.to, copy.from] as const] : [])))
    for (const [to, from] of copies) {
      const source = vault.getFileByPath(from)
      if (!source) throw new Error(`${from} no longer exists.`)
      await vault.createBinary(to, await vault.readBinary(source))
      this.touched.add(to)
    }
    await vault.process(file, (now) => {
      if (now !== text) throw new Error('The post has changed in the meantime. Close this window and open it again.')
      return applyFixes(now, fixes)
    })
    new Notice(fixes.length === 1 ? 'Converted 1 place.' : `Converted ${fixes.length} places.`)
  }
}

/** Stops looking for something in every post. Its warning is the place where people know that they do not want it. */
export function skipCheck(plugin: HugoWorkbenchPlugin, check: ContentCheck) {
  plugin.settings.ignoredChecks = [...new Set([...plugin.settings.ignoredChecks, check])]
  void plugin.saveSettings()
  plugin.store.emit()
  new Notice(`${CHECK_NAMES[check]} are no longer pointed out. You can undo this in the settings of Hugo Workbench.`)
}

/** One line per problem. Each opens the note at its place. */
export function renderProblems(parent: HTMLElement, problems: ContentProblem[], open: (line: number) => void, skip?: (check: ContentCheck) => void) {
  const list = parent.createEl('ul', { cls: 'hwb-problems' })
  for (const { check, level, line, snippet, message } of problems) {
    const item = list.createEl('li', { cls: `is-${level}` })
    item.createEl('button', { cls: 'hwb-text-button', text: `Line ${line}`, attr: { type: 'button', 'data-focus-key': `line|${line}|${snippet}` } })
      .addEventListener('click', () => open(line))
    item.createEl('code', { text: snippet })
    if (skip) iconButton(item, 'bell-off', `Stop pointing out: ${CHECK_NAMES[check].toLowerCase()}`, () => skip(check)).addClass('hwb-skip')
    item.createDiv({ text: message })
  }
}
