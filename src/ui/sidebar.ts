import { ItemView } from 'obsidian'
import type { ViewStateResult, WorkspaceLeaf } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import { InsertPanel } from './insert'
import { PostDetails } from './post-details'

export const SIDEBAR_VIEW = 'hugo-workbench-post'

/** What helps while writing: shortcodes to insert, and the details of the open post. */
export class SidebarView extends ItemView {
  private fold!: HTMLDetailsElement

  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return SIDEBAR_VIEW }
  getDisplayText() { return 'Hugo post' }
  getIcon() { return 'file-check' }

  async onOpen() {
    const { workspace } = this.app
    this.contentEl.addClass('hwb-sidebar')
    const insert = this.addChild(new InsertPanel(this.contentEl.createDiv(), this.plugin))
    this.fold = this.contentEl.createEl('details', { cls: 'hwb-fold' })
    const summary = this.fold.createEl('summary')
    summary.createSpan({ text: 'Post details' })
    const news = summary.createSpan({ cls: 'hwb-fold-news' })
    this.fold.addEventListener('toggle', () => void workspace.requestSaveLayout())

    const active = () => workspace.getActiveFile()?.path ?? null
    const details = this.addChild(new PostDetails(this.fold.createDiv(), this.plugin, active, (page, problems) => {
      insert.el.toggle(page !== null)
      news.empty()
      if (page?.draft) news.createSpan({ cls: 'hwb-badge is-draft', text: 'Draft' })
      if (problems) news.createSpan({ cls: 'hwb-fold-problems', text: `${problems} to check` })
    }))
    this.registerEvent(workspace.on('file-open', () => details.refresh()))
    // A note that opens while this panel has the focus is not always reported as opened.
    this.registerEvent(workspace.on('layout-change', () => { if (active() !== details.shown) details.refresh() }))
    await details.update()
  }

  showDetails() { this.fold.open = true }

  getState() { return { ...super.getState(), details: this.fold?.open ?? false } }

  async setState(state: unknown, result: ViewStateResult) {
    if (this.fold && typeof state === 'object' && state && 'details' in state) this.fold.open = state.details === true
    await super.setState(state, result)
  }
}
