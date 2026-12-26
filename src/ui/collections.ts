import { Menu, setIcon } from 'obsidian'
import type { View } from 'obsidian'
import { findCollections, flatten } from '../core/collections'
import type { Collection } from '../core/collections'
import { MAIN_SECTIONS } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { openPage } from './actions'
import { MovePostModal } from './move'
import { NewCollectionModal } from './new-collection'
import { NewPostModal } from './new-post'
import { cleanDir, iconButton, keepFocus } from './util'

/** From this many collections on, finding one by eye takes too long. */
const MANY = 25
/** How long a dragged post waits over a closed collection before it opens, in milliseconds. */
const OPEN_DELAY = 600
/** Tells a post of the list from anything else that can be dragged. */
const DRAG_TYPE = 'application/x-hugo-workbench-post'

/** Not in Obsidian's types. */
interface FileExplorer extends View { revealInFolder?: (folder: unknown) => void }

/** The site's folders as a tree beside the list of pages. */
export class CollectionList {
  private readonly search: HTMLInputElement
  private readonly listEl: HTMLElement
  /** For what else belongs in this column. */
  readonly navEl: HTMLElement
  private signature = ''
  private last: Parameters<CollectionList['render']> = [[], '']
  private nodes = new Map<string, Collection>()
  /** What is open now, whether picked or found by searching. */
  private open = new Set<string>()
  /** Closed by hand while searching, although something was found in it. */
  private readonly folded = new Set<string>()
  private dragged: PageEntry | null = null
  private dropRow: HTMLElement | null = null
  private openTimer: number | null = null

  constructor(parent: HTMLElement, private readonly plugin: HugoWorkbenchPlugin, private readonly select: (folder: string) => void) {
    const nav = this.navEl = parent.createEl('nav', { cls: 'hwb-collections', attr: { 'aria-label': 'Collections' } })
    const head = nav.createDiv({ cls: 'hwb-collections-head' })
    head.createSpan({ text: 'Collections' })
    iconButton(head, 'folder-plus', 'New collection', () => new NewCollectionModal(plugin).open())
    this.search = nav.createEl('input', { cls: 'hwb-collection-search', type: 'search', placeholder: 'Find a collection', attr: { 'aria-label': 'Find a collection' } })
    this.search.addEventListener('input', () => {
      this.folded.clear()
      this.render(...this.last)
    })
    this.search.addEventListener('keydown', (evt) => {
      if (evt.key !== 'ArrowDown') return
      evt.preventDefault()
      this.names[0]?.focus()
    })
    this.listEl = nav.createDiv({ cls: 'hwb-collections-list' })
    this.listEl.addEventListener('keydown', (evt) => this.onKey(evt))
    this.listEl.addEventListener('contextmenu', (evt) => this.showMenu(evt))
    this.listEl.addEventListener('dragover', (evt) => this.onDragOver(evt))
    this.listEl.addEventListener('dragleave', (evt) => {
      if (!this.listEl.contains(evt.relatedTarget as Node | null)) this.setDropRow(null)
    })
    this.listEl.addEventListener('drop', (evt) => this.onDrop(evt))
  }

  /** Stops what is still waiting. */
  close() { this.setDropRow(null) }

  render(tree: Collection[], selected: string) {
    this.last = [tree, selected]
    const { site } = this.plugin.store
    const all = flatten(tree)
    this.nodes = new Map(all.map(({ collection }) => [collection.folder, collection]))
    const many = all.length >= MANY
    this.search.toggle(many)
    const text = many ? this.search.value.trim() : ''
    this.open = new Set(this.plugin.settings.openCollections ?? site.mainSections ?? [])
    let shown = tree
    if (text) {
      const found = findCollections(tree, text)
      shown = found.tree
      for (const folder of found.open) if (!this.folded.has(folder)) this.open.add(folder)
    }
    // Typing in the search field must not rebuild the list each time.
    const signature = JSON.stringify([shown, selected, [...this.open], site.mainSections, text])
    if (signature === this.signature) return
    this.signature = signature
    this.setDropRow(null)
    const { scrollTop } = this.listEl
    keepFocus(this.listEl, () => {
      this.listEl.empty()
      const list = this.listEl.createEl('ul')
      if (!text) {
        if (site.mainSections) this.renderPlain(list, MAIN_SECTIONS, 'Main sections', selected === MAIN_SECTIONS)
        this.renderPlain(list, '', 'All pages', selected === '' || (!site.mainSections && selected === MAIN_SECTIONS))
      }
      for (const node of shown) this.renderNode(list, node, selected)
      if (!shown.length && text) this.listEl.createDiv({ cls: 'hwb-hint hwb-collections-none', text: 'No collection has this name.' })
    })
    this.listEl.scrollTop = scrollTop
  }

  private renderPlain(list: HTMLElement, folder: string, title: string, current: boolean) {
    const row = list.createEl('li').createDiv({ cls: 'hwb-collection-row' })
    row.createSpan({ cls: 'hwb-collection-toggle' })
    this.renderName(row, folder, title, current)
  }

  private renderName(row: HTMLElement, folder: string, title: string, current: boolean) {
    row.toggleClass('is-current', current)
    row.dataset.folder = folder
    const button = row.createEl('button', { cls: 'hwb-collection-name', attr: { type: 'button', 'data-focus-key': `collection|${folder}` } })
    button.createSpan({ cls: 'hwb-collection-label', text: title })
    if (current) button.setAttribute('aria-current', 'true')
    button.addEventListener('click', () => this.select(folder))
    return button
  }

  private renderNode(list: HTMLElement, node: Collection, selected: string) {
    const { folder, title, count, children, missingPage } = node
    const item = list.createEl('li')
    const row = item.createDiv({ cls: 'hwb-collection-row' })
    const isOpen = this.open.has(folder)
    if (children.length) {
      const toggle = iconButton(row, isOpen ? 'chevron-down' : 'chevron-right', `${isOpen ? 'Close' : 'Open'} ${title}`, () => this.setOpen([folder], !isOpen))
      toggle.addClass('hwb-collection-toggle')
      toggle.setAttribute('aria-expanded', String(isOpen))
      toggle.dataset.focusKey = `toggle|${folder}`
    } else row.createSpan({ cls: 'hwb-collection-toggle' })

    const button = this.renderName(row, folder, title, folder === selected)
    button.title = folder
    if (missingPage) setIcon(button.createSpan({ cls: 'hwb-collection-missing', attr: { role: 'img', 'aria-label': 'No page of its own' } }), 'alert-triangle')
    button.createSpan({ cls: 'hwb-collection-count', text: count.toLocaleString() })
    if (!isOpen || !children.length) return
    const inner = item.createEl('ul')
    for (const child of children) this.renderNode(inner, child, selected)
  }

  private setOpen(folders: string[], open: boolean) {
    const { settings, store } = this.plugin
    const now = new Set(settings.openCollections ?? store.site.mainSections ?? [])
    for (const folder of folders) {
      if (open) {
        now.add(folder)
        this.folded.delete(folder)
      } else {
        now.delete(folder)
        this.folded.add(folder)
      }
    }
    settings.openCollections = [...now]
    void this.plugin.saveSettings()
    this.render(...this.last)
  }

  private get names(): HTMLElement[] { return this.listEl.findAll('.hwb-collection-name') }

  /** The row an event is about, and its folder. */
  private rowAt(evt: Event): { row: HTMLElement; folder: string } | null {
    const row = (evt.target as Element).closest<HTMLElement>('.hwb-collection-row')
    return row ? { row, folder: row.dataset.folder ?? '' } : null
  }

  /** The arrow keys work as in the file explorer. */
  private onKey(evt: KeyboardEvent) {
    const at = this.rowAt(evt)
    if (!at || evt.ctrlKey || evt.metaKey || evt.altKey || evt.shiftKey) return
    const { names } = this
    const index = names.findIndex((el) => at.row.contains(el))
    const { folder } = at
    const node = this.nodes.get(folder)
    const isOpen = this.open.has(folder)
    const rtl = getComputedStyle(this.listEl).direction === 'rtl'
    const [closer, opener] = rtl ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight']
    if (evt.key === 'ArrowDown') names[index + 1]?.focus()
    else if (evt.key === 'ArrowUp') names[index - 1]?.focus()
    else if (evt.key === 'Home') names[0]?.focus()
    else if (evt.key === 'End') names.at(-1)?.focus()
    else if (evt.key === opener) {
      if (!node?.children.length) return
      if (isOpen) names[index + 1]?.focus()
      else this.setOpen([folder], true)
    } else if (evt.key === closer) {
      if (isOpen && node?.children.length) this.setOpen([folder], false)
      else {
        const parent = folder.slice(0, Math.max(0, folder.lastIndexOf('/')))
        if (parent) names.find((el) => el.dataset.focusKey === `collection|${parent}`)?.focus()
      }
    } else return
    evt.preventDefault()
  }

  private showMenu(evt: MouseEvent) {
    const at = this.rowAt(evt)
    if (!at) return
    evt.preventDefault()
    const { app, settings } = this.plugin
    const { folder } = at
    const node = this.nodes.get(folder)
    const menu = new Menu()
    if (node) {
      const { page } = node
      const { language } = settings.filter
      menu.addItem((item) => item.setTitle('New post here').setIcon('plus').onClick(() => new NewPostModal(this.plugin, { folder, language }).open()))
      menu.addItem((item) => item.setTitle('New collection in here').setIcon('folder-plus').onClick(() => new NewCollectionModal(this.plugin, { parent: folder, language }).open()))
      menu.addSeparator()
      if (page) menu.addItem((item) => item.setTitle('Edit its page').setIcon('pencil').onClick((e) => void openPage(app, page.path, e)))
      else menu.addItem((item) => item.setTitle('Create its page…').setIcon('file-plus').onClick(() => new NewCollectionModal(this.plugin, { folder, language }).open()))
      const reveal = this.revealer(folder)
      if (reveal) menu.addItem((item) => item.setTitle('Show in file explorer').setIcon('folder-open').onClick(reveal))
      menu.addSeparator()
    }
    const parents = (node ? flatten([node]) : flatten(this.last[0])).flatMap(({ collection }) => (collection.children.length ? collection.folder : []))
    if (parents.length) {
      menu.addItem((item) => item.setTitle(node ? 'Open everything in it' : 'Open all').setIcon('chevrons-up-down').onClick(() => this.setOpen(parents, true)))
      menu.addItem((item) => item.setTitle(node ? 'Close everything in it' : 'Close all').setIcon('chevrons-down-up').onClick(() => this.setOpen(parents, false)))
    } else if (!node) return
    menu.showAtMouseEvent(evt)
  }

  /** How to show a folder in the file explorer, or null when there is no such folder or explorer. */
  private revealer(folder: string): (() => void) | null {
    const { app: { vault, workspace }, store } = this.plugin
    const dirs = [store.site.contentDir, ...store.site.languages.map((l) => l.contentDir)].map(cleanDir)
    const target = dirs.flatMap((dir) => vault.getFolderByPath([dir, folder].filter(Boolean).join('/')) ?? [])[0]
    const leaf = workspace.getLeavesOfType('file-explorer')[0]
    if (!target || !leaf) return null
    return () => void workspace.revealLeaf(leaf).then(() => (leaf.view as FileExplorer).revealInFolder?.(target))
  }

  /** Lets a row of the list of posts be dropped on a collection. */
  makeDraggable(row: HTMLElement, page: PageEntry) {
    row.draggable = true
    row.addEventListener('dragstart', (evt) => {
      if (!evt.dataTransfer) return
      this.dragged = page
      // Otherwise the link in the row would be dropped as text in a note.
      evt.dataTransfer.clearData()
      evt.dataTransfer.setData(DRAG_TYPE, page.path)
      evt.dataTransfer.effectAllowed = 'move'
    })
  }

  private onDragOver(evt: DragEvent) {
    const at = this.rowAt(evt)
    const node = at && this.nodes.get(at.folder)
    if (!node || !this.dragged || !evt.dataTransfer?.types.includes(DRAG_TYPE)) return this.setDropRow(null)
    this.setDropRow(at.row, node)
    if (node.folder === this.dragged.folder) return
    evt.preventDefault()
    evt.dataTransfer.dropEffect = 'move'
  }

  private setDropRow(row: HTMLElement | null, node?: Collection) {
    if (row === this.dropRow) return
    if (this.openTimer !== null) window.clearTimeout(this.openTimer)
    this.openTimer = null
    this.dropRow?.removeClass('is-drop')
    this.dropRow = row
    if (!row || !node) return
    row.toggleClass('is-drop', node.folder !== this.dragged?.folder)
    if (node.children.length && !this.open.has(node.folder)) this.openTimer = window.setTimeout(() => this.setOpen([node.folder], true), OPEN_DELAY)
  }

  private onDrop(evt: DragEvent) {
    const page = this.dragged
    const folder = this.rowAt(evt)?.folder
    this.setDropRow(null)
    if (!page || !folder || !this.nodes.has(folder) || folder === page.folder || !evt.dataTransfer?.types.includes(DRAG_TYPE)) return
    evt.preventDefault()
    this.dragged = null
    // Shows the new address and asks before anything moves.
    new MovePostModal(this.plugin, page, folder).open()
  }
}
