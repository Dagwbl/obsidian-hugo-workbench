import { ItemView } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import { PostDetails } from './post-details'

export const SIDEBAR_VIEW = 'hugo-workbench-post'

/** The details of the post that is open in the editor. */
export class SidebarView extends ItemView {
  constructor(leaf: WorkspaceLeaf, private readonly plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return SIDEBAR_VIEW }
  getDisplayText() { return 'Hugo post' }
  getIcon() { return 'file-check' }

  async onOpen() {
    const { workspace } = this.app
    const active = () => workspace.getActiveFile()?.path ?? null
    const details = this.addChild(new PostDetails(this.contentEl, this.plugin, active))
    this.registerEvent(workspace.on('file-open', () => details.refresh()))
    // A note that opens while this panel has the focus is not always reported as opened.
    this.registerEvent(workspace.on('layout-change', () => { if (active() !== details.shown) details.refresh() }))
    await details.update()
  }
}
