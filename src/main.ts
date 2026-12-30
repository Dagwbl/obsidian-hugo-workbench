import { addIcon, Plugin, removeIcon, WorkspaceTabs } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import { archetypePostTypes, detectPostFolders, detectPostTypes, mergePostTypes } from './core/post-types'
import type { PostType, PostTypeSource } from './core/post-types'
import { findHugo } from './hugo/cli'
import type { PageEntry } from './types'
import { FixContentModal } from './ui/content'
import { loadNode, ON_COMPUTER } from './node'
import { addExplorerMenu } from './ui/explorer-menu'
import { FolderNotes } from './ui/folder-notes'
import { HiddenFiles } from './ui/hidden-files'
import { ShortcodeSuggest } from './ui/insert'
import { giveFolder, MovePostModal } from './ui/move'
import { NewCollectionModal } from './ui/new-collection'
import { NewPostModal } from './ui/new-post'
import { AddEntryModal, startPost } from './ui/post-type'
import { HOME_ICON, HOME_VIEW, HomeView, OLD_DASHBOARD_VIEW } from './ui/home'
import { NEW_OVERVIEW } from './ui/overview'
import { PREVIEW_VIEW, PreviewView } from './ui/preview'
import { PROBLEMS_VIEW, ProblemsView } from './ui/problems'
import { addPropertyMenu } from './ui/property-menu'
import { TranslationModal } from './ui/translations'
import { insertResource } from './ui/resources'
import { PublishModal } from './ui/publish'
import { ServerHost } from './ui/server-host'
import { mergeSettings, WorkbenchSettingTab } from './ui/settings'
import type { WorkbenchSettings } from './ui/settings'
import { SIDEBAR_VIEW, SidebarView } from './ui/sidebar'
import { PageStore } from './ui/store'

/** Kept on this computer: the same vault may be synced to one where Hugo is elsewhere. */
const HUGO_PATH_KEY = 'hugo-workbench-hugo-path'
const PANEL_KEY = 'hugo-workbench-panel-added'

/** Not in Obsidian's public API, so either may be missing. */
interface WithTabIndex {
  currentTab?: number
  selectTabIndex?(index: number): void
}

export default class HugoWorkbenchPlugin extends Plugin {
  declare settings: WorkbenchSettings
  store!: PageStore
  server!: ServerHost
  folderNotes!: FolderNotes
  hiddenFiles!: HiddenFiles
  /** One publish at a time, even when its window is closed. */
  publishing = false
  private settingTab!: WorkbenchSettingTab

  async onload() {
    await loadNode()
    this.settings = mergeSettings(await this.loadData() as Partial<WorkbenchSettings> | null)
    this.store = this.addChild(new PageStore(this))
    this.server = new ServerHost(this)
    this.folderNotes = this.addChild(new FolderNotes(this))
    this.hiddenFiles = this.addChild(new HiddenFiles(this))
    this.register(() => this.server.close())
    this.registerEvent(this.app.workspace.on('quit', () => this.server.kill()))
    // Obsidian does not promise the quit event, for example when the window reloads.
    this.registerDomEvent(window, 'beforeunload', () => this.server.kill())

    addIcon(HOME_ICON, '<path d="M50 5 89 27.5V72.5L50 95 11 72.5V27.5Z M35 31V69 M65 31V69 M35 50H65" fill="none" stroke="currentColor" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>')
    this.register(() => removeIcon(HOME_ICON))
    this.registerView(HOME_VIEW, (leaf) => new HomeView(leaf, this))
    this.registerView(PROBLEMS_VIEW, (leaf) => new ProblemsView(leaf, this))
    this.registerView(SIDEBAR_VIEW, (leaf) => new SidebarView(leaf, this))
    this.registerEditorSuggest(new ShortcodeSuggest(this))
    this.settingTab = new WorkbenchSettingTab(this)
    this.addSettingTab(this.settingTab)

    this.addRibbonIcon(HOME_ICON, 'Open Hugo home', () => void this.openHome())
    this.addCommand({ id: 'open-home', name: 'Open home', callback: () => void this.openHome() })
    this.addCommand({ id: 'check-site', name: 'Check site for problems', callback: () => void this.openProblems() })
    this.addCommand({ id: 'open-post-details', name: 'Open post details', callback: () => void this.openSidebar() })
    this.addCommand({ id: 'new-post', name: 'New post', callback: () => new NewPostModal(this).open() })
    this.addCommand({ id: 'new-collection', name: 'New collection', callback: () => new NewCollectionModal(this).open() })
    if (ON_COMPUTER) {
      this.registerView(PREVIEW_VIEW, (leaf) => new PreviewView(leaf, this))
      this.addPostCommand('move-post', 'Move post to another collection', (page) => new MovePostModal(this, page).open())
      this.addPostCommand('give-folder', 'Give post a folder for its files', (page) => void giveFolder(this, page))
      this.addCommand({ id: 'open-preview', name: 'Open preview', callback: () => void this.openPreview() })
      this.addCommand({ id: 'publish', name: 'Publish changes', callback: () => new PublishModal(this).open() })
      this.addCommand({ id: 'toggle-server', name: 'Start or stop server', callback: () => void this.server.toggle() })
    }
    this.addCommand({
      id: 'translate-post', name: 'Translate post',
      checkCallback: (checking) => {
        const page = this.store.get(this.app.workspace.getActiveFile()?.path ?? '')
        if (!page || this.store.site.languages.length < 2) return false
        if (!checking) new TranslationModal(this, page).open()
        return true
      },
    })
    this.addPostCommand('insert-resource', 'Insert image or file', (page) => insertResource(this, page))
    this.addPostCommand('convert-content', 'Convert links and images for Hugo', (page) => new FixContentModal(this, page.path).open())
    this.addCommand({ id: 'refresh', name: 'Refresh pages', callback: () => void this.store.reload() })

    this.addCommand({
      id: 'open-folder-note', name: 'Open note of this folder',
      checkCallback: (checking) => {
        const file = this.settings.folderNotes ? this.app.workspace.getActiveFile() : null
        const note = file && this.folderNotes.noteAbove(file)
        if (note && !checking) void this.app.workspace.getLeaf().openFile(note)
        return !!note
      },
    })

    this.addCommand({
      id: 'insert-folder-overview', name: 'Insert folder overview',
      editorCheckCallback: (checking, editor) => {
        if (!checking) editor.replaceSelection(NEW_OVERVIEW)
        return this.settings.folderNotes
      },
    })

    this.addCommand({
      id: 'toggle-hidden-files', name: 'Show or hide hidden files',
      checkCallback: (checking) => {
        const { active } = this.hiddenFiles
        if (active && !checking) this.hiddenFiles.toggle()
        return active
      },
    })

    this.registerPostTypes()
    this.register(this.store.onChange(() => {
      if (this.registerPostTypes()) this.settingTab.refresh()
    }))
    this.app.workspace.onLayoutReady(() => {
      this.store.start()
      this.folderNotes.start()
      this.hiddenFiles.start()
      addExplorerMenu(this)
      addPropertyMenu(this)
      void this.addSidebar()
      void this.replaceDashboard().then(() => { if (this.settings.homeAtStartup) return this.openHome() })
    })
  }

  private addPostCommand(id: string, name: string, run: (page: PageEntry) => void) {
    this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile()
        const page = file && this.store.content.pages.find((p) => p.path === file.path)
        if (page && !checking) run(page)
        return !!page
      },
    })
  }

  postTypes: readonly PostType[] = []
  private typeSignature = ''
  private typeCommands: string[] = []

  private registerPostTypes() {
    const { postTypes: custom, postTypeSource: source } = this.settings
    const { archetypes, content: { pages, collections }, site } = this.store
    const folders = source === 'folders' || source === 'archetypes' ? detectPostFolders(pages, collections) : []
    const detected = source === 'archetypes' ? archetypePostTypes(archetypes, folders, site.mainSections?.[0] ?? '', custom)
      : source === 'folders' ? detectPostTypes(folders, custom) : []
    const types = mergePostTypes(custom, detected)
    const signature = JSON.stringify(types)
    if (signature === this.typeSignature) return
    this.typeSignature = signature
    this.postTypes = types
    for (const id of this.typeCommands) this.removeCommand(id)
    this.typeCommands = types.flatMap((type) => {
      this.addCommand({ id: `new-${type.id}`, name: `New: ${type.name}`, callback: () => startPost(this, type) })
      if (!type.entry) return [`new-${type.id}`]
      this.addCommand({ id: `add-to-${type.id}`, name: `Add to: ${type.name}`, callback: () => new AddEntryModal(this, type).open() })
      return [`new-${type.id}`, `add-to-${type.id}`]
    })
    return true
  }

  choosePostTypeSource(source: PostTypeSource) { return this.settingTab.setControlValue('postTypeSource', source) }

  saveSettings() { return this.saveData(this.settings) }

  /** Another computer changed the settings, for example through Obsidian Sync. */
  async onExternalSettingsChange() {
    // What is on screen here stays as it is.
    const { filter } = this.settings
    // Open windows hold on to this object, so it is filled anew instead of replaced.
    Object.assign(this.settings, mergeSettings(await this.loadData() as Partial<WorkbenchSettings> | null), { filter })
    this.registerPostTypes()
    this.settingTab.refresh()
    this.folderNotes.settingsChanged()
    this.hiddenFiles.refresh()
    await this.store.reload()
  }

  /** Null when none was ever set on this computer. */
  private get ownHugoPath(): string | null {
    const value: unknown = this.app.loadLocalStorage(HUGO_PATH_KEY)
    return typeof value === 'string' ? value : null
  }

  get hugoPath(): string { return this.ownHugoPath ?? '' }

  set hugoPath(path: string) {
    this.app.saveLocalStorage(HUGO_PATH_KEY, path)
  }

  /** Before 0.3 the path was saved with the other settings. Takes it over if it works on this computer. */
  async adoptHugoPath(): Promise<string> {
    const shared = this.settings.hugoPath
    if (this.ownHugoPath === null && shared && await findHugo(shared)) this.hugoPath = shared
    return this.hugoPath
  }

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

  openSettings() {
    // Not in Obsidian's types, though every version has it.
    const { setting } = this.app as unknown as { setting: { open: () => void; openTabById: (id: string) => void } }
    setting.open()
    setting.openTabById(this.manifest.id)
  }

  async openProblems() {
    const { workspace } = this.app
    let leaf = workspace.getLeavesOfType(PROBLEMS_VIEW)[0]
    if (!leaf) {
      leaf = workspace.getLeaf('tab')
      await leaf.setViewState({ type: PROBLEMS_VIEW, active: true })
    }
    await workspace.revealLeaf(leaf)
    if (leaf.view instanceof ProblemsView) await leaf.view.scan()
  }

  async openHome() {
    const { workspace } = this.app
    let leaf = workspace.getLeavesOfType(HOME_VIEW)[0]
    if (!leaf) {
      leaf = workspace.getLeaf('tab')
      await leaf.setViewState({ type: HOME_VIEW, active: true })
    }
    workspace.setActiveLeaf(leaf, { focus: true })
    await workspace.revealLeaf(leaf)
  }

  /** Until 0.4 the dashboard was a page of its own. Where one was open, the page that took its place is. */
  private async replaceDashboard() {
    const { workspace } = this.app
    for (const leaf of workspace.getLeavesOfType(OLD_DASHBOARD_VIEW)) {
      if (workspace.getLeavesOfType(HOME_VIEW).length) leaf.detach()
      else await leaf.setViewState({ type: HOME_VIEW })
    }
  }

  /** Puts the icon of the post details in the right sidebar, once on each device. After that, closing it means that it is not wanted. */
  private async addSidebar() {
    if (this.app.loadLocalStorage(PANEL_KEY)) return
    const { workspace } = this.app
    if (!workspace.getLeavesOfType(SIDEBAR_VIEW).length) {
      const others: WorkspaceLeaf[] = []
      workspace.iterateAllLeaves((leaf) => { if (leaf.getRoot() === workspace.rightSplit) others.push(leaf) })
      const tabs = others[0]?.parent
      if (tabs instanceof WorkspaceTabs) {
        // In front, because Obsidian cuts off the icons at the end when there are many.
        const group: WorkspaceTabs & WithTabIndex = tabs
        const shown = group.currentTab
        await workspace.createLeafInParent(tabs, 0).setViewState({ type: SIDEBAR_VIEW, active: false })
        // What was shown stays in view.
        if (shown !== undefined) group.selectTabIndex?.(shown + 1)
      } else await workspace.ensureSideLeaf(SIDEBAR_VIEW, 'right', { active: false, reveal: false })
      // Next to an empty tab, newer versions of Obsidian make it the active one all the same.
      const main = workspace.getActiveViewOfType(SidebarView) && workspace.getMostRecentLeaf(workspace.rootSplit)
      if (main) workspace.setActiveLeaf(main)
    }
    this.app.saveLocalStorage(PANEL_KEY, true)
  }

  private async openSidebar() {
    await this.app.workspace.ensureSideLeaf(SIDEBAR_VIEW, 'right', { active: true, reveal: true })
  }
}
