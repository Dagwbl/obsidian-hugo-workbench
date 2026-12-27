import { Component, debounce, Notice, setIcon, ToggleComponent } from 'obsidian'
import type { App } from 'obsidian'
import { checkPage, slugify } from '../core/checks'
import { collectionPage } from '../core/collections'
import { pageState } from '../core/pages'
import type { ContentProblem } from '../core/content'
import { asText, getField, parseFrontMatter } from '../core/frontmatter'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { CheckResult, PageEntry, ParsedFrontMatter } from '../types'
import { editValue } from './actions'
import { renderLanguageChips, renderState, stateNote } from './chips'
import { FixContentModal, openAtLine, pageProblems, renderProblems, skipCheck } from './content'
import { MovePostModal } from './move'
import { PublishModal } from './publish'
import { iconButton, isWebUrl, keepFocus, labelButton, messageOf, readableUrl } from './util'

const CHECK_ICONS: Record<CheckResult['level'], [icon: string, label: string]> = {
  error: ['circle-x', 'Problem'],
  warn: ['alert-triangle', 'Warning'],
  ok: ['check', 'Fine'],
}
const CHECK_ORDER: CheckResult['level'][] = ['error', 'warn', 'ok']

/** Everything about one post: its checks, draft switch, slug, address, collection and translations. */
export class PostDetails extends Component {
  private readonly app: App
  private slugInput: HTMLInputElement | null = null
  private savedSlug = ''
  private shownPath: string | null = null
  private request = 0
  /** Waits a little so that a click which also ends a slug edit still lands on its button. */
  readonly refresh = debounce(() => void this.update(), 150)

  /** `current` names the post to show, or null for none. `onShown` hears what is on screen and how much of it needs a look. */
  constructor(private readonly el: HTMLElement, private readonly plugin: HugoWorkbenchPlugin, private readonly current: () => string | null,
    private readonly onShown: (page: PageEntry | null, problems: number) => void = () => {}) {
    super()
    this.app = plugin.app
    el.addClass('hwb-details')
  }

  onload() {
    this.register(this.plugin.store.onChange(this.refresh))
    // The store only reports a change that shows up in lists. The checks also read the text.
    this.registerEvent(this.app.vault.on('modify', (file) => { if (file.path === this.shownPath) this.refresh() }))
  }

  onunload() {
    this.request++
    this.refresh.cancel()
  }

  /** The post on screen, which can lag behind the current one for a moment. */
  get shown() { return this.shownPath }

  async update() {
    const { store } = this.plugin
    const request = ++this.request
    const path = this.current()
    const file = path === null ? null : this.app.vault.getFileByPath(path)
    if (!file || !store.isContent(file.path)) {
      this.renderEmpty(file ? 'This file is not a page of the Hugo site.' : 'Open a page to see its details.')
      return
    }
    let text: string
    try {
      text = await this.app.vault.cachedRead(file)
    } catch (e) {
      if (request === this.request) this.renderEmpty(`This file could not be read. ${messageOf(e)}`)
      return
    }
    const page = store.build(file.path, text)
    const problems = await pageProblems(this.plugin, page, text)
    if (request !== this.request) return
    // Do not wipe a slug while it is being typed. Leaving the field refreshes again.
    if (this.shownPath === file.path && this.isEditingSlug()) {
      this.refreshSkipped = true
      return
    }
    const fm = parseFrontMatter(text)
    this.refreshSkipped = false
    this.rendering = true
    try { keepFocus(this.el, () => this.render(page, fm, problems)) } finally { this.rendering = false }
  }

  /** Removing a focused field fires its blur event, which must not start another render. */
  private rendering = false
  /** An update arrived while a slug was being typed. */
  private refreshSkipped = false

  private isEditingSlug() {
    const input = this.slugInput
    return !!input && input.doc.activeElement === input && input.value.trim() !== this.savedSlug
  }

  private renderEmpty(message: string) {
    this.shownPath = null
    this.slugInput = null
    this.el.empty()
    this.el.createDiv({ cls: 'hwb-empty', text: message })
    this.onShown(null, 0)
  }

  private render(page: PageEntry, fm: ParsedFrontMatter, problems: ContentProblem[]) {
    this.el.empty()
    this.shownPath = page.path

    const header = this.el.createDiv({ cls: 'hwb-post-header' })
    const title = header.createDiv({ cls: 'hwb-post-title', text: page.title })
    renderState(title, page, this.plugin.store.site)
    header.createDiv({ cls: 'hwb-post-path', text: page.path })

    const locked = fm.error ? 'The front matter has a mistake, so it can only be edited in the note. See the checks below.'
      : fm.format === 'json' ? 'JSON front matter can only be edited in the note.'
      : null
    if (locked) {
      const notice = this.el.createDiv({ cls: 'hwb-notice' })
      setIcon(notice.createSpan({ cls: 'hwb-notice-icon' }), 'lock')
      notice.createSpan({ cls: 'hwb-notice-text', text: locked })
    }

    if (ON_COMPUTER) {
      const buttons = this.el.createDiv({ cls: 'hwb-buttons' })
      labelButton(buttons, 'monitor-play', 'Preview', () => void this.plugin.openPreview(page.path)).dataset.focusKey = 'preview'
      labelButton(buttons, 'upload', 'Publish…', () => new PublishModal(this.plugin, page.path).open()).dataset.focusKey = 'publish'
    }

    const failed = this.renderChecks(fm, problems.length)
    this.onShown(page, failed + problems.length)
    if (problems.length) this.renderContent(page, problems)
    this.renderDraft(page, !!locked)
    this.renderSlug(page, fm, !!locked)
    if (ON_COMPUTER) this.renderUrl(page)

    // Not for a Markdown file that is part of another post.
    if (this.plugin.store.content.pages.some((p) => p.path === page.path)) this.renderCollection(page)

    if (this.plugin.store.site.languages.length > 1) renderLanguageChips(this.section('Translations'), this.plugin, page)
  }

  private renderContent(page: PageEntry, problems: ContentProblem[]) {
    const section = this.section('Different on your site')
    renderProblems(section, problems, (line) => void openAtLine(this.app, page.path, line), (check) => skipCheck(this.plugin, check))
    if (!problems.some((p) => p.fix ?? p.needsFolder)) return
    section.createEl('button', { text: 'Convert links and images…', attr: { type: 'button', 'data-focus-key': 'convert' } })
      .addEventListener('click', () => new FixContentModal(this.plugin, page.path).open())
  }

  private renderCollection(page: PageEntry) {
    const row = this.section('Collection').createDiv({ cls: 'hwb-field' })
    const { site, content } = this.plugin.store
    const title = collectionPage(content.collections.filter((c) => c.folder === page.folder), page.language, site)?.title
    row.createSpan({ cls: 'hwb-url', text: title ?? (page.folder || 'Top of the site'), title: page.folder || '/' })
    if (!ON_COMPUTER) return
    row.createEl('button', { text: 'Move…', attr: { type: 'button', 'data-focus-key': 'move' } })
      .addEventListener('click', () => new MovePostModal(this.plugin, page).open())
  }

  private section(name: string) {
    const section = this.el.createEl('section', { cls: 'hwb-section' })
    section.createEl('h6', { text: name })
    return section
  }

  private renderDraft(page: PageEntry, locked: boolean) {
    const section = this.section('Draft')
    section.addClass('hwb-draft')
    const toggle = new ToggleComponent(section).setValue(page.draft).setDisabled(locked)
    toggle.toggleEl.setAttribute('aria-label', 'Draft')
    toggle.toggleEl.dataset.focusKey = 'draft'
    toggle.onChange((draft) => {
      // Refreshing after a failure puts the switch back to what the file says.
      void editValue(this.app, page.path, 'draft', draft).then((saved) => { if (!saved) this.refresh() })
    })
  }

  private renderSlug(page: PageEntry, fm: ParsedFrontMatter, locked: boolean) {
    const section = this.section('Slug')
    const saved = asText(getField(fm.data, 'slug')).trim()
    const row = section.createDiv({ cls: 'hwb-field' })
    const input = row.createEl('input', {
      type: 'text', value: saved, placeholder: 'Not set',
      attr: { 'aria-label': 'Slug', spellcheck: 'false', 'data-focus-key': 'slug' },
    })
    input.disabled = locked
    this.slugInput = input
    this.savedSlug = saved

    let committed = saved
    const commit = async () => {
      const { rendering } = this
      const value = input.value.trim()
      const changed = value !== committed
      if (changed) {
        const before = committed
        committed = value
        if (!await editValue(this.app, page.path, 'slug', value)) {
          committed = before
          input.value = before
        }
        if (this.slugInput === input) this.savedSlug = committed
      }
      if (!rendering && (changed || this.refreshSkipped)) this.refresh()
    }
    input.addEventListener('blur', () => void commit())
    input.addEventListener('keydown', (evt) => {
      // Enter also confirms a word in Chinese and Japanese input methods.
      if (evt.isComposing) return
      if (evt.key === 'Enter') void commit()
      if (evt.key === 'Escape') {
        evt.stopPropagation()
        input.value = committed
      }
    })

    const suggest = iconButton(row, 'wand-2', 'Suggest from the title', () => {
      input.value = slugify(page.title)
      input.focus()
      input.select()
    })
    suggest.disabled = locked
    // Keep focus in the field, or leaving it would save the old text first.
    suggest.addEventListener('mousedown', (evt) => evt.preventDefault())
    if (getField(fm.data, 'url')) section.createDiv({ cls: 'hwb-hint', text: 'This page also sets "url", which wins over the slug.' })
  }

  private renderUrl(page: PageEntry) {
    const { store } = this.plugin
    const state = pageState(page, store.site)
    const section = this.section(state === 'live' ? 'Live address' : state === 'expired' ? 'Address until it expired' : 'Address once published')
    const url = page.permalink
    if (url) {
      const row = section.createDiv({ cls: 'hwb-field' })
      row.createSpan({ cls: 'hwb-url', text: readableUrl(url), title: url })
      iconButton(row, 'copy', 'Copy address', () => {
        navigator.clipboard.writeText(url).then(
          () => new Notice('Address copied.'),
          (e: unknown) => new Notice(`The address was not copied. ${messageOf(e)}`),
        )
      }).dataset.focusKey = 'copy'
      if (isWebUrl(url)) iconButton(row, 'external-link', 'Open in browser', () => window.open(url)).dataset.focusKey = 'browse'
      if (store.updating) section.createDiv({ cls: 'hwb-hint', text: 'Checking with Hugo…' })
    } else {
      section.createDiv({
        cls: 'hwb-hint',
        text: store.updating ? 'Asking Hugo for the address…' : store.problem ?? (store.cli ? 'Hugo gives this page no address.' : 'Looking for Hugo…'),
      })
    }
    const note = stateNote(page, store.site)
    if (note) section.createDiv({ cls: 'hwb-hint', text: note })
  }

  /** Whether the checks that passed are unfolded. */
  private showPassed = false

  /** What needs a look comes first. What is fine takes one line. Returns how many need one. */
  private renderChecks(fm: ParsedFrontMatter, elsewhere: number): number {
    const { requiredFields, titleMax, descriptionMax } = this.plugin.settings
    const results = checkPage(fm, { requiredFields, titleMax, descriptionMax })
      .sort((a, b) => CHECK_ORDER.indexOf(a.level) - CHECK_ORDER.indexOf(b.level))
    const passed = results.filter((r) => r.level === 'ok')
    const failed = results.filter((r) => r.level !== 'ok')
    if (!results.length) return 0
    const section = this.section('Checks')
    if (failed.length) this.renderResults(section, failed)
    if (!passed.length) return failed.length
    const details = section.createEl('details', { cls: 'hwb-passed' })
    details.open = this.showPassed
    details.addEventListener('toggle', () => { this.showPassed = details.open })
    const summary = details.createEl('summary', { attr: { 'data-focus-key': 'passed' } })
    setIcon(summary.createSpan({ cls: 'hwb-check-icon', attr: { 'aria-hidden': 'true' } }), 'check')
    summary.createSpan({ text: failed.length || elsewhere ? `${passed.length} passed` : 'Everything looks good' })
    this.renderResults(details, passed)
    return failed.length
  }

  private renderResults(parent: HTMLElement, results: CheckResult[]) {
    const list = parent.createEl('ul', { cls: 'hwb-checks' })
    for (const { level, message, used } of results) {
      const item = list.createEl('li', { cls: `hwb-check is-${level}` })
      const [icon, label] = CHECK_ICONS[level]
      setIcon(item.createSpan({ cls: 'hwb-check-icon', attr: { role: 'img', 'aria-label': label } }), icon)
      const text = item.createDiv({ cls: 'hwb-check-text', text: message.charAt(0).toUpperCase() + message.slice(1) })
      // The sentence above it says the same.
      if (used !== undefined) text.createDiv({ cls: 'hwb-length', attr: { 'aria-hidden': 'true' } }).createDiv().setCssStyles({ width: `${Math.min(used, 1) * 100}%` })
    }
  }
}
