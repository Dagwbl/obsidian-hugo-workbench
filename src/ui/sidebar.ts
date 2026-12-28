import { ItemView } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import { InsertPanel } from './insert'
import { PostDetails } from './post-details'

export const SIDEBAR_VIEW = 'hugo-workbench-post'

/** What helps while writing: the details of the open post, and shortcodes to insert. */
export class SidebarView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return SIDEBAR_VIEW }
  getDisplayText() { return 'Hugo post' }
  getIcon() { return 'notebook-pen' }

  async onOpen() {
    const { workspace } = this.app
    this.contentEl.addClass('hwb-sidebar')
    const active = () => workspace.getActiveFile()?.path ?? null
    const detailsEl = this.contentEl.createDiv()
    const insertEl = this.contentEl.createDiv()
    const checksEl = this.contentEl.createDiv()
    this.addChild(new InsertPanel(insertEl, this.plugin))
    const details = this.addChild(new PostDetails(detailsEl, this.plugin, active, (page) => insertEl.toggle(page !== null), checksEl))
    this.registerEvent(workspace.on('file-open', () => details.refresh()))
    // A note that opens while this panel has the focus is not always reported as opened.
    this.registerEvent(workspace.on('layout-change', () => { if (active() !== details.shown) details.refresh() }))
    await details.update()
  }
}
