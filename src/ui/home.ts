import { debounce, ItemView, moment } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import { activityWeeks, withoutTranslations } from '../core/activity'
import { buildCollections } from '../core/collections'
import { filterPages, MAIN_SECTIONS } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { PageEntry, PageFilter } from '../types'
import { openPage } from './actions'
import { renderLanguageChips, renderProblem } from './chips'
import { NewPostModal } from './new-post'
import { AddEntryModal, startPost } from './post-type'
import { PublishModal } from './publish'
import { EMPTY_FILTER } from './settings'
import { formatDay, iconButton, keepFocus, labelButton } from './util'

export const HOME_VIEW = 'hugo-workbench-home'
const ROWS = 8

/** Where the day starts: new posts, open drafts, recent posts and how it has been going. */
export class HomeView extends ItemView {
  private readonly refresh = debounce(() => this.render(), 100)

  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return HOME_VIEW }
  getDisplayText() { return 'Hugo home' }
  getIcon() { return 'house' }

  async onOpen() {
    this.contentEl.addClass('hwb-home')
    this.register(this.plugin.store.onChange(this.refresh))
    this.render()
    // Tomorrow's first look should not show yesterday.
    this.registerInterval(window.setInterval(() => { if (this.day !== formatDay(undefined, 'YYYY-MM-DD')) this.render() }, 60000))
  }

  async onClose() { this.refresh.cancel() }

  private day = ''

  private render() {
    this.day = formatDay(undefined, 'YYYY-MM-DD')
    const { scrollTop } = this.contentEl
    keepFocus(this.contentEl, () => {
      this.contentEl.empty()
      this.renderHeader()
      const { store } = this.plugin
      if (store.problem) renderProblem(this.contentEl, this.plugin)
      if (!store.ready) {
        this.contentEl.createDiv({ cls: 'hwb-empty', text: 'Reading pages…' })
        return
      }
      const lists = this.contentEl.createDiv({ cls: 'hwb-home-lists' })
      const waiting = lists.createDiv()
      this.renderList(waiting, 'Drafts', { draft: 'draft' }, 'No drafts.')
      this.renderList(waiting, 'Scheduled', { draft: 'scheduled' }, '')
      this.renderList(lists, 'Recent posts', { draft: 'published' }, 'Nothing published yet.')
      this.renderActivity()
      this.renderCollections()
    })
    this.contentEl.scrollTop = scrollTop
  }

  private button(parent: HTMLElement, text: string, key: string, onClick: () => void, cls = '') {
    const button = parent.createEl('button', { text, cls, attr: { type: 'button', 'data-focus-key': key } })
    button.addEventListener('click', onClick)
    return button
  }

  private renderHeader() {
    const { plugin } = this
    const { postTypes } = plugin.settings
    const bar = this.contentEl.createDiv({ cls: 'hwb-home-bar' })
    const create = bar.createDiv({ cls: 'hwb-home-new' })
    for (const type of postTypes) {
      // Opening a page and adding to it belong together.
      const pair = create.createDiv({ cls: 'hwb-button-pair' })
      this.button(pair, [type.icon, type.name].filter(Boolean).join(' '), `new|${type.id}`, () => startPost(plugin, type))
        .setAttribute('aria-label', type.askTitle ? `New ${type.name}` : `Open or create ${type.name}`)
      if (type.entry) iconButton(pair, 'plus', `Add to ${type.name}`, () => new AddEntryModal(plugin, type).open()).dataset.focusKey = `add|${type.id}`
    }
    if (!postTypes.length) labelButton(create, 'plus', 'New post', () => new NewPostModal(plugin).open(), 'mod-cta').dataset.focusKey = 'new'

    const actions = bar.createDiv({ cls: 'hwb-actions' })
    labelButton(actions, 'newspaper', 'Dashboard', () => void plugin.openDashboard()).dataset.focusKey = 'dashboard'
    if (ON_COMPUTER) {
      labelButton(actions, 'monitor-play', 'Preview', () => void plugin.openPreview()).dataset.focusKey = 'preview'
      labelButton(actions, 'upload', 'Publish…', () => new PublishModal(plugin).open()).dataset.focusKey = 'publish'
    }
    iconButton(actions, 'settings', 'Open settings', () => plugin.openSettings()).dataset.focusKey = 'open-settings'
  }

  private renderList(parent: HTMLElement, name: string, change: Partial<PageFilter>, empty: string) {
    const { store } = this.plugin
    const filter = { folder: store.site.mainSections ? MAIN_SECTIONS : '', ...change }
    const pages = withoutTranslations(filterPages(store.content.pages, { ...EMPTY_FILTER, ...filter }, store.site))
    if (!pages.length && !empty) return
    const section = parent.createEl('section', { cls: 'hwb-home-section' })
    const head = section.createDiv({ cls: 'hwb-home-head' })
    head.createEl('h6', { text: name })
    if (pages.length > ROWS) {
      this.button(head, `Show all ${pages.length.toLocaleString()}`, `all|${name}`, () => void this.plugin.openDashboard(filter), 'hwb-text-button')
    }
    if (!pages.length) section.createDiv({ cls: 'hwb-hint', text: empty })
    const list = section.createEl('ul')
    for (const page of pages.slice(0, ROWS)) this.renderPage(list, page)
  }

  private renderPage(list: HTMLElement, page: PageEntry) {
    const row = list.createEl('li')
    const link = row.createEl('a', { text: page.title, href: '#', title: page.path, attr: { 'data-focus-key': `page|${page.path}` } })
    const open = (evt: MouseEvent) => {
      evt.preventDefault()
      void openPage(this.app, page.path, evt)
    }
    link.addEventListener('click', open)
    link.addEventListener('auxclick', (evt) => { if (evt.button === 1) open(evt) })
    // One language on every row says nothing.
    if (Object.keys(this.plugin.store.statusOf(page).existing).length > 1) renderLanguageChips(row, this.plugin, page, false)
    row.createSpan({ cls: 'hwb-home-date', text: page.date ?? 'No date' })
  }

  private renderActivity() {
    const { store } = this.plugin
    const weeks = activityWeeks(store.content.pages, this.day, moment.localeData().firstDayOfWeek())
    const days = weeks.flat().filter((d) => d !== null)
    const total = days.reduce((sum, d) => sum + d.count, 0)
    const active = days.filter((d) => d.count).length
    const summary = `${total.toLocaleString()} ${total === 1 ? 'post' : 'posts'} on ${active} ${active === 1 ? 'day' : 'days'} in the past year`

    const section = this.contentEl.createEl('section', { cls: 'hwb-home-section' })
    const head = section.createDiv({ cls: 'hwb-home-head' })
    head.createEl('h6', { text: 'Activity' })
    head.createSpan({ cls: 'hwb-hint', text: summary })
    const chart = section.createDiv({ cls: 'hwb-activity', attr: { role: 'img', 'aria-label': `${summary}. The dashboard lists posts by date.` } })
    let month = ''
    weeks.forEach((week, i) => {
      const column = chart.createDiv({ cls: 'hwb-activity-week' })
      const first = week.find((d) => d !== null)
      const label = first?.date.slice(0, 7) ?? ''
      const text = column.createDiv({ cls: 'hwb-activity-month' })
      // A label needs the width of about three weeks.
      if (label !== month && i < weeks.length - 2 && (i === 0 ? weeks[3]?.[0]?.date.slice(0, 7) === label : true)) text.setText(formatDay(first?.date, 'MMM'))
      month = label
      for (const day of week) {
        const cell = column.createDiv({ cls: 'hwb-activity-day' })
        if (!day) {
          cell.addClass('is-future')
          continue
        }
        cell.dataset.level = String(day.level)
        cell.setAttribute('aria-label', `${day.date}: ${day.count} ${day.count === 1 ? 'post' : 'posts'}`)
        if (day.count) cell.addEventListener('click', () => void this.plugin.openDashboard({ folder: '', from: day.date, to: day.date }))
      }
    })
    // Today matters most when there is no room for the whole year.
    chart.scrollLeft = chart.scrollWidth
    const legend = section.createDiv({ cls: 'hwb-activity-legend hwb-hint', attr: { 'aria-hidden': 'true' } })
    legend.createSpan({ text: 'Fewer' })
    for (const [level, label] of ['0', '1', '2', '3–4', '5 or more'].entries()) {
      const cell = legend.createDiv({ cls: 'hwb-activity-day', attr: { 'aria-label': `${label} a day` } })
      cell.dataset.level = String(level)
    }
    legend.createSpan({ text: 'More' })
  }

  private renderCollections() {
    const { store } = this.plugin
    const pages = withoutTranslations(store.content.pages)
    const tree = buildCollections(pages, store.content.collections, '', store.site)
    if (!tree.length) return
    const section = this.contentEl.createEl('section', { cls: 'hwb-home-section' })
    section.createDiv({ cls: 'hwb-home-head' }).createEl('h6', { text: 'Collections' })
    const list = section.createDiv({ cls: 'hwb-home-new' })
    for (const { folder, title, count } of tree) {
      this.button(list, `${title} · ${count.toLocaleString()}`, `collection|${folder}`, () => void this.plugin.openDashboard({ folder }))
    }
  }
}
