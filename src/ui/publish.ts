import { MarkdownView, Modal, Notice, Setting } from 'obsidian'
import { autoSelect, defaultMessage, isMedia, mentions, PUBLISH_SITES, publishUrl, summarize, toPublishPage } from '../core/publish'
import type { PublishPage, PublishUrls } from '../core/publish'
import type { HugoCli } from '../hugo/cli'
import type HugoWorkbenchPlugin from '../main'
import type { PageState } from '../types'
import { Git, NotPushedError, reviewKey } from '../publish/git'
import type { Change, PublishStep, RepoStatus, ReviewState } from '../publish/git'
import { editValue } from './actions'
import { FixContentModal, openAtLine } from './content'
import { renderReport } from './publication-report'
import type { Publication } from './publication-report'
import { checkSite } from './site-check'
import { messageOf } from './util'

const STEPS: Record<PublishStep, string> = { commit: 'Committing…', sync: 'Checking the remote for new commits…', push: 'Pushing…' }
const KINDS: Record<Change['kind'], string> = { new: 'New', changed: 'Changed', deleted: 'Deleted' }

function renderPublishLinks(parent: HTMLElement, urls: PublishUrls) {
  const links = (Object.keys(PUBLISH_SITES) as (keyof PublishUrls)[]).flatMap((site) => {
    const href = publishUrl(urls[site])
    return href ? [{ href, text: `Open ${PUBLISH_SITES[site].toLowerCase()}` }] : []
  })
  if (!links.length) return
  const list = parent.createEl('ul', { cls: 'hwb-publish-links' })
  for (const { href, text } of links) {
    list.createEl('li').createEl('a', { text, href, attr: { target: '_blank', rel: 'noopener noreferrer' } })
  }
}

interface Loaded {
  git: Git
  snapshot: ReviewState
  root: string
  status: RepoStatus
  pages: PublishPage[]
  media: Change[]
  other: Change[]
  cli: HugoCli
}

/** Shows everything that would go online, then commits and pushes what is ticked. */
export class PublishModal extends Modal {
  private loaded: Loaded | null = null
  /** Null until the first load decides what is ticked. */
  private chosen: Set<string> | null = null
  private message: string | null = null
  private checking?: AbortController
  private readonly lifetime = new AbortController()
  private closed = false
  private summaryEl: HTMLElement | null = null
  private messageInput: HTMLInputElement | null = null
  private button: HTMLButtonElement | null = null
  private errorEl: HTMLElement | null = null
  private reportEl!: HTMLElement
  private pending?: number
  private reviewed?: Publication
  private loading = 0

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
    this.cancelReview()
    this.lifetime.abort()
    this.contentEl.empty()
  }

  private say(text: string) {
    this.contentEl.empty()
    this.contentEl.createDiv({ cls: 'hwb-empty', text, attr: { role: 'status' } })
  }

  private cancelReview() {
    window.clearTimeout(this.pending)
    this.checking?.abort()
    this.checking = undefined
    this.reviewed = undefined
  }

  private async load() {
    const generation = ++this.loading
    this.cancelReview()
    this.setTitle('Publish')
    this.say('Looking for changes…')
    try {
      const { vault, workspace } = this.app
      for (const leaf of workspace.getLeavesOfType('markdown')) if (leaf.view instanceof MarkdownView) await leaf.view.save()
      const { store } = this.plugin
      if (!store.paths || !store.cli) throw new Error(store.problem ?? 'Still looking for the site. Try again in a moment.')
      const cli = store.cli
      const root = store.paths.siteRoot
      const git = await Git.open(root)
      const status = await git.status()
      const snapshot = await git.reviewState(status)
      const pages: PublishPage[] = [], media: Change[] = [], other: Change[] = []
      const texts = new Map<string, string>()
      // The index may still be waiting for a debounced refresh after a draft edit.
      if (status.changes.some((change) => change.kind !== 'deleted' && store.isContent(store.toVault(change.path) ?? ''))) {
        await store.refreshList()
      }
      if (cli !== store.cli || root !== store.paths?.siteRoot) throw new Error('The site changed. Reopen Publish.')
      for (const change of status.changes) {
        // Git and this window use site paths; some of those files may not be in the vault.
        const inVault = store.toVault(change.path)
        if (inVault !== null && store.isContent(inVault)) {
          const text = change.kind === 'deleted' ? '' : await vault.adapter.read(inVault)
          texts.set(change.path, text)
          const page = store.build(inVault, text)
          pages.push({ ...toPublishPage(change.kind, page, store.site, store.hasDraftStatus(inVault)), path: change.path })
        } else (isMedia(change.path, store.siteContentDirs) && !/\.(md|markdown)$/i.test(change.path) ? media : other).push(change)
      }
      if (this.closed || generation !== this.loading) return
      this.loaded = { git, snapshot, root, status, pages, media, other, cli }
      for (const page of pages) if (!autoSelect(page)) this.chosen?.delete(page.path)
      this.chosen ??= this.firstChoice(texts)
      this.render()
    } catch (e) {
      if (!this.closed && generation === this.loading) this.say(messageOf(e))
    }
  }

  private firstChoice(texts: Map<string, string>): Set<string> {
    const { pages, media } = this.loaded!
    const ready = pages.filter((page) => autoSelect(page) && (!this.only || page.path === this.only))
    // A draft's attachments can be private too.
    const includeAllMedia = !this.only && ready.length === pages.length
    const files = includeAllMedia ? media : media.filter((file) => file.kind !== 'deleted'
      && ready.some((page) => mentions(texts.get(page.path) ?? '', file.path)))
    return new Set([...ready, ...files].map((item) => item.path))
  }

  private render() {
    const { contentEl } = this
    const { status, pages, media, other } = this.loaded!
    contentEl.empty()
    if (!status.changes.length && !status.unpushed.length) {
      this.say(`Everything is already on ${status.upstream}.`)
      renderPublishLinks(contentEl, this.plugin.settings.publishUrls)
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
        if (this.reviewed) this.reviewed.message = this.message?.trim() || this.messageInput!.placeholder
      })
    })
    this.reportEl = contentEl.createDiv({ cls: 'hwb-inline-report' })
    this.errorEl = contentEl.createEl('pre', { cls: 'hwb-publish-error', attr: { role: 'alert', tabindex: '0' } })
    this.errorEl.hide()
    const footer = contentEl.createDiv({ cls: 'modal-button-container' })
    this.summaryEl = footer.createSpan({ cls: 'hwb-publish-summary', attr: { 'aria-live': 'polite' } })
    this.button = footer.createEl('button', { cls: 'mod-cta', attr: { type: 'button' } })
    this.button.addEventListener('click', () => {
      if (this.reviewed) void this.publish(this.reviewed, this.loaded!.cli)
    })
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
      if (draft && state !== 'unknown') {
        row.createEl('button', { text: 'Mark as ready', attr: { type: 'button', 'aria-label': `Mark ${label} as ready: turns draft off` } })
          .addEventListener('click', () => void this.markReady(path))
        row.createSpan({ cls: 'hwb-badge', text: 'Draft' })
      }
      if (state === 'scheduled' || state === 'expired') row.createSpan({ cls: 'hwb-badge', text: state === 'scheduled' ? 'Scheduled' : 'Expired' })
      row.createSpan({ cls: `hwb-badge is-${kind}`, text: KINDS[kind] })
      if (kind !== 'deleted' && state === 'unknown') row.createSpan({ cls: 'hwb-badge', text: 'Unknown status' })
    }
    sync()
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

  private changed() {
    this.cancelReview()
    const { status } = this.loaded!
    const { pages, files } = this.tickedItems()
    const count = pages.length + files.length
    const fallback = count ? defaultMessage(pages, files.length) : ''
    if (this.messageInput) {
      this.messageInput.placeholder = fallback
      this.messageInput.disabled = !count
      this.messageInput.value = this.message ?? ''
    }
    this.summaryEl?.setText(summarize(pages, files.length) || (status.unpushed.length ? 'Only the earlier commits' : 'Nothing is ticked'))
    this.reportEl.empty()
    this.errorEl?.hide()
    const empty = !count && !status.unpushed.length
    this.button!.disabled = true
    this.button!.toggleClass('mod-warning', false)
    this.button!.toggleClass('mod-cta', true)
    this.button!.setText(empty ? 'Publish' : 'Checking…')
    if (empty) return
    this.pending = window.setTimeout(() => void this.review(), 250)
  }

  private fail(text: string) {
    if (this.closed) {
      new Notice(text, 10000)
      return
    }
    if (!this.errorEl || !this.contentEl.contains(this.errorEl)) {
      this.errorEl = this.contentEl.createEl('pre', { cls: 'hwb-publish-error', attr: { role: 'alert', tabindex: '0' } })
    }
    this.errorEl.setText(text)
    this.errorEl.show()
  }

  /** Build and inspect without touching the Git index or contacting the remote. */
  private async review() {
    if (this.checking || this.plugin.publishing || this.closed) return
    const { git, snapshot, status, root, cli } = this.loaded!
    const { store } = this.plugin
    const { pages, files } = this.tickedItems()
    const paths = [...pages, ...files].map((c) => c.path)
    if (!paths.length && !status.unpushed.length) return
    const plan: Publication = {
      pages, files, paths, state: reviewKey(snapshot, paths),
      message: this.message?.trim() || defaultMessage(pages, files.length),
    }
    const selected = new Set(pages.filter((page) => page.kind !== 'deleted').map((page) => {
      return store.toVault(page.path) ?? page.path
    }))
    const checking = this.checking = new AbortController()
    const progress = this.reportEl.createDiv({ cls: 'hwb-hint', attr: { role: 'status' } })
    try {
      if (!store.ready) throw new Error('Wait for the site index to finish, then try again.')
      if (cli !== store.cli || store.paths?.siteRoot !== root) throw new Error('The site connection changed.')
      const report = await checkSite(this.plugin, checking.signal, (text) => progress.setText(text), selected)
      checking.signal.throwIfAborted()
      const current = await git.reviewState(await git.status())
      checking.signal.throwIfAborted()
      if (!report.built || cli !== store.cli || reviewKey(current, paths) !== plan.state) {
        throw new Error('Files or Git history changed. Refresh the selection.')
      }
      this.reportEl.empty()
      const failed = renderReport(this.reportEl, status, plan, report, selected, (item) => {
        if (!item.path) return
        this.close()
        void openAtLine(this.app, item.path, item.line ?? 1, item.column)
      }, (path) => {
        const original = store.toSite(path) ?? path
        new FixContentModal(this.plugin, path, (now, touched) => this.converted(original, now, touched)).open()
      })
      plan.message = this.message?.trim() || defaultMessage(pages, files.length)
      this.reviewed = plan
      this.button!.toggleClass('mod-warning', failed)
      this.button!.toggleClass('mod-cta', !failed)
      this.button!.setText(failed ? 'Publish anyway' : `Publish to ${status.upstream}`)
      this.button!.disabled = false
    } catch (e) {
      if (checking.signal.aborted || this.closed) return
      this.fail(messageOf(e))
      this.reportEl.empty()
      this.reportEl.createEl('button', { text: 'Refresh selection', attr: { type: 'button' } }).onclick = () => void this.load()
      this.button!.setText('Publish')
    } finally {
      if (this.checking === checking) this.checking = undefined
    }
  }

  private async publish(plan: Publication, cli: HugoCli) {
    const { plugin } = this
    const { git, status, root } = this.loaded!
    if (plugin.publishing || this.closed) return
    const { pages, paths, message, state } = plan
    const progress = (text: string) => this.button?.setText(text)
    plugin.publishing = true
    this.contentEl.toggleClass('is-busy', true)
    this.contentEl.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((el) => { el.disabled = true })
    this.errorEl?.hide()
    try {
      progress('Verifying changes…')
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) if (leaf.view instanceof MarkdownView) await leaf.view.save()
      if (this.closed) return
      if (plugin.store.cli !== cli || plugin.store.paths?.siteRoot !== root) throw new Error('The site connection changed. Review the files again.')
      await git.publish(paths, message, (step) => progress(STEPS[step]), { state, signal: this.lifetime.signal })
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
    this.setTitle('Publish')
    contentEl.empty()
    contentEl.createEl('p', { text: `Pushed to ${status.upstream}. ${status.buildsUrl ? 'Your site changes once GitHub has finished building it, if it builds from this branch.' : 'Your site changes once your host has built it.'}`, attr: { role: 'status' } })
    renderPublishLinks(contentEl, this.plugin.settings.publishUrls)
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
