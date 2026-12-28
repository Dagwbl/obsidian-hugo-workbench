import { setIcon } from 'obsidian'
import { addsUp, compareTaxonomies, resetTaxonomyLabel, termLabel } from '../core/taxonomy-filters'
import { iconButton, keepFocus, nameArea } from './util'

const COLLATOR = new Intl.Collator(undefined, { numeric: true })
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
  private readonly heading: HTMLButtonElement
  private readonly chevron: HTMLElement
  private readonly resetButton: HTMLButtonElement
  private readonly search: HTMLInputElement
  private readonly listEl: HTMLElement
  private readonly limit: number
  private signature = ''
  private all = false
  private last: TermGroup | null = null

  constructor(parent: HTMLElement, private readonly name: string, private readonly toggle: (term: string) => void, reset: () => void) {
    const tags = addsUp(name)
    const bounded = /^(categories|series)$/i.test(name)
    this.limit = bounded ? 6 : 15
    this.el = parent.createDiv({ cls: 'hwb-terms' })
    this.el.toggleClass('hwb-tags', tags)
    this.el.toggleClass('is-list', !tags)
    this.el.toggleClass('is-bounded', bounded)
    const label = name.charAt(0).toUpperCase() + name.slice(1)
    const header = this.el.createDiv({ cls: 'hwb-term-header' })
    const heading = header.createEl('h3')
    this.heading = heading.createEl('button', { cls: 'hwb-term-heading', text: label, type: 'button' })
    this.chevron = this.heading.createSpan({ attr: { 'aria-hidden': 'true' } })
    this.heading.onclick = () => {
      this.all = !this.all
      if (!this.all) this.search.value = ''
      if (this.last) this.render(this.last)
    }
    const resetLabel = resetTaxonomyLabel(name)
    this.resetButton = iconButton(header, 'refresh-cw', resetLabel, () => {
      this.heading.focus({ preventScroll: true })
      reset()
    })
    this.resetButton.title = resetLabel
    this.search = this.el.createEl('input', { cls: 'hwb-term-search', type: 'search', placeholder: `Find in ${name}`, attr: { 'aria-label': `Find in ${name}` } })
    this.search.addEventListener('input', () => { if (this.last) this.render(this.last) })
    this.listEl = this.el.createDiv({ cls: 'hwb-term-list', attr: { role: 'group' } })
    nameArea(this.listEl, label)
  }

  render(group: TermGroup) {
    this.last = group
    const { terms, picked, canReset } = group
    this.resetButton.toggle(isSidebarLevel(this.name) || canReset)
    this.resetButton.disabled = !canReset
    this.heading.setAttribute('aria-expanded', String(this.all))
    this.heading.title = this.all ? `Show fewer ${this.name}` : `Show all ${this.name}`
    const searchable = this.all || terms.size >= 40
    this.search.toggle(searchable)
    const wanted = searchable ? this.search.value.trim().toLowerCase() : ''
    const sorted = [...terms.keys()].filter(Boolean).sort((a, b) => COLLATOR.compare(termLabel(this.name, a), termLabel(this.name, b)))
    const top = new Set([...sorted].sort((a, b) => terms.get(b)! - terms.get(a)!).slice(0, this.limit))
    const shown = sorted.filter((term) => picked.includes(term) ||
      ((this.all || wanted || top.has(term)) && termLabel(this.name, term).toLowerCase().includes(wanted)))
    if (terms.has('') && (!wanted || picked.includes('') || termLabel(this.name, '').toLowerCase().includes(wanted))) shown.push('')
    const signature = JSON.stringify([shown.map((term) => [term, terms.get(term), picked.includes(term)]), this.all])
    if (signature === this.signature) return
    this.signature = signature
    setIcon(this.chevron, this.all ? 'chevron-up' : 'chevron-down')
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
