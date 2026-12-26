import { debounce, ItemView, setIcon } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import { expectsTranslation, filterPages, MAIN_SECTIONS } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry, PageFilter } from '../types'
import { openPage } from './actions'
import { renderLanguageChips } from './chips'
import { NewPostModal } from './new-post'
import { PublishModal } from './publish'
import { EMPTY_FILTER } from './settings'
import { iconButton, keepFocus, withAncestors } from './util'

export const DASHBOARD_VIEW = 'hugo-workbench-dashboard'
const BATCH = 100
const COLLATOR = new Intl.Collator(undefined, { numeric: true })

const COLUMNS = [['Title', 'hwb-title'], ['Folder', 'hwb-folder'], ['Date', 'hwb-date'], ['Status', 'hwb-status'], ['Languages', 'hwb-languages']] as const

type Option = [value: string, label: string]
interface SelectField { key: keyof PageFilter; el: HTMLSelectElement; options: () => Option[]; multilingual: boolean; signature: string }

export class DashboardView extends ItemView {
  private inputs: { key: 'text' | 'from' | 'to'; el: HTMLInputElement }[] = []
  private selects: SelectField[] = []
  private noticeEl!: HTMLElement
  private noticeText!: HTMLElement
  private countEl!: HTMLElement
  private clearButton!: HTMLButtonElement
  private scroller!: HTMLElement
  private table!: HTMLElement
  private body!: HTMLElement
  private moreButton!: HTMLButtonElement
  private emptyEl!: HTMLElement
  private results: PageEntry[] = []
  private shown = 0
  private observer: IntersectionObserver | null = null
  private readonly saveFilter = debounce(() => void this.plugin.saveSettings(), 500, true)
  private readonly refresh = debounce(() => this.update(), 50)

  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return DASHBOARD_VIEW }
  getDisplayText() { return 'Hugo dashboard' }
  getIcon() { return 'newspaper' }

  async onOpen() {
    this.contentEl.empty()
    this.contentEl.addClass('hwb-dashboard')
    this.buildFilters()

    this.noticeEl = this.contentEl.createDiv({ cls: 'hwb-notice', attr: { role: 'status' } })
    setIcon(this.noticeEl.createSpan({ cls: 'hwb-notice-icon' }), 'alert-triangle')
    this.noticeText = this.noticeEl.createSpan({ cls: 'hwb-notice-text' })
    this.noticeEl.createEl('button', { text: 'Try again', attr: { type: 'button' } })
      .addEventListener('click', () => void this.plugin.store.reload())

    this.scroller = this.contentEl.createDiv({ cls: 'hwb-scroller' })
    this.table = this.scroller.createEl('table', { cls: 'hwb-table' })
    const head = this.table.createEl('thead').createEl('tr')
    for (const [text, cls] of COLUMNS) head.createEl('th', { text, cls, attr: { scope: 'col' } })
    this.body = this.table.createEl('tbody')
    this.moreButton = this.scroller.createEl('button', { cls: 'hwb-more', attr: { type: 'button' } })
    this.moreButton.addEventListener('click', () => this.showMore())
    this.emptyEl = this.scroller.createDiv({ cls: 'hwb-empty' })

    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) this.showMore()
    }, { root: this.scroller, rootMargin: '400px' })

    this.register(this.plugin.store.onChange(this.refresh))
    this.update()
  }

  async onClose() {
    this.observer?.disconnect()
    this.refresh.cancel()
    this.saveFilter.run()
  }

  private get filter() { return this.plugin.settings.filter }

  private buildFilters() {
    const { store } = this.plugin
    const bar = this.contentEl.createDiv({ cls: 'hwb-filters', attr: { role: 'search' } })
    const languages = () => store.site.languages.map((l): Option => [l.key, l.label || l.key])

    this.addInput(bar, 'text', 'search', 'Title or path').addClass('hwb-search')
    this.addSelect(bar, 'folder', 'Folder', () => this.folderOptions())
    this.addSelect(bar, 'draft', 'Status', () => [['all', 'Drafts and published'], ['draft', 'Drafts'], ['published', 'Published']])
    this.addSelect(bar, 'tag', 'Tag', () => [['', 'All tags'], ...unique(store.all.flatMap((p) => p.tags))])
    this.addSelect(bar, 'language', 'Language', () => [['', 'All languages'], ...languages()], true)
    this.addSelect(bar, 'missingLanguage', 'Missing translation', () => [['', 'Any translations'], ...languages().map(([key, name]): Option => [key, `Missing ${name}`])], true)
    const dates = bar.createDiv({ cls: 'hwb-dates' })
    this.addInput(dates, 'from', 'date', 'From date')
    dates.createSpan({ text: 'to', attr: { 'aria-hidden': 'true' } })
    this.addInput(dates, 'to', 'date', 'To date')

    const summary = this.contentEl.createDiv({ cls: 'hwb-summary' })
    this.countEl = summary.createSpan({ cls: 'hwb-count', attr: { 'aria-live': 'polite' } })
    this.clearButton = summary.createEl('button', { text: 'Clear filters', cls: 'hwb-text-button', attr: { type: 'button' } })
    this.clearButton.addEventListener('click', () => this.clearFilters())
    const actions = summary.createDiv({ cls: 'hwb-actions' })
    iconButton(actions, 'refresh-cw', 'Refresh pages', () => void store.reload())
    actions.createEl('button', { text: 'Publish…', attr: { type: 'button' } })
      .addEventListener('click', () => new PublishModal(this.plugin).open())
    actions.createEl('button', { text: 'New post', cls: 'mod-cta', attr: { type: 'button' } })
      .addEventListener('click', () => new NewPostModal(this.plugin, { folder: this.filter.folder === MAIN_SECTIONS ? '' : this.filter.folder, language: this.filter.language }).open())
  }

  private folderOptions(): Option[] {
    const { all, site } = this.plugin.store
    const everything: Option[] = site.mainSections
      ? [[MAIN_SECTIONS, `Main: ${site.mainSections.join(', ')}`], ['', 'All folders']]
      : [[this.filter.folder && MAIN_SECTIONS, 'All folders']]
    // Deeper folders, such as one per month, would bury the rest. Search still finds them by path.
    return [...everything, ...unique(all.flatMap((p) => withAncestors(p.folder).slice(0, 2)))]
  }

  private readonly wantsTranslation = (page: PageEntry) =>
    expectsTranslation(page, this.plugin.settings.translatedFolders, this.plugin.store.site)

  private addInput(parent: HTMLElement, key: 'text' | 'from' | 'to', type: string, label: string) {
    const el = parent.createEl('input', { type, placeholder: label, attr: { 'aria-label': label } })
    el.value = this.filter[key]
    el.addEventListener('input', () => this.setFilter({ [key]: el.value }))
    this.inputs.push({ key, el })
    return el
  }

  private addSelect(parent: HTMLElement, key: keyof PageFilter, label: string, options: () => Option[], multilingual = false) {
    const el = parent.createEl('select', { cls: 'dropdown', attr: { 'aria-label': label } })
    el.addEventListener('change', () => this.setFilter({ [key]: el.value }))
    this.selects.push({ key, el, options, multilingual, signature: '' })
  }

  private setFilter(change: Partial<PageFilter>) {
    Object.assign(this.filter, change)
    this.saveFilter()
    this.applyFilter(true)
  }

  private clearFilters() {
    Object.assign(this.filter, EMPTY_FILTER)
    for (const { key, el } of this.inputs) el.value = this.filter[key]
    this.updateSelects()
    this.setFilter({})
    this.inputs[0]?.el.focus()
  }

  private updateSelects() {
    for (const field of this.selects) {
      const value = this.filter[field.key]
      const options = field.options()
      field.el.toggle(!field.multilingual || this.plugin.store.site.languages.length > 1 || value !== '')
      // A saved filter may name something that is gone. Keep it visible, or the empty result makes no sense.
      if (!options.some(([v]) => v === value)) options.push([value, value])
      const signature = JSON.stringify(options)
      if (signature !== field.signature) {
        field.signature = signature
        field.el.empty()
        for (const [v, text] of options) field.el.createEl('option', { value: v, text })
      }
      field.el.value = value
    }
  }

  private update() {
    const { problem } = this.plugin.store
    this.noticeEl.toggle(!!problem)
    this.noticeText.setText(problem ?? '')
    this.updateSelects()
    this.applyFilter(false)
  }

  private applyFilter(fromTop: boolean) {
    const { store } = this.plugin
    const all = store.all
    this.results = filterPages(all, this.filter, store.site, this.wantsTranslation)
    const filtered = (Object.keys(EMPTY_FILTER) as (keyof PageFilter)[]).some((key) => this.filter[key] !== EMPTY_FILTER[key])
    const total = `${all.length.toLocaleString()} ${all.length === 1 ? 'page' : 'pages'}`
    this.countEl.setText(!store.ready ? 'Reading pages…' : this.results.length !== all.length ? `${this.results.length.toLocaleString()} of ${total}` : total)
    this.clearButton.toggle(filtered)

    this.table.toggle(this.results.length > 0)
    this.emptyEl.toggle(this.results.length === 0)
    this.emptyEl.setText(!store.ready ? 'Reading pages…'
      : all.length ? 'No pages match these filters.'
      : store.problem ? 'No pages to show yet.' : `No Markdown files in ${store.contentDirs.map((dir) => dir || 'this vault').join(' or ')}.`)

    const keep = fromTop ? BATCH : Math.max(BATCH, this.shown)
    const { scrollTop } = this.scroller
    keepFocus(this.body, () => {
      this.body.empty()
      this.shown = 0
      this.showMore(keep)
    })
    this.scroller.scrollTop = fromTop ? 0 : scrollTop
  }

  private showMore(count = BATCH) {
    const next = this.results.slice(this.shown, this.shown + count)
    for (const page of next) this.renderRow(page)
    this.shown += next.length
    const left = this.results.length - this.shown
    this.moreButton.toggle(left > 0)
    this.moreButton.setText(`Show ${Math.min(left, BATCH)} more`)
    // The observer only reports changes, so start over in case the button is still in view.
    this.observer?.unobserve(this.moreButton)
    if (left > 0) this.observer?.observe(this.moreButton)
  }

  private renderRow(page: PageEntry) {
    const row = this.body.createEl('tr')
    const title = row.createEl('td', { cls: 'hwb-title' })
    const link = title.createEl('a', { text: page.title, href: '#', title: page.path, attr: { 'data-focus-key': page.path } })
    const open = (evt: MouseEvent) => {
      evt.preventDefault()
      void openPage(this.app, page.path, evt)
    }
    link.addEventListener('click', open)
    link.addEventListener('auxclick', (evt) => { if (evt.button === 1) open(evt) })
    if (page.error) {
      const label = `Front matter cannot be read: ${page.error}`
      setIcon(title.createSpan({ cls: 'hwb-row-error', attr: { role: 'img', 'aria-label': label } }), 'alert-triangle')
    }
    row.createEl('td', { cls: 'hwb-folder', text: page.folder || '/' })
    row.createEl('td', { cls: 'hwb-date', text: page.date ?? 'No date' }).toggleClass('is-empty', !page.date)
    const status = row.createEl('td', { cls: 'hwb-status' })
    if (page.draft) status.createSpan({ cls: 'hwb-badge', text: 'Draft' })
    renderLanguageChips(row.createEl('td', { cls: 'hwb-languages' }), this.plugin, page, this.wantsTranslation(page))
  }
}

function unique(values: string[]): Option[] {
  return [...new Set(values)].sort(COLLATOR.compare).map((v) => [v, v])
}
