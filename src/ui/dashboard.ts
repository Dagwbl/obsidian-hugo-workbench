import { debounce, ItemView, Menu, setIcon, TFile, TFolder, Vault } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import { buildCollections, flatten } from '../core/collections'
import type { Collection } from '../core/collections'
import { expectsTranslation, filterPages, MAIN_SECTIONS, pageState } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { PageEntry, PageFilter } from '../types'
import { openPage } from './actions'
import { renderLanguageChips, renderProblem, renderState } from './chips'
import { CollectionList } from './collections'
import { giveFolder, MovePostModal } from './move'
import { NewCollectionModal } from './new-collection'
import { NewPostModal } from './new-post'
import { PublishModal } from './publish'
import { EMPTY_FILTER } from './settings'
import { iconButton, keepFocus, labelButton, showMenu } from './util'

export const DASHBOARD_VIEW = 'hugo-workbench-dashboard'
const BATCH = 100
const COLLATOR = new Intl.Collator(undefined, { numeric: true })

const COLUMNS = [['Title', 'hwb-title'], ['Folder', 'hwb-folder'], ['Date', 'hwb-date'], ['Status', 'hwb-status'], ['Languages', 'hwb-languages']] as const

const STATUSES: [value: PageFilter['draft'], label: string][] = [['all', 'All'], ['draft', 'Drafts'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['expired', 'Expired']]
/** Behind the Filters button. */
const MORE_FILTERS = ['tag', 'language', 'missingLanguage', 'from', 'to'] as const

type Option = [value: string, label: string]
interface SelectField { key: keyof PageFilter; el: HTMLSelectElement; options: () => Option[]; multilingual: boolean; signature: string }

export class DashboardView extends ItemView {
  private inputs: { key: 'text' | 'from' | 'to'; el: HTMLInputElement }[] = []
  private selects: SelectField[] = []
  private mainEl!: HTMLElement
  private tree: Collection[] = []
  private collectionList!: CollectionList
  private headerEl!: HTMLElement
  private updateProblem!: () => void
  private readonly tabs = new Map<PageFilter['draft'], { el: HTMLElement; count: HTMLElement }>()
  private filterButton!: HTMLButtonElement
  private filterCount!: HTMLElement
  private filterPanel!: HTMLElement
  private filtersOpen = false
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
    this.collectionList = new CollectionList(this.contentEl, this.plugin, (folder) => this.setFilter({ folder }))
    this.mainEl = this.contentEl.createDiv({ cls: 'hwb-main' })
    this.buildFilters()

    this.updateProblem = renderProblem(this.mainEl, this.plugin)

    this.headerEl = this.mainEl.createDiv({ cls: 'hwb-collection' })
    this.scroller = this.mainEl.createDiv({ cls: 'hwb-scroller' })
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
    const bar = this.mainEl.createDiv({ cls: 'hwb-filters', attr: { role: 'search' } })
    const languages = () => store.site.languages.map((l): Option => [l.key, l.label || l.key])

    this.addInput(bar, 'text', 'search', 'Search title or path').addClass('hwb-search')
    // Stands in for the list on the left where there is no room for it.
    this.addSelect(bar, 'folder', 'Collection', () => this.folderOptions()).addClass('hwb-folder-select')
    this.filterButton = labelButton(bar, 'sliders-horizontal', 'Filters', () => this.showFilters(!this.filtersOpen))
    this.filterCount = this.filterButton.createSpan({ cls: 'hwb-filter-count' })
    const actions = bar.createDiv({ cls: 'hwb-actions' })
    iconButton(actions, 'house', 'Open home', () => void this.plugin.openHome())
    iconButton(actions, 'refresh-cw', 'Refresh pages', () => void store.reload())
    if (ON_COMPUTER) labelButton(actions, 'upload', 'Publish…', () => new PublishModal(this.plugin).open())
    labelButton(actions, 'plus', 'New post', () => new NewPostModal(this.plugin, { folder: this.filter.folder === MAIN_SECTIONS ? '' : this.filter.folder, language: this.filter.language }).open(), 'mod-cta')

    this.filterPanel = this.mainEl.createDiv({ cls: 'hwb-filter-panel', attr: { role: 'group', 'aria-label': 'Filters' } })
    const field = (label: string) => {
      const el = this.filterPanel.createDiv({ cls: 'hwb-filter-field' })
      el.createDiv({ cls: 'hwb-filter-label', text: label, attr: { 'aria-hidden': 'true' } })
      return el
    }
    this.addSelect(field('Tag'), 'tag', 'Tag', () => [['', 'All tags'], ...unique(store.content.pages.flatMap((p) => p.tags))])
    this.addSelect(field('Language'), 'language', 'Language', () => [['', 'All languages'], ...languages()], true)
    this.addSelect(field('Translations'), 'missingLanguage', 'Missing translation', () => [['', 'Any'], ...languages().map(([key, name]): Option => [key, `Missing ${name}`])], true)
    const dates = field('Date').createDiv({ cls: 'hwb-dates' })
    this.addInput(dates, 'from', 'date', 'From date')
    dates.createSpan({ text: 'to', attr: { 'aria-hidden': 'true' } })
    this.addInput(dates, 'to', 'date', 'To date')

    const summary = this.mainEl.createDiv({ cls: 'hwb-summary' })
    const tabs = summary.createDiv({ cls: 'hwb-tabs', attr: { role: 'group', 'aria-label': 'Status' } })
    for (const [status, label] of STATUSES) {
      const el = tabs.createEl('button', { cls: 'hwb-tab', attr: { type: 'button' } })
      el.createSpan({ text: label })
      const count = el.createSpan({ cls: 'hwb-tab-count' })
      el.addEventListener('click', () => this.setFilter({ draft: status }))
      this.tabs.set(status, { el, count })
    }
    this.countEl = summary.createSpan({ cls: 'hwb-count', attr: { 'aria-live': 'polite' } })
    this.clearButton = summary.createEl('button', { text: 'Clear filters', cls: 'hwb-text-button', attr: { type: 'button' } })
    this.clearButton.addEventListener('click', () => this.clearFilters())
    this.showFilters(MORE_FILTERS.some((key) => this.filter[key] !== EMPTY_FILTER[key]))
  }

  private showFilters(open: boolean) {
    this.filtersOpen = open
    this.filterPanel.toggle(open)
    this.filterButton.toggleClass('is-open', open)
    this.filterButton.setAttribute('aria-expanded', String(open))
  }

  private folderOptions(): Option[] {
    const everything: Option[] = this.plugin.store.site.mainSections
      ? [[MAIN_SECTIONS, 'Main sections'], ['', 'All pages']]
      : [[this.filter.folder && MAIN_SECTIONS, 'All pages']]
    return [...everything, ...flatten(this.tree).map(({ collection, depth }): Option => [collection.folder, '\u2003'.repeat(depth) + collection.title])]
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
    return el
  }

  private setFilter(change: Partial<PageFilter>) {
    Object.assign(this.filter, change)
    this.saveFilter()
    this.applyFilter(true)
    this.updateSelects()
  }

  private clearFilters() {
    this.show({})
    this.inputs[0]?.el.focus()
  }

  /** Replaces all filters. */
  show(filter: Partial<PageFilter>) {
    Object.assign(this.filter, EMPTY_FILTER, filter)
    for (const { key, el } of this.inputs) el.value = this.filter[key]
    // Never filter by something that is out of sight.
    if (MORE_FILTERS.some((key) => this.filter[key] !== EMPTY_FILTER[key])) this.showFilters(true)
    this.setFilter({})
  }

  private updateSelects() {
    for (const field of this.selects) {
      const value = this.filter[field.key]
      const options = field.options()
      ;(field.el.closest<HTMLElement>('.hwb-filter-field') ?? field.el).toggle(!field.multilingual || this.plugin.store.site.languages.length > 1 || value !== '')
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
    this.updateProblem()
    this.applyFilter(false)
    this.updateSelects()
  }

  private applyFilter(fromTop: boolean) {
    const { store } = this.plugin
    const { pages: all, collections } = store.content
    const { folder, language } = this.filter
    this.tree = buildCollections(language ? all.filter((p) => p.language === language) : all, collections, language, store.site)
    this.collectionList.render(this.tree, folder)
    this.renderHeader(flatten(this.tree).find(({ collection }) => collection.folder === folder)?.collection)
    // Every tab counts what it would show with the other filters as they are.
    const now = Date.now()
    const anyStatus = filterPages(all, { ...this.filter, draft: 'all' }, store.site, this.wantsTranslation, now)
    const byStatus = (status: PageFilter['draft']) => (status === 'all' ? anyStatus
      : anyStatus.filter((p) => pageState(p, store.site, now) === (status === 'published' ? 'live' : status)))
    this.results = byStatus(this.filter.draft)
    for (const [status, { el, count }] of this.tabs) {
      const current = status === this.filter.draft
      const pages = byStatus(status).length
      count.setText(store.ready ? pages.toLocaleString() : '')
      el.setAttribute('aria-pressed', String(current))
      el.toggleClass('is-current', current)
      // Few sites have these.
      el.toggle(current || pages > 0 || (status !== 'scheduled' && status !== 'expired'))
    }
    const more = MORE_FILTERS.filter((key) => this.filter[key] !== EMPTY_FILTER[key]).length
    this.filterCount.setText(String(more))
    this.filterCount.toggle(more > 0)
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

  private renderHeader(collection: Collection | undefined) {
    this.headerEl.toggle(!!collection)
    keepFocus(this.headerEl, () => {
      this.headerEl.empty()
      if (!collection) return
      const { folder, page, title } = collection
      const text = this.headerEl.createDiv({ cls: 'hwb-collection-text' })
      const name = text.createDiv({ cls: 'hwb-collection-title', text: title })
      if (page?.draft) name.createSpan({ cls: 'hwb-badge', text: 'Draft' })
      text.createDiv({
        cls: 'hwb-collection-description',
        text: page ? page.description || 'No description.'
          : folder.includes('/') ? 'This folder has no page on your site.' : 'Hugo makes a plain page for this folder. Create one to give it a title and a description.',
      })
      if (page) {
        if (this.plugin.store.site.languages.length > 1) renderLanguageChips(this.headerEl, this.plugin, page)
        this.headerEl.createEl('button', { text: 'Edit', attr: { type: 'button', 'data-focus-key': 'edit', 'aria-label': `Edit ${page.path}` } })
          .addEventListener('click', (evt) => void openPage(this.app, page.path, evt))
      } else {
        this.headerEl.createEl('button', { text: 'Create page…', attr: { type: 'button', 'data-focus-key': 'create' } })
          .addEventListener('click', () => new NewCollectionModal(this.plugin, { folder, language: this.filter.language }).open())
      }
    })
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
    // Moving needs Hugo, to keep the old address working.
    if (ON_COMPUTER) row.addEventListener('contextmenu', (evt) => {
      evt.preventDefault()
      new Menu()
        .addItem((item) => item.setTitle('Open').setIcon('file').onClick((e) => void openPage(this.app, page.path, e)))
        .addItem((item) => item.setTitle('Move to another collection…').setIcon('folder-input').onClick(() => new MovePostModal(this.plugin, page).open()))
        .addItem((item) => item.setTitle('Give it a folder for its files').setIcon('folder-archive').setDisabled(page.bundle !== null).onClick(() => void giveFolder(this.plugin, page)))
        .showAtMouseEvent(evt)
    })
    if (page.bundle) this.renderFiles(title, page.bundle)
    if (page.error) {
      const label = `Front matter cannot be read: ${page.error}`
      setIcon(title.createSpan({ cls: 'hwb-row-error', attr: { role: 'img', 'aria-label': label } }), 'alert-triangle')
    }
    row.createEl('td', { cls: 'hwb-folder', text: page.folder || '/' })
    row.createEl('td', { cls: 'hwb-date', text: page.date ?? 'No date' }).toggleClass('is-empty', !page.date)
    const status = row.createEl('td', { cls: 'hwb-status' })
    renderState(status, page, this.plugin.store.site)
    renderLanguageChips(row.createEl('td', { cls: 'hwb-languages' }), this.plugin, page, this.wantsTranslation(page))
  }

  /** The images and other files that belong to a post with its own folder. */
  private renderFiles(parent: HTMLElement, bundle: string) {
    const folder = this.app.vault.getFolderByPath(bundle)
    const files: TFile[] = []
    if (folder instanceof TFolder) {
      Vault.recurseChildren(folder, (file) => {
        if (file instanceof TFile && !(file.parent === folder && /^index(\.[^.]+)?\.md$/i.test(file.name))) files.push(file)
      })
    }
    if (!files.length) return
    const button = parent.createEl('button', {
      cls: 'hwb-text-button hwb-files', text: `${files.length} ${files.length === 1 ? 'file' : 'files'}`,
      attr: { type: 'button', 'data-focus-key': `${bundle}|files` },
    })
    button.addEventListener('click', (evt) => {
      const menu = new Menu()
      for (const file of files.sort((a, b) => COLLATOR.compare(a.path, b.path))) {
        menu.addItem((item) => item.setTitle(file.path.slice(bundle.length + 1)).setIcon('paperclip').onClick((e) => void openPage(this.app, file.path, e)))
      }
      showMenu(menu, button, evt)
    })
  }
}

function unique(values: string[]): Option[] {
  return [...new Set(values)].sort((a, b) => COLLATOR.compare(a, b)).map((v) => [v, v])
}
