import { debounce, ItemView } from 'obsidian'
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian'
import { previewUrl } from '../hugo/cli'
import type HugoWorkbenchPlugin from '../main'
import { iconButton, messageOf, setButtonIcon } from './util'

export const PREVIEW_VIEW = 'hugo-workbench-preview'

type Content = { url: string } | { message: string; canStart?: boolean }

const STATES = { stopped: 'Stopped', starting: 'Starting…', running: 'Running', failed: 'Failed' }

export class PreviewView extends ItemView {
  private path: string | null = null
  /** Page we already asked Hugo about, so a page without an address is asked about once. */
  private askedFor: string | null = null
  private url: string | null = null
  private frame: HTMLIFrameElement | null = null
  private powerButton!: HTMLButtonElement
  private reloadButton!: HTMLButtonElement
  private browserButton!: HTMLButtonElement
  private followButton!: HTMLButtonElement
  private stateEl!: HTMLElement
  private errorEl!: HTMLElement
  private errorTitle!: HTMLElement
  private errorText!: HTMLElement
  private messageEl!: HTMLElement
  private messageText!: HTMLElement
  private startButton!: HTMLButtonElement
  private stage!: HTMLElement
  private readonly refresh = debounce(() => this.update(), 50)

  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return PREVIEW_VIEW }
  getDisplayText() { return 'Hugo preview' }
  getIcon() { return 'monitor-play' }

  getState() { return { ...super.getState(), path: this.path } }

  async setState(state: unknown, result: ViewStateResult) {
    const path = (state as { path?: unknown } | null)?.path
    if (typeof path === 'string') this.show(path)
    await super.setState(state, result)
  }

  async onOpen() {
    const { contentEl, plugin } = this
    contentEl.empty()
    contentEl.addClass('hwb-preview')

    const bar = contentEl.createDiv({ cls: 'hwb-toolbar', attr: { role: 'group', 'aria-label': 'Preview controls' } })
    this.powerButton = iconButton(bar, 'play', 'Start server', () => void plugin.server.toggle())
    this.reloadButton = iconButton(bar, 'rotate-cw', 'Reload page', () => { if (this.frame && this.url) this.frame.src = this.url })
    this.browserButton = iconButton(bar, 'external-link', 'Open in browser', () => { if (this.url) window.open(this.url) })
    this.followButton = iconButton(bar, 'link', 'Follow the active page', () => this.toggleFollow())
    this.stateEl = bar.createSpan({ cls: 'hwb-server-state', attr: { 'aria-live': 'polite' } })

    this.errorEl = contentEl.createDiv({ cls: 'hwb-build-error', attr: { role: 'alert' } })
    this.errorTitle = this.errorEl.createDiv({ cls: 'hwb-build-error-title' })
    this.errorText = this.errorEl.createEl('pre', { attr: { tabindex: '0' } })

    this.stage = contentEl.createDiv({ cls: 'hwb-stage' })
    this.messageEl = this.stage.createDiv({ cls: 'hwb-empty' })
    this.messageText = this.messageEl.createDiv()
    this.startButton = this.messageEl.createEl('button', { text: 'Start server', cls: 'mod-cta', attr: { type: 'button' } })
    this.startButton.addEventListener('click', () => void plugin.server.start())

    this.registerEvent(this.app.workspace.on('file-open', () => this.follow()))
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { if (this.path === oldPath) this.show(file.path) }))
    this.register(plugin.store.onChange(this.refresh))
    this.register(plugin.server.onChange(this.refresh))
    this.follow()
    this.update()
  }

  async onClose() {
    this.refresh.cancel()
    this.frame = null
  }

  show(path: string) {
    if (this.path !== path) {
      this.path = path
      this.askedFor = null
      this.app.workspace.requestSaveLayout()
    }
    this.refresh()
  }

  private follow() {
    if (!this.plugin.settings.followActive) return
    const file = this.app.workspace.getActiveFile()
    if (file && this.plugin.store.isContent(file.path)) this.show(file.path)
  }

  private toggleFollow() {
    this.plugin.settings.followActive = !this.plugin.settings.followActive
    void this.plugin.saveSettings()
    this.follow()
    this.update()
  }

  private update() {
    const { server, settings } = this.plugin
    const { status, active } = server
    if (active) setButtonIcon(this.powerButton, 'square', 'Stop server')
    else setButtonIcon(this.powerButton, 'play', 'Start server')
    this.followButton.toggleClass('is-active', settings.followActive)
    this.followButton.setAttribute('aria-pressed', String(settings.followActive))
    this.stateEl.setText(STATES[status.state])

    this.errorEl.toggle(!!status.error)
    this.errorTitle.setText(status.state === 'running' ? 'Hugo could not build the site. The preview may be out of date.' : 'The Hugo server is not running.')
    // Setting equal text again would make screen readers repeat it.
    if (this.errorText.textContent !== (status.error ?? '')) this.errorText.setText(status.error ?? '')

    const content = this.content()
    const url = 'url' in content ? content.url : null
    this.reloadButton.disabled = this.browserButton.disabled = !url
    this.messageEl.toggle(!url)
    if (!url) {
      this.frame?.remove()
      this.frame = null
    } else if (!this.frame) {
      // No top navigation: a page must not be able to replace Obsidian itself.
      this.frame = this.stage.createEl('iframe', {
        attr: { src: url, title: 'Hugo preview', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals' },
      })
    } else if (url !== this.url) this.frame.src = url
    this.url = url
    if ('message' in content) {
      this.messageText.setText(content.message)
      this.startButton.toggle(!!content.canStart)
    }
  }

  private content(): Content {
    const { store, server } = this.plugin
    const { state, url } = server.status
    if (state === 'starting') return { message: 'Starting Hugo…' }
    if (state === 'failed') return { message: 'Fix the problem above, then start the server again.', canStart: true }
    if (state === 'stopped' || !url) return { message: 'Start the Hugo server to preview this site.', canStart: true }
    if (!this.path) return { url }
    const page = store.get(this.path)
    if (!page) return { message: store.ready ? `${this.path} is not a page of this site.` : 'Reading pages…' }
    if (page.permalink) {
      try { return { url: previewUrl(page.permalink, store.site.baseUrl, url) } } catch (e) {
        return { message: `The preview address could not be worked out. ${messageOf(e)}` }
      }
    }
    if (this.askedFor !== this.path) {
      this.askedFor = this.path
      void store.refreshList()
    }
    if (store.updating) return { message: 'Asking Hugo for the address of this page…' }
    return { message: store.problem ?? 'Hugo gives this page no address, so there is nothing to preview. Its front matter or the site settings may keep it from being built.' }
  }
}
