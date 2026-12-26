import { debounce, ItemView, Menu, setIcon, TFile, TFolder, Vault } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import { buildCollections, flatten } from '../core/collections'
import type { Collection } from '../core/collections'
import { expectsTranslation, filterPages, MAIN_SECTIONS, pageState } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { PageEntry, PageFilter } from '../types'
import { openPage } from './actions'
import { ActivityChart } from './activity'
import { renderLanguageChips, renderProblem, renderState } from './chips'
import { CollectionList } from './collections'
import { giveFolder, MovePostModal } from './move'
import { NewCollectionModal } from './new-collection'
import { NewPostModal } from './new-post'
import { AddEntryModal, startPost } from './post-type'
import { PublishModal } from './publish'
import { EMPTY_FILTER } from './settings'
import { TagList } from './tags'
import { formatDay, iconButton, keepFocus, labelButton, showMenu } from './util'

export const HOME_VIEW = 'hugo-workbench-home'
/** Until 0.4 the list of pages was a view of its own. Saved layouts may still have it. */
export const OLD_DASHBOARD_VIEW = 'hugo-workbench-dashboard'
const BATCH = 100
const COLLATOR = new Intl.Collator(undefined, { numeric: true })

const COLUMNS = [['Title', 'hwb-title'], ['Folder', 'hwb-folder'], ['Date', 'hwb-date'], ['Status', 'hwb-status'], ['Languages', 'hwb-languages']] as const

const STATUSES: [value: PageFilter['draft'], label: string][] = [['all', 'All'], ['draft', 'Drafts'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['expired', 'Expired']]
/** Behind the Filters button. */
const MORE_FILTERS = ['language', 'missingLanguage', 'from', 'to'] as const

const today = () => formatDay(undefined, 'YYYY-MM-DD')
const isSet = (filter: PageFilter, key: keyof PageFilter) => String(filter[key]) !== String(EMPTY_FILTER[key])

type Option = [value: string, label: string]
type SelectKey = Exclude<keyof PageFilter, 'tags'>
interface SelectField { key: SelectKey; el: HTMLSelectElement; options: () => Option[]; multilingual: boolean; signature: string }

/** Where the day starts: new posts, a year of activity, and every page of the site. */
export class HomeView extends ItemView {
  private inputs: { key: 'text' | 'from' | 'to'; el: HTMLInputElement }[] = []
  private selects: SelectField[] = []
  private mainEl!: HTMLElement
  private tree: Collection[] = []
  private collectionList!: CollectionList
  private barEl!: HTMLElement
  private barSignature = ''
  private activity!: ActivityChart
  private day = ''
  private readonly tagLists: TagList[] = []
  private toolbar!: HTMLElement
  private headerEl!: HTMLElement
  private updateProblem!: () => void
  private readonly tabs = new Map<PageFilter['draft'], { el: HTMLElement; count: HTMLElement }>()
  private filterButton!: HTMLButtonElement
  private filterCount!: HTMLElement
  private filterPanel!: HTMLElement
  private filtersOpen = false
  private countEl!: HTMLElement
  private clearButton!: HTMLButtonElement
  private table!: HTMLElement
  private body!: HTMLElement
  private moreButton!: HTMLButtonElement
  private emptyEl!: HTMLElement
  private results: PageEntry[] = []
  private shown = 0
  private observer: IntersectionObserver | null = null
  private resizes: ResizeObserver | null = null
  private readonly saveFilter = debounce(() => void this.plugin.saveSettings(), 500, true)
  private readonly refresh = debounce(() => this.update(), 50)

  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return HOME_VIEW }
  getDisplayText() { return 'Hugo home' }
  getIcon() { return 'house' }

  async onOpen() {
    this.contentEl.empty()
    this.contentEl.addClass('hwb-home')
    this.collectionList = new CollectionList(this.contentEl, this.plugin, (folder) => this.setFilter({ folder }))
    this.tagLists.push(new TagList(this.collectionList.navEl.createDiv({ cls: 'hwb-tags' }), (tag) => this.toggleTag(tag)))
    this.mainEl = this.contentEl.createDiv({ cls: 'hwb-main' })
    this.barEl = this.mainEl.createDiv({ cls: 'hwb-bar' })
    this.updateProblem = renderProblem(this.mainEl, this.plugin)
    this.activity = new ActivityChart(this.mainEl, (day) => this.pickDay(day))
    this.toolbar = this.mainEl.createDiv({ cls: 'hwb-list-bar' })
    this.buildFilters()

    this.headerEl = this.mainEl.createDiv({ cls: 'hwb-collection' })
    const list = this.mainEl.createDiv({ cls: 'hwb-list' })
    this.table = list.createEl('table', { cls: 'hwb-table' })
    const head = this.table.createEl('thead').createEl('tr')
    for (const [text, cls] of COLUMNS) head.createEl('th', { text, cls, attr: { scope: 'col' } })
    this.body = this.table.createEl('tbody')
    this.moreButton = list.createEl('button', { cls: 'hwb-more', attr: { type: 'button' } })
    this.moreButton.addEventListener('click', () => this.showMore())
    this.emptyEl = list.createDiv({ cls: 'hwb-empty' })

    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) this.showMore()
    }, { root: this.mainEl, rootMargin: '400px' })

    // The names of the columns stay in view below the toolbar, which can take several lines.
    this.resizes = new ResizeObserver((entries) => {
      if (entries.some((e) => e.target === this.activity.el)) this.activity.showToday()
      this.mainEl.setCssProps({ '--hwb-list-bar-height': `${this.toolbar.offsetHeight}px` })
      this.countFilters()
    })
    this.resizes.observe(this.toolbar)
    this.resizes.observe(this.activity.el)

    this.register(this.plugin.store.onChange(this.refresh))
    this.update()
    // Tomorrow's first look should not show yesterday.
    this.registerInterval(window.setInterval(() => { if (this.day !== today()) this.update() }, 60000))
  }

  async onClose() {
    this.observer?.disconnect()
    this.resizes?.disconnect()
    this.refresh.cancel()
    this.collectionList.close()
    this.saveFilter.run()
  }

  private get filter() { return this.plugin.settings.filter }

  private renderBar() {
    const { plugin } = this
    const { postTypes } = plugin.settings
    const signature = JSON.stringify(postTypes)
    if (signature === this.barSignature) return
    this.barSignature = signature
    keepFocus(this.barEl, () => {
      this.barEl.empty()
      const create = this.barEl.createDiv({ cls: 'hwb-new' })
      labelButton(create, 'plus', 'New post', () => {
        const { folder, language } = this.filter
        new NewPostModal(plugin, { folder: folder === MAIN_SECTIONS ? '' : folder, language }).open()
      }, 'mod-cta').dataset.focusKey = 'new'
      for (const type of postTypes) {
        // Opening a page and adding to it belong together.
        const pair = create.createDiv({ cls: 'hwb-button-pair' })
        pair.createEl('button', {
          text: [type.icon, type.name].filter(Boolean).join(' '),
          attr: { type: 'button', 'aria-label': type.askTitle ? `New ${type.name}` : `Open or create ${type.name}`, 'data-focus-key': `new|${type.id}` },
        }).addEventListener('click', () => startPost(plugin, type))
        if (type.entry) iconButton(pair, 'plus', `Add to ${type.name}`, () => new AddEntryModal(plugin, type).open()).dataset.focusKey = `add|${type.id}`
      }
      if (!ON_COMPUTER) return
      const actions = this.barEl.createDiv({ cls: 'hwb-actions' })
      labelButton(actions, 'monitor-play', 'Preview', () => void plugin.openPreview()).dataset.focusKey = 'preview'
      labelButton(actions, 'upload', 'Publish…', () => new PublishModal(plugin).open()).dataset.focusKey = 'publish'
    })
  }

  private buildFilters() {
    const { store } = this.plugin
    const bar = this.toolbar.createDiv({ cls: 'hwb-filters', attr: { role: 'search' } })
    const languages = () => store.site.languages.map((l): Option => [l.key, l.label || l.key])

    this.addInput(bar, 'text', 'search', 'Search title or path').addClass('hwb-search')
    // Stands in for the list on the left where there is no room for it.
    this.addSelect(bar, 'folder', 'Collection', () => this.folderOptions()).addClass('hwb-folder-select')
    this.filterButton = labelButton(bar, 'sliders-horizontal', 'Filters', () => this.showFilters(!this.filtersOpen))
    this.filterCount = this.filterButton.createSpan({ cls: 'hwb-filter-count' })

    this.filterPanel = this.toolbar.createDiv({ cls: 'hwb-filter-panel', attr: { role: 'group', 'aria-label': 'Filters' } })
    const field = (label: string) => {
      const el = this.filterPanel.createDiv({ cls: 'hwb-filter-field' })
      el.createDiv({ cls: 'hwb-filter-label', text: label, attr: { 'aria-hidden': 'true' } })
      return el
    }
    this.addSelect(field('Language'), 'language', 'Language', () => [['', 'All languages'], ...languages()], true)
    this.addSelect(field('Translations'), 'missingLanguage', 'Missing translation', () => [['', 'Any'], ...languages().map(([key, name]): Option => [key, `Missing ${name}`])], true)
    const dates = field('Date').createDiv({ cls: 'hwb-dates' })
    this.addInput(dates, 'from', 'date', 'From date')
    dates.createSpan({ text: 'to', attr: { 'aria-hidden': 'true' } })
    this.addInput(dates, 'to', 'date', 'To date')

    // Stands in for the tags on the left, like the list of collections.
    this.tagLists.push(new TagList(this.filterPanel.createDiv({ cls: 'hwb-panel-tags' }), (tag) => this.toggleTag(tag)))

    const summary = this.toolbar.createDiv({ cls: 'hwb-summary' })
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
    this.showFilters(MORE_FILTERS.some((key) => isSet(this.filter, key)))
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

  private addSelect(parent: HTMLElement, key: SelectKey, label: string, options: () => Option[], multilingual = false) {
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

  private toggleTag(tag: string) {
    const { tags } = this.filter
    this.setFilter({ tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag] })
  }

  /** Lists the posts of one day, or of every day again. */
  private pickDay(day: string) {
    const { from, to } = this.filter
    // The chart counts every folder.
    this.show(from === day && to === day ? {} : { folder: '', from: day, to: day })
  }

  /** Replaces all filters. */
  private show(filter: Partial<PageFilter>) {
    Object.assign(this.filter, EMPTY_FILTER, filter)
    for (const { key, el } of this.inputs) el.value = this.filter[key]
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
    this.day = today()
    this.renderBar()
    this.updateProblem()
    this.applyFilter(false)
    this.updateSelects()
  }

  private applyFilter(fromTop: boolean) {
    const { store } = this.plugin
    const { pages: all, collections } = store.content
    const { folder, language, tags, from, to } = this.filter
    this.activity.render(all, this.day, from === to ? from : '')
    this.tree = buildCollections(language ? all.filter((p) => p.language === language) : all, collections, language, store.site)
    this.collectionList.render(this.tree, folder)
    this.renderHeader(flatten(this.tree).find(({ collection }) => collection.folder === folder)?.collection)
    // Every tab counts what it would show with the other filters as they are.
    const now = Date.now()
    const anyStatus = filterPages(all, { ...this.filter, draft: 'all' }, store.site, this.wantsTranslation, now)
    const byStatus = (status: PageFilter['draft']) => (status === 'all' ? anyStatus
      : anyStatus.filter((p) => pageState(p, store.site, now) === (status === 'published' ? 'live' : status)))
    this.results = byStatus(this.filter.draft)
    // All tags of the collection, so that they don't move around while searching or picking a day.
    const inReach = unique(filterPages(all, { ...EMPTY_FILTER, folder: this.filter.folder }, store.site, this.wantsTranslation, now).flatMap((p) => p.tags)).map(([tag]) => tag)
    const useful = new Set(this.results.flatMap((p) => p.tags))
    // A picked tag stays in sight, or there is no way to let go of it.
    for (const list of this.tagLists) list.render([...tags.filter((tag) => !inReach.includes(tag)), ...inReach], tags, useful)
    for (const [status, { el, count }] of this.tabs) {
      const current = status === this.filter.draft
      const pages = byStatus(status).length
      count.setText(store.ready ? pages.toLocaleString() : '')
      el.setAttribute('aria-pressed', String(current))
      el.toggleClass('is-current', current)
      // Few sites have these.
      el.toggle(current || pages > 0 || (status !== 'scheduled' && status !== 'expired'))
    }
    this.countFilters()
    const filtered = (Object.keys(EMPTY_FILTER) as (keyof PageFilter)[]).some((key) => isSet(this.filter, key))
    const total = `${all.length.toLocaleString()} ${all.length === 1 ? 'page' : 'pages'}`
    this.countEl.setText(!store.ready ? 'Reading pages…' : this.results.length !== all.length ? `${this.results.length.toLocaleString()} of ${total}` : total)
    // The tabs show the same number. This is for screen readers.
    this.countEl.toggleClass('hwb-only-spoken', store.ready)
    this.clearButton.toggle(filtered)

    this.table.toggle(this.results.length > 0)
    this.emptyEl.toggle(this.results.length === 0)
    this.emptyEl.setText(!store.ready ? 'Reading pages…'
      : all.length ? 'No pages match these filters.'
      : store.problem ? 'No pages to show yet.' : `No Markdown files in ${store.contentDirs.map((dir) => dir || 'this vault').join(' or ')}.`)

    const keep = fromTop ? BATCH : Math.max(BATCH, this.shown)
    const { scrollTop } = this.mainEl
    keepFocus(this.body, () => {
      this.body.empty()
      this.shown = 0
      this.showMore(keep)
    })
    // From the first row, but without pulling the chart back into view.
    this.mainEl.scrollTop = fromTop ? Math.min(scrollTop, this.activityEnd) : scrollTop
  }

  /** How many filters are on behind their button. Picked tags are only there when the list on the left has no room. */
  private countFilters() {
    const count = MORE_FILTERS.filter((key) => isSet(this.filter, key)).length + (this.collectionList.navEl.isShown() ? 0 : this.filter.tags.length)
    this.filterCount.setText(String(count))
    this.filterCount.toggle(count > 0)
  }

  /** How far down the toolbar starts, also while it sticks to the top. */
  private get activityEnd() {
    const { el } = this.activity
    return el.offsetTop + el.offsetHeight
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
    if (ON_COMPUTER) {
      this.collectionList.makeDraggable(row, page)
      row.addEventListener('contextmenu', (evt) => this.showRowMenu(evt, page))
    }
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

  private showRowMenu(evt: MouseEvent, page: PageEntry) {
    evt.preventDefault()
    new Menu()
      .addItem((item) => item.setTitle('Open').setIcon('file').onClick((e) => void openPage(this.app, page.path, e)))
      .addItem((item) => item.setTitle('Move to another collection…').setIcon('folder-input').onClick(() => new MovePostModal(this.plugin, page).open()))
      .addItem((item) => item.setTitle('Give it a folder for its files').setIcon('folder-archive').setDisabled(page.bundle !== null).onClick(() => void giveFolder(this.plugin, page)))
      .showAtMouseEvent(evt)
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
