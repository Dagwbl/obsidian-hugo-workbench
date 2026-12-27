import { Component, Keymap, MarkdownRenderer } from 'obsidian'
import type { App } from 'obsidian'
import { excerpt } from '../core/excerpt'
import { parseFrontMatter } from '../core/frontmatter'
import type { PageEntry } from '../types'
import { openPage } from './actions'

/** Enough to recognize a post by. Drawing a long one takes a while. */
const LIMIT = 4000

/** The description of a post and how its text starts, to read without opening it. */
export class PostText extends Component {
  private signature = ''
  /** What the text on screen brought along, such as embedded files. */
  private drawn: Component | null = null

  constructor(private readonly el: HTMLElement, private readonly app: App) {
    super()
    el.addClass('hwb-post-text')
    // Obsidian only follows these links in its own views.
    this.registerDomEvent(el, 'click', (evt) => {
      const link = (evt.target as HTMLElement).closest('a.internal-link')
      const target = link?.getAttribute('data-href') ?? link?.getAttribute('href')
      if (!target) return
      evt.preventDefault()
      void this.app.workspace.openLinkText(target, this.path, Keymap.isModEvent(evt))
    })
  }

  private path = ''

  show(page: PageEntry | null, source: string) {
    const { text, more } = excerpt(page ? source.slice(parseFrontMatter(source).bodyStart) : '', LIMIT)
    const signature = JSON.stringify([page?.path, page?.description, text, more])
    // The details are drawn again for every small change.
    if (signature === this.signature) return
    this.signature = signature
    if (this.drawn) this.removeChild(this.drawn)
    this.drawn = null
    this.el.empty()
    this.el.toggle(page !== null)
    if (!page) return
    this.path = page.path
    if (page.description) this.el.createDiv({ cls: 'hwb-post-description', text: page.description })
    if (!text) {
      this.el.createDiv({ cls: 'hwb-hint', text: 'No text yet.' })
      return
    }
    const body = this.el.createDiv({ cls: 'markdown-rendered' })
    this.drawn = this.addChild(new Component())
    void MarkdownRenderer.render(this.app, text, body, page.path, this.drawn).then(() => {
      // Ticking one here would not change the note.
      for (const box of Array.from(body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))) box.disabled = true
    })
    if (more) {
      this.el.createEl('button', { cls: 'hwb-text-button', text: 'Open the post to read on', attr: { type: 'button' } })
        .addEventListener('click', (evt) => void openPage(this.app, page.path, evt))
    }
  }
}
