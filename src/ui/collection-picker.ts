import { setIcon } from 'obsidian'
import { findCollections, flatten } from '../core/collections'
import type { Collection } from '../core/collections'
import { inFolder, MAIN_SECTIONS } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { NewCollectionModal } from './new-collection'
import { keepFocus, labelButton, nameArea } from './util'

/** How many of the collections in this one get a button. The others are in the list. */
const SHOWN = 8

interface Option { folder: string; title: string; count: number | null; depth: number; missing: boolean }

let lists = 0

/** Says which collection is listed below, and switches to another one. */
export class CollectionPicker {
  private readonly pathEl: HTMLElement
  private readonly lineEl: HTMLElement
  private readonly panel: HTMLElement
  private readonly search: HTMLInputElement
  private readonly listEl: HTMLElement
  private readonly listId = `hwb-collections-${++lists}`
  private tree: Collection[] = []
  private selected = ''
  private total = 0
  private signature = ''
  private options: Option[] = []
  /** The option that Enter would pick. */
  private active = 0

  constructor(parent: HTMLElement, private readonly plugin: HugoWorkbenchPlugin, private readonly select: (folder: string) => void) {
    const el = parent.createEl('nav', { cls: 'hwb-picker' })
    nameArea(el, 'Collections')
    this.pathEl = el.createDiv({ cls: 'hwb-path' })
    this.lineEl = el.createDiv({ cls: 'hwb-picker-line' })
    this.panel = el.createDiv({ cls: 'hwb-picker-panel' })
    this.search = this.panel.createEl('input', {
      cls: 'hwb-picker-search', type: 'search', placeholder: 'Find a collection',
      attr: { 'aria-label': 'Find a collection', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': this.listId, 'aria-autocomplete': 'list' },
    })
    this.listEl = this.panel.createDiv({ cls: 'hwb-picker-list', attr: { role: 'listbox', id: this.listId } })
    nameArea(this.listEl, 'Collections')
    labelButton(this.panel, 'folder-plus', 'New collection…', () => {
      const { filter } = plugin.settings
      const parentFolder = this.nodes.some((node) => node.folder === this.selected) ? this.selected : ''
      this.close()
      new NewCollectionModal(plugin, { parent: parentFolder, language: filter.language }).open()
    }, 'hwb-picker-new')
    this.panel.hide()
    this.search.addEventListener('input', () => {
      this.active = 0
      this.renderList()
    })
    this.panel.addEventListener('keydown', (evt) => this.onKey(evt))
    // Clicking or tabbing away closes it.
    el.addEventListener('focusout', (evt) => {
      const to = evt.relatedTarget as Node | null
      if (this.isOpen && !this.panel.contains(to) && !this.nameButton?.contains(to)) this.close()
    })
    // Keeps the focus in the search field, so that the list does not close before the click counts.
    this.listEl.addEventListener('mousedown', (evt) => evt.preventDefault())
  }

  private get isOpen() { return this.panel.isShown() }
  private get nodes(): Collection[] { return flatten(this.tree).map(({ collection }) => collection) }
  private get nameButton(): HTMLElement | null { return this.lineEl.querySelector('.hwb-picker-name') }

  render(tree: Collection[], selected: string, total: number) {
    const { mainSections } = this.plugin.store.site
    // Typing in the search field must not rebuild this each time.
    const signature = JSON.stringify([tree, selected, total, mainSections])
    if (signature === this.signature) return
    this.signature = signature
    this.tree = tree
    // Without main sections, both mean everything.
    this.selected = selected === MAIN_SECTIONS && !mainSections ? '' : selected
    this.total = total
    keepFocus(this.pathEl, () => this.renderPath())
    keepFocus(this.lineEl, () => this.renderLine())
    if (this.isOpen) this.renderList()
  }

  private isMain(node: { folder: string }) { return !!this.plugin.store.site.mainSections?.some((section) => inFolder(node, section)) }

  private titleOf(folder: string) {
    if (folder === MAIN_SECTIONS) return 'Main sections'
    return folder ? this.nodes.find((node) => node.folder === folder)?.title ?? folder : 'All pages'
  }

  /** The way back up. */
  private renderPath() {
    this.pathEl.empty()
    const { selected } = this
    if (!selected || selected === MAIN_SECTIONS) {
      this.pathEl.hide()
      return
    }
    this.pathEl.show()
    const above = this.nodes.filter((node) => node.folder !== selected && inFolder({ folder: selected }, node.folder))
    for (const folder of [this.isMain({ folder: selected }) ? MAIN_SECTIONS : '', ...above.map((node) => node.folder)]) {
      this.pathEl.createEl('button', { text: this.titleOf(folder), attr: { type: 'button', 'data-focus-key': `path|${folder}` } })
        .addEventListener('click', () => this.select(folder))
      this.pathEl.createSpan({ text: '›', attr: { 'aria-hidden': 'true' } })
    }
  }

  private renderLine() {
    const { selected } = this
    this.lineEl.empty()
    const title = this.titleOf(selected)
    const name = this.lineEl.createEl('button', {
      cls: 'hwb-picker-name', text: title,
      attr: { type: 'button', 'data-focus-key': 'picker', 'aria-haspopup': 'listbox', 'aria-expanded': String(this.isOpen), 'aria-label': `${title}, choose another collection` },
    })
    setIcon(name.createSpan({ cls: 'hwb-button-icon', attr: { 'aria-hidden': 'true' } }), 'chevron-down')
    // The focus moves to the search field while pressing, which would close the list just before the click opens it again.
    name.addEventListener('mousedown', (evt) => evt.preventDefault())
    name.addEventListener('click', () => (this.isOpen ? this.close() : this.show()))

    const inside = !selected ? this.tree
      : selected === MAIN_SECTIONS ? this.nodes.filter((node) => this.isMain(node) && !this.isMain({ folder: node.folder.slice(0, Math.max(0, node.folder.lastIndexOf('/'))) }))
      : this.nodes.find((node) => node.folder === selected)?.children ?? []
    for (const { folder, title: text, count } of inside.slice(0, SHOWN)) {
      const button = this.lineEl.createEl('button', { cls: 'hwb-inside', attr: { type: 'button', 'data-focus-key': `inside|${folder}`, title: folder } })
      button.createSpan({ text })
      button.createSpan({ cls: 'hwb-inside-count', text: count.toLocaleString() })
      button.addEventListener('click', () => this.select(folder))
    }
    if (inside.length > SHOWN) {
      this.lineEl.createEl('button', { cls: 'hwb-text-button', text: `${inside.length - SHOWN} more`, attr: { type: 'button', 'data-focus-key': 'inside-more' } })
        .addEventListener('click', () => this.show())
    }
  }

  private show() {
    this.search.value = ''
    this.panel.show()
    this.nameButton?.setAttribute('aria-expanded', 'true')
    this.active = -1
    this.renderList()
    this.search.focus({ preventScroll: true })
  }

  private close(focus = false) {
    this.panel.hide()
    this.nameButton?.setAttribute('aria-expanded', 'false')
    if (focus) this.nameButton?.focus({ preventScroll: true })
  }

  private renderList() {
    const text = this.search.value.trim()
    const found = flatten(text ? findCollections(this.tree, text) : this.tree)
    const all: Option[] = text ? [] : [
      ...(this.plugin.store.site.mainSections ? [{ folder: MAIN_SECTIONS, title: 'Main sections', count: null, depth: 0, missing: false }] : []),
      { folder: '', title: 'All pages', count: this.total, depth: 0, missing: false },
    ]
    this.options = [...all, ...found.map(({ collection: { folder, title, count, missingPage }, depth }) => ({ folder, title, count, depth, missing: missingPage }))]
    // Start from where we are. When searching, from the first real match instead of the folders above it.
    if (this.active < 0) this.active = this.options.findIndex(({ folder }) => folder === this.selected)
    else if (text && this.active === 0) {
      const wanted = text.toLowerCase()
      this.active = this.options.findIndex(({ folder, title }) => [title, folder.slice(folder.lastIndexOf('/') + 1)].some((value) => value.toLowerCase().includes(wanted)))
    }
    this.active = Math.max(0, Math.min(this.active, this.options.length - 1))
    this.listEl.empty()
    this.options.forEach((option, i) => {
      const el = this.listEl.createDiv({ cls: 'hwb-picker-option', attr: { role: 'option', id: `${this.listId}-${i}`, title: option.folder === MAIN_SECTIONS ? '' : option.folder } })
      el.setCssProps({ '--hwb-depth': String(option.depth) })
      if (option.folder === this.selected) el.setAttribute('aria-current', 'true')
      el.createSpan({ cls: 'hwb-picker-label', text: option.title })
      if (option.missing) setIcon(el.createSpan({ cls: 'hwb-picker-missing', attr: { role: 'img', 'aria-label': 'No page of its own' } }), 'alert-triangle')
      if (option.count !== null) el.createSpan({ cls: 'hwb-picker-count', text: option.count.toLocaleString() })
      el.addEventListener('click', () => this.pick(i))
      el.addEventListener('mousemove', () => { if (this.active !== i) this.activate(i) })
    })
    if (!this.options.length) this.listEl.createDiv({ cls: 'hwb-hint hwb-picker-none', text: 'No collection has this name.' })
    this.activate(this.active, true)
  }

  private activate(index: number, scroll = false) {
    this.active = index
    Array.from(this.listEl.children).forEach((el, i) => {
      el.toggleClass('is-active', i === index)
      if (el.getAttribute('role') === 'option') el.setAttribute('aria-selected', String(i === index))
      if (scroll && i === index) el.scrollIntoView({ block: 'nearest' })
    })
    this.search.setAttribute('aria-activedescendant', this.options.length ? `${this.listId}-${index}` : '')
  }

  private pick(index: number) {
    const option = this.options[index]
    if (!option) return
    this.close(true)
    this.select(option.folder)
  }

  private onKey(evt: KeyboardEvent) {
    if (evt.isComposing) return
    if (evt.key === 'Escape') this.close(true)
    else if (evt.target !== this.search) return
    else if (evt.key === 'ArrowDown') this.activate(Math.min(this.active + 1, this.options.length - 1), true)
    else if (evt.key === 'ArrowUp') this.activate(Math.max(this.active - 1, 0), true)
    else if (evt.key === 'Enter') this.pick(this.active)
    else return
    evt.preventDefault()
    evt.stopPropagation()
  }
}
