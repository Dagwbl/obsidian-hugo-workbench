import { MarkdownView, Modal, Notice, Setting } from 'obsidian'
import { defaultMessage, isMedia, mentions, summarize, toPublishPage } from '../core/publish'
import type { PublishPage } from '../core/publish'
import type HugoWorkbenchPlugin from '../main'
import type { PageState } from '../types'
import { Git, NotPushedError } from '../publish/git'
import type { Change, PublishStep, RepoStatus } from '../publish/git'
import type { ContentProblem } from '../core/content'
import { editValue } from './actions'
import { FixContentModal, openAtLine, pageProblems, renderProblems } from './content'
import { messageOf } from './util'

const STEPS: Record<PublishStep, string> = { commit: 'Committing…', sync: 'Checking the remote for new commits…', push: 'Pushing…' }
const KINDS: Record<Change['kind'], string> = { new: 'New', changed: 'Changed', deleted: 'Deleted' }

interface Loaded { git: Git; status: RepoStatus; pages: PublishPage[]; media: Change[]; other: Change[]; problems: Map<string, ContentProblem[]> }

/** Shows everything that would go online, then commits and pushes what is ticked. */
export class PublishModal extends Modal {
  private loaded: Loaded | null = null
  /** Null until the first load decides what is ticked. */
  private chosen: Set<string> | null = null
  private message: string | null = null
  /** Set once Hugo has failed to build, so that a second press is a deliberate choice. */
  private ignoreBuild = false
  private closed = false
  private summaryEl: HTMLElement | null = null
  private messageInput: HTMLInputElement | null = null
  private button: HTMLButtonElement | null = null
  private errorEl: HTMLElement | null = null
  private warningEl: HTMLElement | null = null

  /** The page this was opened from, as a site path. */
  private only: string | undefined

  constructor(private readonly plugin: HugoWorkbenchPlugin, page?: string) {
    super(plugin.app)
    this.only = page === undefined ? undefined : plugin.store.toSite(page) ?? page
  }

  onOpen() {
    this.modalEl.addClass('hwb-publish')
    this.setTitle('Publish')
    if (this.plugin.publishing) this.say('Publishing is still under way. Try again in a moment.')
    else void this.load()
  }

  onClose() {
    this.closed = true
    this.contentEl.empty()
  }

  private say(text: string) {
    this.contentEl.empty()
    this.contentEl.createDiv({ cls: 'hwb-empty', text, attr: { role: 'status' } })
  }

  private async load() {
    this.say('Looking for changes…')
    try {
      const { vault, workspace } = this.app
      for (const leaf of workspace.getLeavesOfType('markdown')) if (leaf.view instanceof MarkdownView) await leaf.view.save()
      const { store } = this.plugin
      if (!store.paths) throw new Error(store.problem ?? 'Still looking for the site. Try again in a moment.')
      const git = await Git.open(store.paths.siteRoot)
      const status = await git.status()
      const pages: PublishPage[] = [], media: Change[] = [], other: Change[] = []
      const texts = new Map<string, string>()
      const problems = new Map<string, ContentProblem[]>()
      for (const change of status.changes) {
        // Git and this window use site paths; some of those files may not be in the vault.
        const inVault = store.toVault(change.path)
        if (inVault !== null && store.isContent(inVault)) {
          const text = change.kind === 'deleted' ? '' : await vault.adapter.read(inVault)
          texts.set(change.path, text)
          const page = store.build(inVault, text)
          if (change.kind !== 'deleted') problems.set(change.path, await pageProblems(this.plugin, page, text))
          pages.push({ ...toPublishPage(change.kind, page, store.site), path: change.path })
        } else (isMedia(change.path, store.siteContentDirs) ? media : other).push(change)
      }
      if (this.closed) return
      this.loaded = { git, status, pages, media, other, problems }
      this.chosen ??= this.firstChoice(texts)
      this.render()
    } catch (e) {
      if (!this.closed) this.say(messageOf(e))
    }
  }

  /** From a page: that page and the images it uses. Otherwise all but drafts and files that are not content. */
  private firstChoice(texts: Map<string, string>): Set<string> {
    const { pages, media } = this.loaded!
    if (this.only === undefined) return new Set([...pages.filter((p) => !p.draft), ...media].map((c) => c.path))
    const text = texts.get(this.only)
    if (text === undefined) return new Set()
    return new Set([this.only, ...media.filter((c) => c.kind !== 'deleted' && mentions(text, c.path)).map((c) => c.path)])
  }

  private render() {
    const { contentEl } = this
    const { status, pages, media, other } = this.loaded!
    contentEl.empty()
    if (!status.changes.length && !status.unpushed.length) {
      this.say(`Everything is already on ${status.upstream}.`)
      return
    }
    if (status.unpushed.length) {
      const n = status.unpushed.length
      const earlier = contentEl.createEl('details', { cls: 'hwb-publish-earlier' })
      earlier.createEl('summary', { text: n === 1 ? '1 earlier commit will be pushed too' : `${n} earlier commits will be pushed too` })
      const list = earlier.createEl('ul')
      for (const subject of status.unpushed) list.createEl('li', { text: subject })
    }
    if (this.only !== undefined && !status.changes.some((c) => c.path === this.only)) {
      contentEl.createEl('p', { cls: 'hwb-hint', text: 'This page has no changes to publish.' })
    }
    const list = contentEl.createDiv({ cls: 'hwb-publish-list' })
    this.group(list, 'Pages', pages.map((p) => ({ ...p, label: p.title })))
    this.group(list, 'Images and other content files', media)
    this.group(list, 'Everything else', other)

    new Setting(contentEl).setName('Commit message').addText((text) => {
      this.messageInput = text.inputEl
      text.inputEl.setAttribute('aria-label', 'Commit message')
      text.onChange((value) => {
        this.message = value.trim() ? value : null
        this.changed(false)
      })
    })
    this.warningEl = contentEl.createDiv({ cls: 'hwb-notice', attr: { role: 'status' } })
    this.errorEl = contentEl.createEl('pre', { cls: 'hwb-publish-error', attr: { role: 'alert', tabindex: '0' } })
    this.errorEl.hide()
    const footer = contentEl.createDiv({ cls: 'modal-button-container' })
    this.summaryEl = footer.createSpan({ cls: 'hwb-publish-summary', attr: { 'aria-live': 'polite' } })
    this.button = footer.createEl('button', { cls: 'mod-cta', attr: { type: 'button' } })
    this.button.addEventListener('click', () => void this.publish())
    footer.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close())
    this.changed()
  }

  private group(parent: HTMLElement, name: string, items: (Change & { label?: string; draft?: boolean; state?: PageState })[]) {
    if (!items.length) return
    const chosen = this.chosen!
    const section = parent.createEl('fieldset', { cls: 'hwb-publish-group' })
    const legend = section.createEl('legend').createEl('label')
    const all = legend.createEl('input', { type: 'checkbox' })
    legend.createSpan({ text: `${name} (${items.length})` })
    const boxes: HTMLInputElement[] = []
    const sync = () => {
      const ticked = items.filter((item) => chosen.has(item.path)).length
      all.checked = ticked === items.length
      all.indeterminate = ticked > 0 && ticked < items.length
    }
    all.addEventListener('change', () => {
      items.forEach((item, i) => {
        if (all.checked) chosen.add(item.path)
        else chosen.delete(item.path)
        boxes[i]!.checked = all.checked
      })
      sync()
      this.changed()
    })
    for (const { path, kind, label, draft, state } of items) {
      const row = section.createDiv({ cls: 'hwb-publish-row' })
      const main = row.createEl('label')
      const box = main.createEl('input', { type: 'checkbox' })
      box.checked = chosen.has(path)
      boxes.push(box)
      box.addEventListener('change', () => {
        if (box.checked) chosen.add(path)
        else chosen.delete(path)
        sync()
        this.changed()
      })
      const text = main.createDiv({ cls: 'hwb-publish-name' })
      text.createDiv({ text: label ?? path })
      if (label !== undefined) text.createDiv({ cls: 'hwb-post-path', text: path })
      if (draft) {
        row.createEl('button', { text: 'Mark as ready', attr: { type: 'button', 'aria-label': `Mark ${label} as ready: turns draft off` } })
          .addEventListener('click', () => void this.markReady(path))
        row.createSpan({ cls: 'hwb-badge', text: 'Draft' })
      }
      if (state === 'scheduled' || state === 'expired') row.createSpan({ cls: 'hwb-badge', text: state === 'scheduled' ? 'Scheduled' : 'Expired' })
      row.createSpan({ cls: `hwb-badge is-${kind}`, text: KINDS[kind] })
      this.problemList(section, path)
    }
    sync()
  }

  /** What readers would see broken in one page, folded in. */
  private problemList(parent: HTMLElement, path: string) {
    const problems = this.loaded!.problems.get(path) ?? []
    if (!problems.length) return
    const vaultPath = this.plugin.store.toVault(path) ?? path
    const details = parent.createEl('details', { cls: 'hwb-publish-problems' })
    details.createEl('summary', { text: problems.length === 1 ? '1 thing will look different on your site' : `${problems.length} things will look different on your site` })
    renderProblems(details, problems, (line) => {
      this.close()
      void openAtLine(this.app, vaultPath, line)
    })
    if (!problems.some((p) => p.fix ?? p.needsFolder)) return
    details.createEl('button', { text: 'Convert links and images…', attr: { type: 'button' } })
      .addEventListener('click', () => new FixContentModal(this.plugin, vaultPath, (now, touched) => this.converted(path, now, touched)).open())
  }

  /** Keeps a page ticked when it got a new name, along with what was changed for it. */
  private converted(before: string, page: string, touched: string[]) {
    if (this.closed) return
    const inSite = (path: string) => this.plugin.store.toSite(path) ?? path
    if (this.only === before) this.only = inSite(page)
    if (this.chosen?.has(before)) for (const path of touched) this.chosen.add(inSite(path))
    void this.load()
  }

  private async markReady(path: string) {
    if (!await editValue(this.app, this.plugin.store.toVault(path) ?? path, 'draft', false)) return
    this.chosen?.add(path)
    await this.load()
  }

  private tickedItems() {
    const { pages, media, other } = this.loaded!
    const ticked = <T extends { path: string }>(items: T[]) => items.filter((item) => this.chosen!.has(item.path))
    return { pages: ticked(pages), files: [...ticked(media), ...ticked(other)] }
  }

  private changed(resetMessage = true) {
    const { status } = this.loaded!
    const { pages, files } = this.tickedItems()
    const count = pages.length + files.length
    const fallback = count ? defaultMessage(pages, files.length) : ''
    if (this.messageInput) {
      this.messageInput.placeholder = fallback
      this.messageInput.disabled = !count
      if (resetMessage) this.messageInput.value = this.message ?? ''
    }
    this.summaryEl?.setText(summarize(pages, files.length) || (status.unpushed.length ? 'Only the earlier commits' : 'Nothing is ticked'))
    const affected = pages.map((p) => this.loaded!.problems.get(p.path) ?? []).filter((list) => list.length)
    const comments = affected.flat().filter((p) => p.level === 'error').length
    this.warningEl?.toggle(affected.length > 0)
    this.warningEl?.toggleClass('is-error', comments > 0)
    this.warningEl?.setText([
      comments ? `Readers will see ${comments === 1 ? '1 Obsidian comment' : `${comments} Obsidian comments`}.` : '',
      affected.length ? `${affected.length === 1 ? '1 ticked page' : `${affected.length} ticked pages`} will look different on your site. Open the lists above to see how.` : '',
    ].filter(Boolean).join(' '))
    if (this.button) {
      this.button.disabled = this.plugin.publishing || (!count && !status.unpushed.length)
      this.button.setText(this.ignoreBuild ? 'Publish anyway' : `Publish to ${status.upstream}`)
    }
  }

  private fail(text: string) {
    if (this.closed) {
      new Notice(text, 10000)
      return
    }
    this.errorEl?.setText(text)
    this.errorEl?.show()
  }

  private async publish() {
    const { plugin } = this
    const { git, status } = this.loaded!
    if (plugin.publishing) return
    const { pages, files } = this.tickedItems()
    const paths = [...pages, ...files].map((c) => c.path)
    const message = this.message?.trim() || defaultMessage(pages, files.length)
    const progress = (text: string) => this.button?.setText(text)
    plugin.publishing = true
    this.contentEl.toggleClass('is-busy', true)
    this.contentEl.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((el) => { el.disabled = true })
    this.errorEl?.hide()
    try {
      if (!this.ignoreBuild && plugin.store.cli) {
        progress('Building the site…')
        try { await plugin.store.cli.check() } catch (e) {
          this.ignoreBuild = true
          plugin.publishing = false
          if (!this.closed) this.render()
          this.fail(`Nothing was published, because Hugo could not build the site.\n\n${messageOf(e)}`)
          return
        }
        // Closing the window during the build is a change of mind.
        if (this.closed) return
      }
      await git.publish(paths, message, (step) => progress(STEPS[step]))
      if (this.closed) new Notice(`Pushed to ${status.upstream}.`)
      else this.renderDone(pages)
    } catch (e) {
      const committed = e instanceof NotPushedError
      const text = committed ? `Not online yet. Your changes are committed on this computer, but could not be pushed.\n\n${messageOf(e)}` : `Nothing was published.\n\n${messageOf(e)}`
      plugin.publishing = false
      if (!this.closed) await this.load()
      this.fail(text)
    } finally {
      plugin.publishing = false
      this.contentEl.toggleClass('is-busy', false)
    }
  }

  private renderDone(pages: PublishPage[]) {
    const { contentEl } = this
    const { status } = this.loaded!
    contentEl.empty()
    contentEl.createEl('p', { text: `Pushed to ${status.upstream}. ${status.buildsUrl ? 'Your site changes once GitHub has finished building it, if it builds from this branch.' : 'Your site changes once your host has built it.'}`, attr: { role: 'status' } })
    const links = pages.flatMap((p) => {
      const url = p.state !== 'live' || p.kind === 'deleted' ? null : this.plugin.store.get(this.plugin.store.toVault(p.path) ?? '')?.permalink
      return url ? [{ url, title: p.title }] : []
    })
    if (links.length) {
      const list = contentEl.createEl('ul', { cls: 'hwb-publish-links' })
      for (const { url, title } of links) list.createEl('li').createEl('a', { text: title, href: url })
    }
    if (pages.some((p) => p.state === 'scheduled' && p.kind !== 'deleted')) {
      contentEl.createEl('p', { cls: 'hwb-hint', text: 'Scheduled pages go online the first time your host builds the site after their date. A host that only builds when you publish needs another publish then.' })
    }
    const footer = contentEl.createDiv({ cls: 'modal-button-container' })
    const { buildsUrl } = status
    if (buildsUrl) footer.createEl('button', { text: 'See the build', attr: { type: 'button' } }).addEventListener('click', () => window.open(buildsUrl))
    const done = footer.createEl('button', { text: 'Done', cls: 'mod-cta', attr: { type: 'button' } })
    done.addEventListener('click', () => this.close())
    done.focus()
  }
}
