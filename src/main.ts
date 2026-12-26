import { Plugin } from 'obsidian'
import { DASHBOARD_VIEW, DashboardView } from './ui/dashboard'
import { MovePostModal } from './ui/move'
import { NewCollectionModal } from './ui/new-collection'
import { NewPostModal } from './ui/new-post'
import { PREVIEW_VIEW, PreviewView } from './ui/preview'
import { PublishModal } from './ui/publish'
import { ServerHost } from './ui/server-host'
import { mergeSettings, WorkbenchSettingTab } from './ui/settings'
import type { WorkbenchSettings } from './ui/settings'
import { SIDEBAR_VIEW, SidebarView } from './ui/sidebar'
import { PageStore } from './ui/store'

export default class HugoWorkbenchPlugin extends Plugin {
  declare settings: WorkbenchSettings
  store!: PageStore
  server!: ServerHost
  /** One publish at a time, even when its window is closed. */
  publishing = false

  async onload() {
    this.settings = mergeSettings(await this.loadData() as Partial<WorkbenchSettings> | null)
    this.store = this.addChild(new PageStore(this))
    this.server = new ServerHost(this)
    this.register(() => this.server.close())
    this.registerEvent(this.app.workspace.on('quit', () => this.server.kill()))
    // Obsidian does not promise the quit event, for example when the window reloads.
    this.registerDomEvent(window, 'beforeunload', () => this.server.kill())

    this.registerView(DASHBOARD_VIEW, (leaf) => new DashboardView(leaf, this))
    this.registerView(SIDEBAR_VIEW, (leaf) => new SidebarView(leaf, this))
    this.registerView(PREVIEW_VIEW, (leaf) => new PreviewView(leaf, this))
    this.addSettingTab(new WorkbenchSettingTab(this))

    this.addRibbonIcon('newspaper', 'Open Hugo dashboard', () => void this.openDashboard())
    this.addCommand({ id: 'open-dashboard', name: 'Open dashboard', callback: () => void this.openDashboard() })
    this.addCommand({ id: 'open-post-details', name: 'Open post details', callback: () => void this.openSidebar() })
    this.addCommand({ id: 'new-post', name: 'New post', callback: () => new NewPostModal(this).open() })
    this.addCommand({ id: 'new-collection', name: 'New collection', callback: () => new NewCollectionModal(this).open() })
    this.addCommand({
      id: 'move-post', name: 'Move post to another collection',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile()
        const page = file && this.store.content.pages.find((p) => p.path === file.path)
        if (page && !checking) new MovePostModal(this, page).open()
        return !!page
      },
    })
    this.addCommand({ id: 'open-preview', name: 'Open preview', callback: () => void this.openPreview() })
    this.addCommand({ id: 'publish', name: 'Publish changes', callback: () => new PublishModal(this).open() })
    this.addCommand({ id: 'toggle-server', name: 'Start or stop server', callback: () => void this.server.toggle() })
    this.addCommand({ id: 'refresh', name: 'Refresh pages', callback: () => void this.store.reload() })

    this.app.workspace.onLayoutReady(() => this.store.start())
  }

  saveSettings() { return this.saveData(this.settings) }

  /** Opens the preview beside the editor and starts the server if needed. */
  async openPreview(path?: string) {
    const { workspace } = this.app
    const target = path ?? workspace.getActiveFile()?.path
    let leaf = workspace.getLeavesOfType(PREVIEW_VIEW)[0]
    if (!leaf) {
      leaf = workspace.getLeaf('split', 'vertical')
      await leaf.setViewState({ type: PREVIEW_VIEW, active: false })
    }
    await workspace.revealLeaf(leaf)
    if (target && this.store.isContent(target) && leaf.view instanceof PreviewView) leaf.view.show(target)
    await this.server.start()
  }

  private async openDashboard() {
    const { workspace } = this.app
    let leaf = workspace.getLeavesOfType(DASHBOARD_VIEW)[0]
    if (!leaf) {
      leaf = workspace.getLeaf('tab')
      await leaf.setViewState({ type: DASHBOARD_VIEW, active: true })
    }
    workspace.setActiveLeaf(leaf, { focus: true })
    await workspace.revealLeaf(leaf)
  }

  private async openSidebar() {
    await this.app.workspace.ensureSideLeaf(SIDEBAR_VIEW, 'right', { active: true, reveal: true })
  }
}
