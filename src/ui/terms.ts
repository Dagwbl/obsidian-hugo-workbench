import { addsUp, compareTaxonomies, resetTaxonomyLabel, termLabel, visibleTerms } from '../core/taxonomy-filters'
import { iconButton, keepFocus, nameArea, setButtonIcon } from './util'

const isSidebarLevel = (name: string) => /^(categories|series|tags)$/i.test(name)

/** Available terms and their counts at one level of the sidebar. */
export interface TermGroup {
  name: string
  terms: Map<string, number>
  picked: string[]
  canReset: boolean
}

export class TermLists {
  private readonly lists = new Map<string, TermList>()

  constructor(private readonly el: HTMLElement, private readonly toggle: (group: string, term: string) => void,
    private readonly reset: (group: string) => void) {}

  render(groups: TermGroup[]) {
    const used = groups.filter((group) => isSidebarLevel(group.name) || group.terms.size || group.canReset)
    used.sort((a, b) => compareTaxonomies(a.name, b.name))
    for (const [name, list] of this.lists) {
      if (used.some((group) => group.name === name)) continue
      list.el.remove()
      this.lists.delete(name)
    }
    for (const [i, group] of used.entries()) {
      let list = this.lists.get(group.name)
      if (!list) {
        list = new TermList(this.el, group.name, (term) => this.toggle(group.name, term), () => this.reset(group.name))
        this.lists.set(group.name, list)
      }
      if (this.el.children[i] !== list.el) this.el.insertBefore(list.el, this.el.children[i] ?? null)
      list.render(group)
    }
  }
}

class TermList {
  readonly el: HTMLElement
  private readonly actionButton: HTMLButtonElement
  private readonly search: HTMLInputElement
  private readonly listEl: HTMLElement
  private signature = ''
  private last: TermGroup | null = null

  constructor(parent: HTMLElement, private readonly name: string, private readonly toggle: (term: string) => void, reset: () => void) {
    const tags = addsUp(name)
    this.el = parent.createDiv({ cls: 'hwb-terms' })
    this.el.toggleClass('hwb-tags', tags)
    this.el.toggleClass('is-list', !tags)
    const label = name.charAt(0).toUpperCase() + name.slice(1)
    const field = this.el.createDiv({ cls: 'hwb-term-field' })
    const searchLabel = `Search ${name}`
    const searchButton = field.createEl('button', {
      cls: 'hwb-term-search-button', type: 'button', text: label, attr: { 'aria-label': searchLabel },
    })
    const openSearch = () => {
      searchButton.toggle(false)
      this.search.toggle(true)
      this.search.focus()
    }
    searchButton.onclick = openSearch
    searchButton.title = searchLabel
    this.search = field.createEl('input', {
      cls: 'hwb-term-search', type: 'search', placeholder: `${searchLabel}…`, attr: { 'aria-label': searchLabel },
    })
    const closeSearch = () => {
      searchButton.toggle(true)
      this.search.toggle(false)
    }
    closeSearch()
    this.search.onblur = () => {
      if (!this.search.value) closeSearch()
    }
    this.search.oninput = () => this.updateSearch()
    this.search.onkeydown = (event) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      this.search.value = ''
      closeSearch()
      searchButton.focus({ preventScroll: true })
      this.updateSearch()
    }
    this.actionButton = iconButton(field, 'search', searchLabel, () => {
      if (!this.hasSearchOrFilters()) {
        openSearch()
        return
      }
      this.search.value = ''
      closeSearch()
      searchButton.focus({ preventScroll: true })
      this.listEl.scrollTop = 0
      if (this.last?.canReset) reset()
      else this.updateSearch()
    })
    this.listEl = this.el.createDiv({ cls: 'hwb-term-list', attr: { role: 'group' } })
    nameArea(this.listEl, label)
  }

  private updateSearch() {
    this.listEl.scrollTop = 0
    if (this.last) this.render(this.last)
  }

  private hasSearchOrFilters() {
    return Boolean(this.last?.canReset || this.search.value)
  }

  render(group: TermGroup) {
    this.last = group
    const { terms, picked, canReset } = group
    const canClear = this.hasSearchOrFilters()
    const actionLabel = canReset ? resetTaxonomyLabel(this.name)
      : canClear ? `Clear ${this.name} search` : `Search ${this.name}`
    setButtonIcon(this.actionButton, canClear ? 'refresh-cw' : 'search', actionLabel)
    this.actionButton.title = actionLabel
    this.actionButton.tabIndex = canClear ? 0 : -1
    const wanted = this.search.value.trim()
    const shown = visibleTerms(this.name, terms, picked, wanted)
    const signature = JSON.stringify([shown.map((term) => [term, terms.get(term), picked.includes(term)]), !!wanted])
    if (signature === this.signature) return
    this.signature = signature
    keepFocus(this.listEl, () => {
      this.listEl.empty()
      for (const term of shown) {
        const on = picked.includes(term)
        const count = terms.get(term) ?? 0
        const label = termLabel(this.name, term)
        const title = term ? label : `Posts without ${this.name}`
        const button = this.listEl.createEl('button', { cls: 'hwb-term', title,
          attr: { type: 'button', 'aria-pressed': String(on), 'data-focus-key': `term|${term}` } })
        button.createSpan({ cls: 'hwb-term-name', text: label })
        button.createSpan({ cls: 'hwb-term-count', text: count.toLocaleString() })
        button.toggleClass('is-on', on)
        button.toggleClass('has-zero', count === 0)
        button.onclick = () => this.toggle(term)
      }
      if (!shown.length) this.listEl.createSpan({ cls: 'hwb-hint', text: wanted ? 'No matching terms' : 'No terms in this view' })
    })
  }
}
