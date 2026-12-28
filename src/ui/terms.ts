import { keepFocus, nameArea } from './util'

/** How many terms are shown at first, the ones used most. */
const FEW = 15
/** From this many terms on, finding one by eye takes too long. */
const MANY = 40
const COLLATOR = new Intl.Collator(undefined, { numeric: true })

/** Tags add up. Of categories, series and the like, picking another takes the place of the first. */
export const addsUp = (group: string) => group.toLowerCase() === 'tags'

/** One of the ways a site groups its posts, such as categories, series or tags. */
export interface TermGroup {
  /** As in the site's settings and the front matter. */
  name: string
  /** How often each term is used. */
  terms: Map<string, number>
  picked: string[]
  /** The terms that would still leave something. */
  useful: Set<string>
}

/** The terms of every group, to narrow the list with. */
export class TermLists {
  private readonly lists = new Map<string, TermList>()

  constructor(private readonly el: HTMLElement, private readonly toggle: (group: string, term: string) => void) {}

  /** Groups that no post uses are left out. */
  render(groups: TermGroup[]) {
    const used = groups.filter((group) => group.terms.size > 0)
    used.sort((a, b) => Number(addsUp(a.name)) - Number(addsUp(b.name)))
    for (const [name, list] of this.lists) {
      if (used.some((group) => group.name === name)) continue
      list.el.remove()
      this.lists.delete(name)
    }
    for (const [i, group] of used.entries()) {
      let list = this.lists.get(group.name)
      if (!list) this.lists.set(group.name, list = new TermList(this.el, group.name, (term) => this.toggle(group.name, term)))
      if (this.el.children[i] !== list.el) this.el.insertBefore(list.el, this.el.children[i] ?? null)
      list.render(group)
    }
  }
}

class TermList {
  readonly el: HTMLElement
  private readonly search: HTMLInputElement
  private readonly listEl: HTMLElement
  private signature = ''
  private all = false
  private last: TermGroup | null = null

  constructor(parent: HTMLElement, private readonly name: string, private readonly toggle: (term: string) => void) {
    this.el = parent.createDiv({ cls: 'hwb-terms' })
    this.el.toggleClass('hwb-tags', addsUp(name))
    // Sites have many short tags, and a few categories or series with longer names.
    this.el.toggleClass('is-list', !addsUp(name))
    this.el.toggleClass('is-bounded', /^(categories|series)$/i.test(name))
    const label = name.charAt(0).toUpperCase() + name.slice(1)
    this.el.createDiv({ cls: 'hwb-filter-label', text: label, attr: { 'aria-hidden': 'true' } })
    this.search = this.el.createEl('input', { cls: 'hwb-term-search', type: 'search', placeholder: `Find in ${name}`, attr: { 'aria-label': `Find in ${name}` } })
    this.search.addEventListener('input', () => { if (this.last) this.render(this.last) })
    this.listEl = this.el.createDiv({ cls: 'hwb-term-list', attr: { role: 'group' } })
    nameArea(this.listEl, label)
  }

  render(group: TermGroup) {
    this.last = group
    const { terms, picked, useful } = group
    const sorted = [...terms.keys()].sort((a, b) => COLLATOR.compare(a, b))
    const bounded = this.el.hasClass('is-bounded')
    const expanded = bounded || this.all
    const searchable = expanded && sorted.length >= MANY
    this.search.toggle(searchable)
    const wanted = searchable ? this.search.value.trim().toLowerCase() : ''
    const often = new Set(expanded ? sorted : [...sorted].sort((a, b) => terms.get(b)! - terms.get(a)!).slice(0, FEW))
    const shown = sorted.filter((term) => picked.includes(term) || (often.has(term) && term.toLowerCase().includes(wanted)))
    const signature = JSON.stringify([shown.map((term) => [term, terms.get(term), picked.includes(term), useful.has(term)]), sorted.length, this.all])
    if (signature === this.signature) return
    this.signature = signature
    keepFocus(this.listEl, () => {
      this.listEl.empty()
      for (const term of shown) {
        const on = picked.includes(term)
        const button = this.listEl.createEl('button', { cls: 'hwb-term', attr: { type: 'button', 'aria-pressed': String(on), 'data-focus-key': `term|${term}` } })
        if (bounded) button.title = term
        button.createSpan({ cls: 'hwb-term-name', text: term })
        button.createSpan({ cls: 'hwb-term-count', text: String(terms.get(term)) })
        button.toggleClass('is-on', on)
        button.disabled = !on && !useful.has(term)
        button.addEventListener('click', () => this.toggle(term))
      }
      if (bounded || sorted.length <= FEW) return
      this.listEl.createEl('button', {
        cls: 'hwb-text-button', text: this.all ? `Fewer ${this.name}` : `${sorted.length - shown.length} more`,
        attr: { type: 'button', 'data-focus-key': 'more', 'aria-expanded': String(this.all) },
      }).addEventListener('click', () => {
        this.all = !this.all
        this.render(group)
      })
    })
  }
}
