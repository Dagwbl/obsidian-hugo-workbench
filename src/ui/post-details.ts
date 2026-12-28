import { Component, debounce, Modal, Notice, setIcon, ToggleComponent } from 'obsidian'
import type { App } from 'obsidian'
import { checkPage, slugify } from '../core/checks'
import { collectionPage } from '../core/collections'
import type { ContentProblem } from '../core/content'
import { asText, getField, parseFrontMatter, setFrontMatterValue } from '../core/frontmatter'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { CheckResult, PageEntry, ParsedFrontMatter } from '../types'
import { taxonomiesOf } from '../core/pages'
import { TranslationModal } from './translations'
import { renderTerms } from './term-editor'
import { localTime, timestamp } from '../core/properties'
import { editValue, saveOpenEditors } from './actions'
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

  /** `current` names the post to show, or null for none. `onShown` hears what is on screen, and its file's text. */
  constructor(private readonly el: HTMLElement, private readonly plugin: HugoWorkbenchPlugin, private readonly current: () => string | null, private readonly onShown: (page: PageEntry | null, text: string) => void = () => {}, private readonly checksEl: HTMLElement = el) {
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
    if (request !== this.request) return
    // Keep unfinished slug and taxonomy edits until the user finishes or cancels.
    if (this.shownPath === file.path && (this.isEditingSlug() || this.el.querySelector('.hwb-term-editor'))) {
      this.refreshSkipped = true
      return
    }
    const fm = parseFrontMatter(text)
    this.refreshSkipped = false
    this.rendering = true
    if (this.shownPath !== page.path) this.showChecks = false
    if (this.checksEl !== this.el) this.checksEl.empty()
    try { keepFocus(this.el, () => this.render(page, fm)) } finally { this.rendering = false }
    this.onShown(page, text)
    try {
      const problems = await pageProblems(this.plugin, page, text, fm)
      if (request === this.request) this.renderChecks(page, fm, problems)
    } catch (e) {
      if (request === this.request) this.checksEl.createDiv({ cls: 'hwb-hint', text: messageOf(e) })
    }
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
    this.checksEl.empty()
    this.shownPath = null
    this.slugInput = null
    this.el.empty()
    this.el.createDiv({ cls: 'hwb-empty', text: message })
    this.onShown(null, '')
  }

  private render(page: PageEntry, fm: ParsedFrontMatter) {
    this.el.empty()
    this.shownPath = page.path

    const header = this.el.createDiv({ cls: 'hwb-post-header' })
    const title = header.createDiv({ cls: 'hwb-post-title', text: page.title, title: page.path })
    // The switch below says the same of a draft.
    if (!page.draft) renderState(title, page, this.plugin.store.site)
    const note = stateNote(page, this.plugin.store.site)
    if (note) header.createDiv({ cls: 'hwb-hint', text: note })

    const locked = fm.error ? 'The front matter has a mistake, so it can only be edited in the note. See the checks below.'
      : fm.format === 'json' ? 'JSON front matter can only be edited in the note.'
      : null
    if (locked) {
      const notice = this.el.createDiv({ cls: 'hwb-notice' })
      setIcon(notice.createSpan({ cls: 'hwb-notice-icon' }), 'lock')
      notice.createSpan({ cls: 'hwb-notice-text', text: locked })
    }

    if (!locked) this.editButton(title, page, fm, 'title', 'Edit title')
    this.rows = this.el.createDiv({ cls: 'hwb-rows' })
    this.renderDraft(page, !!locked)
    if (page.draft && getField(fm.data, 'draft') === undefined) this.remark('Inherited draft. Turning this off overrides it for this post.')
    const date = this.row('Publish time')
    const time = page.publishAt === null ? 'Unset' : new Date(page.publishAt).toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    })
    date.createSpan({ cls: 'hwb-url', text: time })
    if (!locked) this.editButton(date, page, fm, 'publishDate', 'Set publication time')
    if (this.plugin.store.content.pages.some((p) => p.path === page.path)) this.renderCollection(page)
    for (const name of taxonomiesOf(this.plugin.store.site)) {
      const row = this.row(name.charAt(0).toUpperCase() + name.slice(1))
      renderTerms(row, this.plugin, page, fm, name, !!locked, this.refresh)
    }
    if (this.plugin.store.site.languages.length > 1) {
      const languages = this.row('Languages')
      renderLanguageChips(languages, this.plugin, page)
      iconButton(languages, 'languages', 'Translate post', () => new TranslationModal(this.plugin, page).open()).dataset.focusKey = 'translate'
    }
    if (page.translationKey) this.row('Translation key').createSpan({ cls: 'hwb-url', text: page.translationKey })
    this.renderSlug(page, fm, !!locked)
    if (ON_COMPUTER) {
      this.renderUrl(page)
      const actions = this.el.createDiv({ cls: 'hwb-buttons' })
      labelButton(actions, 'monitor-play', 'Preview', () => void this.plugin.openPreview(page.path)).dataset.focusKey = 'preview'
      labelButton(actions, 'upload', 'Publish…', () => new PublishModal(this.plugin, page.path).open()).dataset.focusKey = 'publish'
    }
  }

  private editButton(parent: HTMLElement, page: PageEntry, fm: ParsedFrontMatter, key: 'title' | 'publishDate', label: string) {
    const original = getField(fm.data, key)
    const initial = key === 'title' ? page.title : localTime(new Date(page.publishAt ?? Date.now()).toISOString())
    iconButton(parent, 'pencil', label, () => {
      const file = this.app.vault.getFileByPath(page.path)
      if (!file) return void new Notice('This post has moved.')
      const modal = new Modal(this.app)
      modal.setTitle(label)
      const input = modal.contentEl.createEl('input', { value: initial, cls: 'hwb-post-input', attr: {
        type: key === 'title' ? 'text' : 'datetime-local', step: '1', 'aria-label': label,
      } })
      if (key === 'publishDate') modal.contentEl.createDiv({ cls: 'hwb-hint', text: 'Local time. Draft status still applies. Your host must build the site to publish.' })
      const error = modal.contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
      const buttons = modal.contentEl.createDiv({ cls: 'modal-button-container' })
      const save = buttons.createEl('button', { cls: 'mod-cta', text: 'Save' })
      buttons.createEl('button', { text: 'Cancel' }).onclick = () => modal.close()
      save.onclick = () => {
        if (input.value === initial && original !== undefined) return modal.close()
        save.disabled = true
        const submit = async () => {
          const value = key === 'title' ? input.value.trim() : timestamp(input.value)
          if (!value) throw new Error('Enter a title.')
          await saveOpenEditors(this.app, file)
          if (file.path !== page.path || this.app.vault.getFileByPath(page.path) !== file) throw new Error('This post has moved.')
          await this.app.vault.process(file, (text) => {
            const current = getField(parseFrontMatter(text).data, key)
            if (JSON.stringify(current) !== JSON.stringify(original)) throw new Error('This field changed. Reopen it to review the new value.')
            return setFrontMatterValue(text, key, value)
          })
          modal.close()
        }
        void submit().catch((e: unknown) => {
          error.setText(messageOf(e))
          save.disabled = false
        })
      }
      modal.open()
      input.focus()
      if (key === 'title') input.select()
    }).dataset.focusKey = key
  }

  private rows!: HTMLElement

  /** One line: what it is on the left, and its value and buttons in what is returned. */
  private row(name: string) {
    this.rows.createDiv({ cls: 'hwb-row-name', text: name })
    return this.rows.createDiv({ cls: 'hwb-field' })
  }

  /** A remark on the line above it. */
  private remark(text: string) { this.rows.createDiv({ cls: 'hwb-hint hwb-row-hint', text }) }

  private renderCollection(page: PageEntry) {
    const row = this.row('Collection')
    const { site, content } = this.plugin.store
    const title = collectionPage(content.collections.filter((c) => c.folder === page.folder), page.language, site)?.title
    row.createSpan({ cls: 'hwb-url', text: title ?? (page.folder || 'Top of the site'), title: page.folder || '/' })
    if (ON_COMPUTER) iconButton(row, 'folder-input', 'Move to another collection', () => new MovePostModal(this.plugin, page).open()).dataset.focusKey = 'move'
  }

  private renderDraft(page: PageEntry, locked: boolean) {
    const toggle = new ToggleComponent(this.row('Draft')).setValue(page.draft).setDisabled(locked)
    toggle.toggleEl.setAttribute('aria-label', 'Draft')
    toggle.toggleEl.dataset.focusKey = 'draft'
    toggle.onChange((draft) => {
      // Refreshing after a failure puts the switch back to what the file says.
      void editValue(this.app, page.path, 'draft', draft).then((saved) => { if (!saved) this.refresh() })
    })
  }

  private renderSlug(page: PageEntry, fm: ParsedFrontMatter, locked: boolean) {
    const saved = asText(getField(fm.data, 'slug')).trim()
    const row = this.row('Slug')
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
    if (getField(fm.data, 'url')) this.remark('This page also sets "url", which wins over the slug.')
  }

  private renderUrl(page: PageEntry) {
    const { store } = this.plugin
    const row = this.row('Address')
    const url = page.permalink
    if (!url) {
      row.createDiv({
        cls: 'hwb-hint',
        text: store.updating ? 'Asking Hugo…' : store.problem ?? (store.cli ? 'Hugo gives this page no address.' : 'Looking for Hugo…'),
      })
      return
    }
    // Every page has the same start.
    const readable = readableUrl(url)
    const address = row.createSpan({ cls: 'hwb-url', text: readable.replace(/^https?:\/\/[^/]+(?=\/)/i, ''), title: readable })
    address.toggleClass('is-updating', store.updating)
    iconButton(row, 'copy', 'Copy address', () => {
      navigator.clipboard.writeText(url).then(
        () => new Notice('Address copied.'),
        (e: unknown) => new Notice(`The address was not copied. ${messageOf(e)}`),
      )
    }).dataset.focusKey = 'copy'
    if (isWebUrl(url)) iconButton(row, 'external-link', 'Open in browser', () => window.open(url)).dataset.focusKey = 'browse'
  }

  private showChecks = false

  /** What needs a look comes first. What is fine takes one line. */
  private renderChecks(page: PageEntry, fm: ParsedFrontMatter, problems: ContentProblem[]) {
    const { requiredFields, titleMax, descriptionMax } = this.plugin.settings
    const results = checkPage(fm, { requiredFields, titleMax, descriptionMax })
      .sort((a, b) => CHECK_ORDER.indexOf(a.level) - CHECK_ORDER.indexOf(b.level))
    const passed = results.filter((r) => r.level === 'ok')
    const failed = results.filter((r) => r.level !== 'ok')
    if (!results.length && !problems.length) return
    const details = this.checksEl.createEl('details', { cls: 'hwb-check-summary' })
    const count = failed.length + problems.length
    details.createEl('summary', { text: count ? `Checks · ${count} to review` : 'Checks passed', attr: { 'data-focus-key': 'checks' } })
    details.open = this.showChecks
    details.ontoggle = () => { if (details.isConnected) this.showChecks = details.open }
    const section = details.createEl('section', { cls: 'hwb-post-checks' })
    if (failed.length) this.renderResults(section, failed)
    if (problems.length) {
      section.createDiv({ cls: 'hwb-row-name', text: 'Different on your site' })
      renderProblems(section, problems, (line) => void openAtLine(this.app, page.path, line), (check) => skipCheck(this.plugin, check))
      if (problems.some((p) => p.fix ?? p.needsFolder)) {
        section.createEl('button', { text: 'Convert links and images…', attr: { type: 'button', 'data-focus-key': 'convert' } })
          .addEventListener('click', () => new FixContentModal(this.plugin, page.path).open())
      }
    }
    if (passed.length) this.renderResults(section, passed)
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
