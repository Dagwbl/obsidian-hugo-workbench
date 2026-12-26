import { setIcon } from 'obsidian'
import type { Collection } from '../core/collections'
import { MAIN_SECTIONS } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { NewCollectionModal } from './new-collection'
import { iconButton, keepFocus } from './util'

/** The site's folders as a tree beside the list of pages. */
export class CollectionList {
  private readonly listEl: HTMLElement
  /** For what else belongs in this column. */
  readonly navEl: HTMLElement
  private signature = ''

  constructor(parent: HTMLElement, private readonly plugin: HugoWorkbenchPlugin, private readonly select: (folder: string) => void) {
    const nav = this.navEl = parent.createEl('nav', { cls: 'hwb-collections', attr: { 'aria-label': 'Collections' } })
    const head = nav.createDiv({ cls: 'hwb-collections-head' })
    head.createSpan({ text: 'Collections' })
    iconButton(head, 'folder-plus', 'New collection', () => new NewCollectionModal(plugin).open())
    this.listEl = nav.createDiv({ cls: 'hwb-collections-list' })
  }

  render(tree: Collection[], selected: string) {
    const { site } = this.plugin.store
    const open = new Set(this.plugin.settings.openCollections ?? site.mainSections ?? [])
    // Typing in the search field must not rebuild the list each time.
    const signature = JSON.stringify([tree, selected, [...open], site.mainSections])
    if (signature === this.signature) return
    this.signature = signature
    const { scrollTop } = this.listEl
    keepFocus(this.listEl, () => {
      this.listEl.empty()
      const list = this.listEl.createEl('ul')
      if (site.mainSections) this.renderPlain(list, MAIN_SECTIONS, 'Main sections', selected === MAIN_SECTIONS)
      this.renderPlain(list, '', 'All pages', selected === '' || (!site.mainSections && selected === MAIN_SECTIONS))
      for (const node of tree) this.renderNode(list, node, selected, open)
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
    const button = row.createEl('button', { cls: 'hwb-collection-name', attr: { type: 'button', 'data-focus-key': `collection|${folder}` } })
    button.createSpan({ cls: 'hwb-collection-label', text: title })
    if (current) button.setAttribute('aria-current', 'true')
    button.addEventListener('click', () => this.select(folder))
    return button
  }

  private renderNode(list: HTMLElement, node: Collection, selected: string, open: Set<string>) {
    const { folder, title, count, children, missingPage } = node
    const item = list.createEl('li')
    const row = item.createDiv({ cls: 'hwb-collection-row' })
    const isOpen = open.has(folder)
    if (children.length) {
      const toggle = iconButton(row, isOpen ? 'chevron-down' : 'chevron-right', `${isOpen ? 'Close' : 'Open'} ${title}`, () => {
        if (isOpen) open.delete(folder)
        else open.add(folder)
        this.plugin.settings.openCollections = [...open]
        void this.plugin.saveSettings()
        this.plugin.store.emit()
      })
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
    for (const child of children) this.renderNode(inner, child, selected, open)
  }
}
