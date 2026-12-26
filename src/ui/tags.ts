import { keepFocus } from './util'

/** From this many tags on, finding one by eye takes too long. */
const MANY = 40

/** Tags to narrow the list with. Several together leave the posts that have all of them. */
export class TagList {
  private readonly search: HTMLInputElement
  private readonly listEl: HTMLElement
  private signature = ''
  private last: Parameters<TagList['render']> = [[], [], new Set()]

  constructor(private readonly el: HTMLElement, private readonly toggle: (tag: string) => void) {
    el.createDiv({ cls: 'hwb-filter-label', text: 'Tags', attr: { 'aria-hidden': 'true' } })
    this.search = el.createEl('input', { cls: 'hwb-tag-search', type: 'search', placeholder: 'Find a tag', attr: { 'aria-label': 'Find a tag' } })
    this.search.addEventListener('input', () => this.render(...this.last))
    this.listEl = el.createDiv({ cls: 'hwb-tag-list', attr: { role: 'group', 'aria-label': 'Tags' } })
  }

  /** `useful` are the tags that would still leave something. */
  render(tags: string[], picked: string[], useful: Set<string>) {
    this.last = [tags, picked, useful]
    this.el.toggle(tags.length > 0)
    const many = tags.length >= MANY
    this.search.toggle(many)
    const wanted = many ? this.search.value.trim().toLowerCase() : ''
    const shown = tags.filter((tag) => picked.includes(tag) || tag.toLowerCase().includes(wanted))
    const signature = JSON.stringify([shown, picked, shown.filter((tag) => useful.has(tag))])
    if (signature === this.signature) return
    this.signature = signature
    keepFocus(this.listEl, () => {
      this.listEl.empty()
      for (const tag of shown) {
        const on = picked.includes(tag)
        const button = this.listEl.createEl('button', { cls: 'hwb-tag', text: tag, attr: { type: 'button', 'aria-pressed': String(on), 'data-focus-key': `tag|${tag}` } })
        button.toggleClass('is-on', on)
        button.disabled = !on && !useful.has(tag)
        button.addEventListener('click', () => this.toggle(tag))
      }
    })
  }
}
