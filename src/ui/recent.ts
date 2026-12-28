import { Component, debounce, setIcon } from 'obsidian'
import { recentPosts } from '../core/recent'
import type { EditedPost } from '../core/recent'
import type HugoWorkbenchPlugin from '../main'
import { openPage } from './actions'
import { dateOf, keepFocus } from './util'

/** Keep the recent list compact. The full localized time remains available on hover. */
function shortAge(minutes: number) {
  if (minutes < 0) return null
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`
  if (minutes < 10080) return `${Math.floor(minutes / 1440)}d`
  return null
}

/** Local shortcuts to the writing itself, independent of the collection and list filters. */
export class RecentWriting extends Component {
  private readonly draft
  private readonly recent
  private signature = ''
  private readonly refresh = debounce(() => this.update(), 150, true)

  constructor(private readonly el: HTMLElement, private readonly plugin: HugoWorkbenchPlugin) {
    super()
    this.draft = this.section('Continue', 'draft')
    this.recent = this.section('Recent', 'recent')
  }

  onload() {
    const { app, store } = this.plugin
    this.register(store.onChange(this.refresh))
    // Body-only changes deliberately do not trigger a full page-list refresh.
    this.registerEvent(app.vault.on('modify', (file) => { if (store.isContent(file.path)) this.refresh() }))
    this.registerInterval(window.setInterval(() => this.updateTimes(), 60000))
    this.update()
  }

  onunload() { this.refresh.cancel() }

  private section(title: string, id: string) {
    const section = this.el.createEl('details', { cls: 'hwb-writing-section' })
    const key = `hugo-workbench-home-${id}-closed`
    section.open = !this.plugin.app.loadLocalStorage(key)
    section.createEl('summary', { text: title })
    section.ontoggle = () => this.plugin.app.saveLocalStorage(key, !section.open)
    return { section, list: section.createDiv() }
  }

  private update() {
    const { store, app } = this.plugin
    const { draft, recent } = recentPosts(store.content.pages, (path) => app.vault.getFileByPath(path)?.stat.mtime)
    const signature = JSON.stringify([draft, recent, store.site.languages.length])
    if (this.signature === signature) return
    this.signature = signature
    this.el.toggle(!!draft || recent.length > 0)
    this.draft.section.toggle(!!draft)
    this.recent.section.toggle(recent.length > 0)
    keepFocus(this.el, () => {
      this.draft.list.empty()
      this.recent.list.empty()
      if (draft) this.link(this.draft.list, draft, true)
      for (const item of recent) this.link(this.recent.list, item, false)
    })
    this.updateTimes()
  }

  private link(parent: HTMLElement, { page, modified }: EditedPost, resume: boolean) {
    const link = parent.createEl('a', { cls: 'hwb-writing-link', href: '#', title: page.path,
      attr: { 'data-focus-key': page.path } })
    link.toggleClass('is-resume', resume)
    if (resume) setIcon(link.createSpan({ cls: 'hwb-writing-icon' }), 'pen-line')
    const copy = link.createSpan({ cls: 'hwb-writing-copy' })
    copy.createSpan({ cls: 'hwb-writing-title', text: page.title })
    if (resume && page.description) copy.createSpan({ cls: 'hwb-writing-description', text: page.description })
    const meta = resume ? copy.createSpan({ cls: 'hwb-writing-meta' }) : link
    if (resume && page.folder) meta.createSpan({ text: page.folder })
    if (this.plugin.store.site.languages.length > 1) meta.createSpan({ text: page.language, cls: 'hwb-writing-lang' })
    if (!resume && page.draft && !page.error) meta.createSpan({ cls: 'hwb-badge is-draft', text: 'Draft' })
    meta.createEl('time', { attr: { datetime: new Date(modified).toISOString(), title: dateOf(modified).format('LLL') } })
    const open = (evt: MouseEvent) => {
      evt.preventDefault()
      void openPage(this.plugin.app, page.path, evt, resume)
    }
    link.onclick = open
    link.onauxclick = (evt) => { if (evt.button === 1) open(evt) }
  }

  private updateTimes() {
    const now = dateOf()
    for (const time of this.el.querySelectorAll('time')) {
      const date = dateOf(time.dateTime)
      const relative = date.from(now)
      time.setAttribute('aria-label', relative)
      time.setText(this.recent.list.contains(time) ? shortAge(now.diff(date, 'minutes')) ?? date.format('MMM D') : relative)
    }
  }
}
