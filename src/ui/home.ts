import { debounce, ItemView, Menu, setIcon, TFile, TFolder, Vault } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import { canPinFilters, homeLayout } from '../core/home-layout'
import { buildCollections, flatten } from '../core/collections'
import type { Collection } from '../core/collections'
import { POST_TYPE_SOURCES } from '../core/post-types'
import type { PostTypeSource } from '../core/post-types'
import { siteStats } from '../core/site-stats'
import { contentRelative, expectsTranslation, filterPages, MAIN_SECTIONS, pageState, taxonomiesOf } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { PageEntry, PageFilter } from '../types'
import { openPage } from './actions'
import { ActivityChart } from './activity'
import { renderLanguageChips, renderProblem, renderState } from './chips'
import { CollectionPicker } from './collection-picker'
import { giveFolder, MovePostModal } from './move'
import { NewCollectionModal } from './new-collection'
import { NewPostModal } from './new-post'
import { PostDetails } from './post-details'
import { PostText } from './post-text'
import { AddEntryModal, startPost } from './post-type'
import { RecentWriting } from './recent'
import { PublishModal } from './publish'
import { EMPTY_FILTER } from './settings'
import { TermLists } from './terms'
import { addsUp, missingTermLabel, resetTaxonomies, taxonomyScope, termKey, termLabel } from '../core/taxonomy-filters'
import { formatDay, iconButton, keepFocus, labelButton, nameArea, showMenu } from './util'

export const HOME_ICON = 'hugo-workbench'
export const HOME_VIEW = 'hugo-workbench-home'
/** Until 0.4 the list of pages was a view of its own. Saved layouts may still have it. */
export const OLD_DASHBOARD_VIEW = 'hugo-workbench-dashboard'
const BATCH = 100
const COLLATOR = new Intl.Collator(undefined, { numeric: true })

const STATUSES: [value: PageFilter['draft'], label: string][] = [['all', 'All'], ['draft', 'Drafts'], ['scheduled', 'Scheduled'], ['published', 'Published'], ['expired', 'Expired']]
/** Behind the Filters button. */
const MORE_FILTERS = ['language', 'missingLanguage', 'from', 'to'] as const

const today = () => formatDay(undefined, 'YYYY-MM-DD')
const isSet = (filter: PageFilter, key: keyof PageFilter) => JSON.stringify(filter[key]) !== JSON.stringify(EMPTY_FILTER[key])

type Option = [value: string, label: string]
type SelectKey = Exclude<keyof PageFilter, 'terms'>
interface SelectField { key: SelectKey; el: HTMLSelectElement; options: () => Option[]; multilingual: boolean; signature: string }

/** Where the day starts: new posts, recent activity, and every page of the site. */
export class HomeView extends ItemView {
  private inputs: { key: 'text' | 'from' | 'to'; el: HTMLInputElement }[] = []
  private selects: SelectField[] = []
  private mainEl!: HTMLElement
  private picker!: CollectionPicker
  private barEl!: HTMLElement
  private barTypes?: HugoWorkbenchPlugin['postTypes']
  private barSource?: PostTypeSource
  private activity!: ActivityChart
  private day = ''
  private splitEl!: HTMLElement
  private columnEl!: HTMLElement
  private columnButton!: HTMLButtonElement
  private compactColumnOpen = false
  private termsEl!: HTMLElement
  private termLists!: TermLists
  private hasTerms = false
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
  private compact = false
  private activityPanel!: HTMLDetailsElement
  private activeFilters!: HTMLElement
  private body!: HTMLElement
  private moreButton!: HTMLButtonElement
  private emptyEl!: HTMLElement
  private statsEl!: HTMLElement
  private statsTotals!: HTMLElement
  private statsBreakdown!: HTMLElement
  private writingEl!: HTMLElement
  private rightButton!: HTMLButtonElement
  private rightOpen = true
  private stacked = false
  private stackedOpen = false
  private detailsEl!: HTMLElement
  private details!: PostDetails
  /** The post whose details are open. */
  private selected: string | null = null
  private results: PageEntry[] = []
  private shown = 0
  private observer: IntersectionObserver | null = null
  private resizes: ResizeObserver | null = null
  private readonly saveFilter = debounce(() => void this.plugin.saveSettings(), 500, true)
  private readonly refresh = debounce(() => this.update(), 50)

  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return HOME_VIEW }
  getDisplayText() { return 'Hugo home' }
  getIcon() { return HOME_ICON }

  onPaneMenu(menu: Menu, source: string) {
    super.onPaneMenu(menu, source)
    menu.addItem((item) => item.setTitle('Check site for problems').setIcon('list-checks')
      .onClick(() => this.plugin.openProblems()))
  }

  async onOpen() {
    this.barTypes = undefined
    this.contentEl.empty()
    this.contentEl.addClass('hwb-home')
    this.splitEl = this.contentEl.createDiv({ cls: 'hwb-split' })
    this.columnEl = this.splitEl.createEl('aside', { cls: 'hwb-column' })
    nameArea(this.columnEl, 'Calendar, categories and tags')
    this.mainEl = this.splitEl.createDiv({ cls: 'hwb-main' })
    this.mainEl.addEventListener('click', (event) => {
      if (this.selected === null || event.defaultPrevented) return
      const target = event.target as Element | null
      if (!target || target.closest('li[data-path], a, button, input, select, textarea, label, summary, [role="button"], [contenteditable]')) return
      this.select(null)
    })
    this.barEl = this.mainEl.createDiv({ cls: 'hwb-bar' })
    this.updateProblem = renderProblem(this.mainEl, this.plugin)
    this.activity = new ActivityChart(this.mainEl, (day) => this.pickDay(day))
    this.activityPanel = this.mainEl.createEl('details', { cls: 'hwb-compact-activity' })
    this.activityPanel.createEl('summary', { text: 'Activity' })
    this.activityPanel.hide()
    this.toolbar = this.mainEl.createDiv({ cls: 'hwb-list-bar' })
    this.buildFilters()

    const list = this.mainEl.createDiv({ cls: 'hwb-list' })
    this.body = list.createEl('ul', { cls: 'hwb-posts', attr: { 'aria-label': 'Posts' } })
    this.moreButton = list.createEl('button', { cls: 'hwb-more', attr: { type: 'button' } })
    this.moreButton.addEventListener('click', () => this.showMore())
    this.emptyEl = list.createDiv({ cls: 'hwb-empty' })

    this.writingEl = this.splitEl.createEl('aside', { cls: 'hwb-home-details hwb-writing-panel' })
    nameArea(this.writingEl, 'Writing shortcuts and site overview')
    this.addChild(new RecentWriting(this.writingEl.createDiv({ cls: 'hwb-writing' }), this.plugin))
    this.statsEl = this.writingEl.createEl('details', { cls: 'hwb-site-summary' })
    const overview = this.statsEl.createEl('summary')
    setIcon(overview.createSpan({ cls: 'hwb-site-summary-chevron', attr: { 'aria-hidden': 'true' } }), 'chevron-right')
    overview.createSpan({ cls: 'hwb-site-summary-title', text: 'Site overview' })
    this.statsTotals = overview.createSpan({ cls: 'hwb-site-totals' })
    this.statsBreakdown = this.statsEl.createDiv({ cls: 'hwb-stats-scroll' })
    this.buildDetails()

    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) this.showMore()
    }, { root: this.mainEl, rootMargin: '400px' })

    this.resizes = new ResizeObserver((entries) => {
      if (entries.some((e) => e.target === this.activity.el)) this.activity.fit()
      if (entries.some((e) => e.target === this.contentEl)) this.arrange()
      this.fitBar()
      const height = this.toolbar.offsetHeight
      const pinned = canPinFilters(this.mainEl.clientHeight, height)
      this.toolbar.toggleClass('is-pinned', pinned)
      this.mainEl.setCssProps({ '--hwb-list-bar-height': pinned ? `${height}px` : '0px' })
    })
    for (const el of [this.contentEl, this.mainEl, this.barEl, this.toolbar, this.activity.el]) this.resizes.observe(el)

    this.register(this.plugin.store.onChange(this.refresh))
    const { vault } = this.app
    this.registerEvent(vault.on('rename', (file, oldPath) => { if (oldPath === this.selected) this.select(file.path) }))
    this.registerEvent(vault.on('delete', (file) => { if (file.path === this.selected) this.select(null) }))
    this.update()
    // Tomorrow's first look should not show yesterday.
    this.registerInterval(window.setInterval(() => { if (this.day !== today()) this.update() }, 60000))
  }

  async onClose() {
    this.observer?.disconnect()
    this.resizes?.disconnect()
    this.refresh.cancel()
    this.saveFilter.run()
  }

  /** Below the list, or beside it when there is room. */
  private buildDetails() {
    this.detailsEl = this.splitEl.createEl('aside', { cls: 'hwb-home-details' })
    nameArea(this.detailsEl, 'Post details')
    iconButton(this.detailsEl, 'x', 'Close details', () => this.closeDetails()).addClass('hwb-details-close')
    const detailsEl = this.detailsEl.createDiv()
    const text = this.addChild(new PostText(this.detailsEl.createDiv(), this.app))
    this.details = this.addChild(new PostDetails(detailsEl, this.plugin, () => this.selected, (page, source) => text.show(page, source)))
    this.detailsEl.addEventListener('keydown', (evt) => { if (evt.key === 'Escape' && !evt.defaultPrevented) this.closeDetails() })
    this.detailsEl.hide()
  }

  private showRightPanel(open: boolean) {
    if (this.stacked) this.stackedOpen = open
    else this.rightOpen = open
    this.writingEl.toggle(open && !this.selected)
    this.detailsEl.toggle(open && !!this.selected)
    this.splitEl.toggleClass('has-details', open)
    this.rightButton.setAttribute('aria-expanded', String(open))
    this.rightButton.setAttribute('aria-label', open ? 'Hide right panel' : 'Show right panel')
  }

  private rowOf(path: string | null) {
    return path === null ? null : this.body.querySelector<HTMLElement>(`li[data-path="${CSS.escape(path)}"]`)
  }

  private select(path: string | null) {
    const previous = this.rowOf(this.selected)
    previous?.removeAttribute('aria-current')
    const other = path !== this.selected
    this.selected = path
    this.showRightPanel(path !== null || (!this.stacked && this.rightOpen))
    if (other) {
      this.detailsEl.scrollTop = 0
      void this.details.update()
    }
    const row = this.rowOf(path)
    row?.setAttribute('aria-current', 'true')
    // The panel may have just covered it.
    row?.scrollIntoView({ block: 'nearest' })
  }

  private closeDetails() {
    const link = this.rowOf(this.selected)?.querySelector('a')
    this.select(null)
    link?.focus({ preventScroll: true })
  }

  /** On the title of a post: Space shows its details, the arrows go to the next one, and Escape closes them. */
  private onRowKey(evt: KeyboardEvent, page: PageEntry) {
    if (evt.key === ' ') this.select(page.path)
    else if (evt.key === 'Escape' && this.selected !== null) this.closeDetails()
    else if (evt.key === 'ArrowDown' || evt.key === 'ArrowUp') {
      const path = this.results[this.results.indexOf(page) + (evt.key === 'ArrowDown' ? 1 : -1)]?.path ?? null
      const next = this.rowOf(path)
      if (!next) return
      next.querySelector('a')?.focus({ preventScroll: true })
      if (this.selected !== null) this.select(path)
      else next.scrollIntoView({ block: 'nearest' })
    } else return
    evt.preventDefault()
  }

  private get filter() { return this.plugin.settings.filter }

  private renderBar() {
    const { plugin } = this
    const { postTypes } = plugin
    const source = plugin.settings.postTypeSource
    if (postTypes === this.barTypes && source === this.barSource) return
    this.barTypes = postTypes
    this.barSource = source
    keepFocus(this.barEl, () => {
      this.barEl.empty()
      this.columnButton = iconButton(this.barEl, 'panel-left', 'Calendar, categories and tags', () => {
        if (this.compact) {
          this.compactColumnOpen = !this.compactColumnOpen
        } else {
          this.plugin.settings.termsColumn = !this.plugin.settings.termsColumn
          void this.plugin.saveSettings()
        }
        this.arrange()
      })
      this.columnButton.dataset.focusKey = 'left-panel'
      labelButton(this.barEl, 'plus', 'New post', () => {
        const { folder, language } = this.filter
        new NewPostModal(plugin, { folder: folder === MAIN_SECTIONS ? '' : folder, language }).open()
      }, 'mod-cta').dataset.focusKey = 'new'
      const create = this.barEl.createDiv({ cls: 'hwb-new', attr: { role: 'group', 'aria-label': 'Post types' } })
      const empty = postTypes.length === 0
      if (source === 'choose' || (source !== 'manual' && empty)) {
        const select = create.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Post shortcut source', 'data-focus-key': 'post-type-source' } })
        for (const [value, text] of Object.entries(POST_TYPE_SOURCES)) {
          select.createEl('option', { value, text: value === 'choose' ? 'Choose post shortcut source' : text }).disabled = value === 'choose'
        }
        select.value = source
        select.onchange = () => { void plugin.choosePostTypeSource(select.value as PostTypeSource) }
        if (source !== 'choose') create.createSpan({ cls: 'hwb-hint', text: source === 'archetypes' ? 'No named Markdown archetypes found.' : 'No content folders with posts or collection pages found.' })
      }
      for (const type of postTypes) {
        // Opening a page and adding to it belong together.
        const pair = create.createDiv({ cls: 'hwb-button-pair' })
        pair.createEl('button', {
          text: [type.icon, type.name].filter(Boolean).join(' '),
          attr: { type: 'button', 'aria-label': type.askTitle ? `New ${type.name}` : `Open or create ${type.name}`, 'data-focus-key': `new|${type.id}` },
        }).addEventListener('click', () => startPost(plugin, type))
        if (type.entry) iconButton(pair, 'plus', `Add to ${type.name}`, () => new AddEntryModal(plugin, type).open()).dataset.focusKey = `add|${type.id}`
      }
      if (ON_COMPUTER) {
        const actions = this.barEl.createDiv({ cls: 'hwb-actions' })
        // Only icons when there is little room.
        const preview = labelButton(actions, 'monitor-play', 'Preview', () => void plugin.openPreview())
        const publish = labelButton(actions, 'upload', 'Publish', () => new PublishModal(plugin).open())
        iconButton(actions, 'settings', 'Hugo Workbench settings', () => plugin.openSettings()).dataset.focusKey = 'publish-settings'
        preview.dataset.focusKey = 'preview'
        publish.dataset.focusKey = 'publish'
        preview.setAttribute('aria-label', 'Preview the site')
        publish.setAttribute('aria-label', 'Publish the site')
      }
      this.rightButton = iconButton(this.barEl, 'panel-right', 'Hide right panel', () => {
        this.showRightPanel(!(this.stacked ? this.stackedOpen : this.rightOpen))
      })
      this.rightButton.dataset.focusKey = 'right-panel'
    })
    this.fitBar()
  }

  /** Measure the actual shortcuts, including custom names, emoji and diary actions. */
  private fitBar() {
    const types = this.barEl.querySelector<HTMLElement>('.hwb-new')
    if (!types?.childElementCount) {
      this.barEl.removeClass('is-wrapped')
      return
    }
    if (!this.barEl.clientWidth) return
    const gap = (el: HTMLElement) => parseFloat(el.win.getComputedStyle(el).columnGap) || 0
    const total = (parent: HTMLElement) => Array.from(parent.children).reduce((sum, el) => sum + (el as HTMLElement).offsetWidth, 0)
      + gap(parent) * (parent.childElementCount - 1)
    const needed = total(this.barEl) - types.offsetWidth + total(types)
    this.barEl.toggleClass('is-wrapped', needed > this.barEl.clientWidth)
  }

  private buildFilters() {
    const { store } = this.plugin
    const header = this.toolbar.createDiv({ cls: 'hwb-collection' })
    this.picker = new CollectionPicker(header, this.plugin, (folder) => this.setFilter({ folder }))
    this.headerEl = header.createDiv({ cls: 'hwb-collection-page' })
    const bar = this.toolbar.createDiv({ cls: 'hwb-filters', attr: { role: 'search' } })
    const languages = () => store.site.languages.map((l): Option => [l.key, l.label || l.key])

    const search = this.addInput(bar, 'text', 'search', 'Search title, path or translation key')
    search.addClass('hwb-search')
    search.placeholder = 'Search posts…'
    this.filterButton = labelButton(bar, 'sliders-horizontal', 'Filters', () => this.showFilters(!this.filtersOpen))
    this.filterCount = this.filterButton.createSpan({ cls: 'hwb-filter-count' })

    this.filterPanel = this.toolbar.createDiv({ cls: 'hwb-filter-panel', attr: { role: 'group' } })
    nameArea(this.filterPanel, 'Filters')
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

    this.termsEl = this.filterPanel.createDiv({ cls: 'hwb-term-lists' })
    this.termLists = new TermLists(this.termsEl, (group, term) => this.toggleTerm(group, term), (group) => this.setFilter({ terms: resetTaxonomies(this.filter.terms, group) }))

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
    this.activeFilters = this.toolbar.createDiv({ cls: 'hwb-active-filters' })
    this.showFilters(false)
  }

  /** Show the actual restrictions even when their controls are folded away. */
  private renderActiveFilters() {
    const { terms, from, to, language, missingLanguage } = this.filter
    const el = this.activeFilters
    const label = (key: string) => this.plugin.store.site.languages.find((l) => l.key === key)?.label || key
    keepFocus(el, () => {
      el.empty()
      const add = (text: string, remove: () => void) => {
        const button = el.createEl('button', { cls: 'hwb-term', type: 'button', attr: { 'aria-label': `Remove filter ${text}`, 'data-focus-key': text } })
        button.createSpan({ cls: 'hwb-term-name', text })
        button.createSpan({ text: '×', attr: { 'aria-hidden': 'true' } })
        button.onclick = () => { remove(); this.filterButton.focus({ preventScroll: true }) }
      }
      if (language) add(label(language), () => this.setFilter({ language: '' }))
      if (missingLanguage) add(`Missing ${label(missingLanguage)}`, () => this.setFilter({ missingLanguage: '' }))
      if (from || to) add(from === to ? from : [from && `From ${from}`, to && `To ${to}`].filter(Boolean).join(' '), () => {
        for (const input of this.inputs) if (input.key !== 'text') input.el.value = ''
        this.setFilter({ from: '', to: '' })
      })
      for (const [group, picked] of Object.entries(terms)) {
        for (const term of picked) add(`${group} · ${termLabel(group, term)}`, () => this.toggleTerm(group, term))
      }
      el.toggle(el.childElementCount > 0)
    })
  }

  private showFilters(open: boolean) {
    this.filtersOpen = open
    this.filterPanel.toggle(open)
    this.filterButton.toggleClass('is-open', open)
    this.filterButton.setAttribute('aria-expanded', String(open))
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

  private toggleTerm(group: string, term: string) {
    const picked = this.filter.terms[group] ?? []
    const others = resetTaxonomies(this.filter.terms, group)
    const unpicked = picked.filter((t) => termKey(t) !== termKey(term))
    const now = unpicked.length !== picked.length ? unpicked : addsUp(group) ? [...picked, term] : [term]
    this.setFilter({ terms: now.length ? { ...others, [group]: now } : others })
  }

  /** Puts the chart and the terms in a column of their own. Without one, the terms go with the other filters. */
  private arrange() {
    const width = this.contentEl.clientWidth
    if (!width) return
    const unit = parseFloat(this.contentEl.win.getComputedStyle(this.contentEl).fontSize) || 16
    const layout = homeLayout(width, unit, this.plugin.settings.termsColumn)
    this.compact = layout.compact
    this.splitEl.setCssProps({ '--hwb-column-width': `${layout.column}px`, '--hwb-details-width': `${layout.details}px` })
    const roomy = !this.compact
    const column = roomy && this.plugin.settings.termsColumn
    const expanded = column || (!roomy && this.compactColumnOpen)
    // In a split pane, keep the calendar and terms within reach without shrinking the post list.
    const parent = roomy ? this.splitEl : this.toolbar
    if (this.columnEl.parentElement !== parent) {
      parent.insertBefore(this.columnEl, roomy ? this.mainEl : this.filterPanel)
    }
    const home = expanded ? this.columnEl : this.filterPanel
    if (this.termsEl.parentElement !== home) home.appendChild(this.termsEl)
    this.termsEl.toggle(this.hasTerms)
    this.columnEl.toggle(expanded)
    // In compact panes the activity disclosure and the full calendar share one chart.
    if (expanded) this.activity.place(this.columnEl, this.columnEl.firstElementChild as HTMLElement | null, true)
    else if (!roomy) this.activity.place(this.activityPanel, null, false)
    this.activityPanel.toggle(!roomy && !expanded && this.plugin.store.content.pages.length > 0)
    this.activity.el.toggle(column || !roomy)
    this.columnButton.setAttribute('aria-expanded', String(expanded))
    if (this.stacked !== layout.stacked && this.selected) {
      this.rightOpen = this.stackedOpen = this.stacked ? this.stackedOpen : this.rightOpen
    }
    this.stacked = layout.stacked
    this.splitEl.toggleClass('is-stacked', this.stacked)
    this.showRightPanel(this.stacked ? this.stackedOpen : this.rightOpen)
    this.countFilters()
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

  private renderSiteSummary() {
    const { store } = this.plugin
    const el = this.statsEl
    el.toggle(store.ready)
    if (!store.ready) return
    const { pages, collections } = store.content
    const { posts, rows } = siteStats(pages, collections, store.site)
    const files = pages.length
    this.statsTotals.setText(`${posts.toLocaleString()} ${posts === 1 ? 'post' : 'posts'} · ${files.toLocaleString()} Markdown ${files === 1 ? 'file' : 'files'}`)
    this.statsBreakdown.empty()
    const table = this.statsBreakdown.createEl('table', { attr: { 'aria-label': 'File counts by language' } })
    const head = table.createEl('thead').createEl('tr')
    head.createEl('th', { text: 'Files', attr: { scope: 'col' } })
    for (const { key, label } of store.site.languages) head.createEl('th', { text: key, title: label, attr: { scope: 'col' } })
    const body = table.createEl('tbody')
    for (const { label, values } of rows) {
      const row = body.createEl('tr')
      row.createEl('th', { text: label, attr: { scope: 'row' } })
      for (const count of values) row.createEl('td', { text: count.toLocaleString() })
    }
  }

  private update() {
    this.day = today()
    this.renderBar()
    this.updateProblem()
    this.renderSiteSummary()
    this.applyFilter(false)
    this.updateSelects()
  }

  private applyFilter(fromTop: boolean) {
    const { store } = this.plugin
    const { pages: all, collections } = store.content
    const { folder, language, terms: picked, from, to } = this.filter
    this.activity.render(all, this.day, from === to ? from : '')
    const tree = buildCollections(language ? all.filter((p) => p.language === language) : all, collections, language, store.site)
    this.picker.render(tree, folder, all.length)
    this.renderHeader(flatten(tree).find(({ collection }) => collection.folder === folder)?.collection)
    // Every tab counts what it would show with the other filters as they are.
    const now = Date.now()
    const anyStatus = filterPages(all, { ...this.filter, draft: 'all' }, store.site, this.wantsTranslation, now)
    const byStatus = (status: PageFilter['draft']) => (status === 'all' ? anyStatus
      : anyStatus.filter((p) => pageState(p, store.site, now) === (status === 'published' ? 'live' : status)))
    this.results = byStatus(this.filter.draft)
    if (fromTop && this.selected && !this.results.some((page) => page.path === this.selected)) this.select(null)
    // All terms of the collection, so that they don't move around while searching or picking a day.
    const inReach = filterPages(all, { ...EMPTY_FILTER, folder }, store.site, this.wantsTranslation, now)
    const groups = [...new Set([...taxonomiesOf(store.site), ...Object.keys(picked)])].map((name) => {
      const selected = picked[name] ?? []
      const labels = new Map(selected.map((term) => [termKey(term), term]))
      for (const page of inReach) {
        for (const term of page.terms[name] ?? []) {
          const key = termKey(term)
          if (!labels.has(key)) labels.set(key, term)
        }
      }
      const terms = new Map([...labels.values()].map((term) => [term, 0]))
      const within = filterPages(all, { ...this.filter, terms: taxonomyScope(picked, name) }, store.site, this.wantsTranslation, now)
      for (const page of within) {
        const values = page.terms[name]
        const options = values?.length ? values : missingTermLabel(name) ? [''] : []
        for (const key of new Set(options.map(termKey))) {
          const label = labels.get(key) ?? key
          terms.set(label, (terms.get(label) ?? 0) + 1)
        }
      }
      const remaining = resetTaxonomies(picked, name)
      const canReset = Object.entries(picked).some(([group, values]) => values.length && !(group in remaining))
      return { name, terms, picked: selected, canReset }
    })
    this.termLists.render(groups)
    // The column stays for a collection without any, or the page would jump.
    this.hasTerms = groups.some(({ terms }) => terms.size > 0) || all.some((p) => Object.keys(p.terms).length > 0)
    this.arrange()
    for (const [status, { el, count }] of this.tabs) {
      const current = status === this.filter.draft
      const pages = byStatus(status).length
      count.setText(store.ready ? pages.toLocaleString() : '')
      el.setAttribute('aria-pressed', String(current))
      el.toggleClass('is-current', current)
      // Few sites have these.
      el.toggle(current || pages > 0 || (status !== 'scheduled' && status !== 'expired'))
    }
    const filtered = (Object.keys(EMPTY_FILTER) as (keyof PageFilter)[]).some((key) => isSet(this.filter, key))
    const total = `${all.length.toLocaleString()} ${all.length === 1 ? 'page' : 'pages'}`
    this.countEl.setText(!store.ready ? 'Reading pages…' : this.results.length !== all.length ? `${this.results.length.toLocaleString()} of ${total}` : total)
    // The tabs show the same number. This is for screen readers.
    this.countEl.toggleClass('hwb-only-spoken', store.ready)
    this.clearButton.toggle(filtered)

    this.renderActiveFilters()
    this.body.toggle(this.results.length > 0)
    this.body.toggleClass('is-translating', this.filter.missingLanguage !== '')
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
    // From the first row, but without pulling what is above the list back into view.
    this.mainEl.scrollTop = fromTop ? Math.min(scrollTop, this.listStart) : scrollTop
  }

  /** How many filters are on behind their button. */
  private countFilters() {
    const terms = this.columnEl.contains(this.termsEl) ? 0 : Object.values(this.filter.terms).flat().length
    const count = MORE_FILTERS.filter((key) => isSet(this.filter, key)).length + terms
    this.filterButton.setAttribute('aria-label', count ? `Filters (${count} active)` : 'Filters')
    this.filterCount.setText(String(count))
    this.filterCount.toggle(count > 0)
  }

  /** How far down the toolbar starts, also while it sticks to the top. */
  private get listStart() {
    const above = [...this.mainEl.children].slice(0, this.mainEl.indexOf(this.toolbar)) as HTMLElement[]
    return Math.max(...above.map((el) => el.offsetTop + el.offsetHeight))
  }

  /** The page of the collection itself: its description, its languages and how to edit it. */
  private renderHeader(collection: Collection | undefined) {
    this.headerEl.toggle(!!collection)
    keepFocus(this.headerEl, () => {
      this.headerEl.empty()
      if (!collection) return
      const { folder, page } = collection
      const missing = folder.includes('/') ? 'This folder has no page on your site.' : 'Hugo makes a plain page for this folder.'
      const text = this.headerEl.createDiv({ cls: 'hwb-collection-description', text: page ? page.description : missing })
      if (page?.draft) text.createSpan({ cls: 'hwb-badge', text: 'Draft' })
      if (page) {
        if (this.plugin.store.site.languages.length > 1) renderLanguageChips(this.headerEl, this.plugin, page)
        this.headerEl.createEl('button', { text: 'Edit page', attr: { type: 'button', 'data-focus-key': 'edit', 'aria-label': `Edit ${page.path}` } })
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
    const row = this.body.createEl('li', { attr: { 'data-path': page.path } })
    if (page.path === this.selected) row.setAttribute('aria-current', 'true')
    row.addEventListener('click', (evt) => {
      if ((evt.target as HTMLElement).closest('a, button')) return
      this.select(page.path)
    })
    const content = row.createDiv({ cls: 'hwb-post-info' })
    const title = content.createDiv({ cls: 'hwb-title' })
    const link = title.createEl('a', { text: page.title, href: '#', title: page.path, attr: { 'data-focus-key': page.path } })
    const open = (evt: MouseEvent) => {
      evt.preventDefault()
      void openPage(this.app, page.path, evt)
    }
    link.addEventListener('click', open)
    link.addEventListener('keydown', (evt) => this.onRowKey(evt, page))
    link.addEventListener('auxclick', (evt) => { if (evt.button === 1) open(evt) })
    // Moving needs Hugo, to keep the old address working.
    if (ON_COMPUTER) row.addEventListener('contextmenu', (evt) => this.showRowMenu(evt, page))
    renderState(title, page, this.plugin.store.site)
    if (page.error) {
      const label = `Front matter cannot be read: ${page.error}`
      setIcon(title.createSpan({ cls: 'hwb-row-error', attr: { role: 'img', 'aria-label': label } }), 'alert-triangle')
    }
    const metadata = content.createDiv({ cls: 'hwb-post-meta' })
    metadata.createSpan({ cls: 'hwb-date', text: page.date ?? 'No date' })
    const path = contentRelative(page.path, this.plugin.store.site)
    const folder = metadata.createSpan({ cls: 'hwb-folder', title: path })
    if (page.folder) {
      folder.createEl('button', { cls: 'hwb-folder-link', text: page.folder + '/', attr: { type: 'button', 'aria-label': `Show only ${page.folder}`, 'data-focus-key': `${page.path}|folder` } })
        .addEventListener('click', () => this.setFilter({ folder: page.folder }))
    }
    const directory = path.slice(0, path.lastIndexOf('/') + 1)
    const bundle = directory.slice(page.folder ? page.folder.length + 1 : 0)
    if (bundle || !directory) folder.createSpan({ text: bundle || '/' })
    if (page.bundle) this.renderFiles(metadata, page.bundle)
    if (this.plugin.store.site.languages.length > 1) {
      const tools = row.createDiv({ cls: 'hwb-row-tools' })
      renderLanguageChips(tools, this.plugin, page, this.wantsTranslation(page), true)
    }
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
