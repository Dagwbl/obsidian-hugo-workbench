import { Component, Notice } from 'obsidian'
import type { Menu, TAbstractFile, View } from 'obsidian'
import { hiddenBy, hugoFiles, withHidden, withRenamed } from '../core/hidden-files'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'

const REVEALED = 'hwb-revealed-file'
/** What Obsidian calls the menu of the file explorer. */
export const EXPLORER_MENU = 'file-explorer-context-menu'

interface ExplorerItem { file: TAbstractFile; selfEl?: HTMLElement }

/** Not in Obsidian's types: what the file explorer asks for the rows of a folder, in order. */
interface FileExplorer extends View {
  getSortedFolderItems?: (folder: unknown) => ExplorerItem[]
  requestSort?: () => void
}

/** Leaves files and folders out of the file explorer. They stay in the vault, so links and search still find them. */
export class HiddenFiles extends Component {
  /** File explorers that leave files out, with how to stop. */
  private readonly explorers = new Map<FileExplorer, () => void>()
  /** All patterns in use, as text, to notice a change. */
  private applied = '[]'
  private isHidden = hiddenBy([])
  /** Shows hidden files for now, faded. Not saved, so that they do not stay in the way. */
  private revealed = false

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super() }

  /** Call once the workspace is ready. */
  start() {
    const { vault, workspace } = this.plugin.app
    this.registerEvent(workspace.on('layout-change', () => this.watchExplorers()))
    // An explorer in a hidden tab is only loaded once it is opened.
    this.registerEvent(workspace.on('active-leaf-change', () => this.watchExplorers()))
    this.registerEvent(workspace.on('file-menu', (menu, file, source) => { if (source === EXPLORER_MENU) this.addMenuItem(menu, [file]) }))
    this.registerEvent(workspace.on('files-menu', (menu, files, source) => { if (source === EXPLORER_MENU) this.addMenuItem(menu, files) }))
    this.registerEvent(vault.on('rename', (file, oldPath) => {
      const patterns = withRenamed(oldPath, file.path, this.plugin.settings.hiddenFiles)
      if (patterns !== this.plugin.settings.hiddenFiles) this.save(patterns)
    }))
    // Where Hugo's folders are is only known once the site is found.
    this.register(this.plugin.store.onChange(() => this.refresh()))
    this.refresh()
    this.watchExplorers()
  }

  onunload() {
    for (const stop of this.explorers.values()) stop()
    this.explorers.clear()
  }

  /** Hugo's own files and folders. Empty when the site is not known or not in the vault. */
  get hugoFiles(): string[] {
    const { store } = this.plugin
    // Without a site, a folder called "data" may be anything.
    if (ON_COMPUTER ? !store.paths : !!store.problem) return []
    return hugoFiles(store.site, (path) => store.toVault(path))
  }

  private get standard(): string[] { return this.plugin.settings.hideHugoFiles ? this.hugoFiles : [] }

  /** Whether anything is meant to be hidden. */
  get active(): boolean { return this.applied !== '[]' }

  /** Applies the settings. Call after a change of them. */
  refresh() {
    const patterns = [...this.standard, ...this.plugin.settings.hiddenFiles]
    const applied = JSON.stringify(patterns)
    if (applied === this.applied) return
    this.applied = applied
    this.isHidden = hiddenBy(patterns)
    this.draw()
  }

  /** Shows the hidden files, or hides them again. */
  toggle() {
    this.revealed = !this.revealed
    this.draw()
  }

  private draw() { for (const explorer of this.explorers.keys()) explorer.requestSort?.() }

  private save(patterns: string[]) {
    this.plugin.settings.hiddenFiles = patterns
    void this.plugin.saveSettings()
    this.refresh()
  }

  private watchExplorers() {
    const current = new Set(this.plugin.app.workspace.getLeavesOfType('file-explorer').map((leaf) => leaf.view as FileExplorer))
    for (const explorer of this.explorers.keys()) if (!current.has(explorer)) this.explorers.delete(explorer)
    for (const explorer of current) if (!this.explorers.has(explorer) && explorer.getSortedFolderItems) this.watch(explorer)
  }

  private watch(explorer: FileExplorer) {
    const original = explorer.getSortedFolderItems!
    const hadOwn = Object.hasOwn(explorer, 'getSortedFolderItems')
    let on = true
    const filtered = (folder: unknown) => {
      const items = original.call(explorer, folder)
      if (!on) return items
      return items.filter(({ file, selfEl }) => {
        const hidden = this.isHidden(file.path)
        selfEl?.toggleClass(REVEALED, hidden && this.revealed)
        return !hidden || this.revealed
      })
    }
    explorer.getSortedFolderItems = filtered
    this.explorers.set(explorer, () => {
      on = false
      // Another plugin may have added its own on top, which then keeps working.
      if (explorer.getSortedFolderItems === filtered) {
        if (hadOwn) explorer.getSortedFolderItems = original
        else delete explorer.getSortedFolderItems
      }
      explorer.containerEl.findAll(`.${REVEALED}`).forEach((el) => el.removeClass(REVEALED))
      explorer.requestSort?.()
    })
    explorer.requestSort?.()
  }

  private addMenuItem(menu: Menu, files: TAbstractFile[]) {
    // With hidden and other files selected, hide the others.
    const hide = files.some((file) => !this.isHidden(file.path))
    menu.addItem((item) => item
      .setTitle(hide ? 'Hide in file explorer' : 'Stop hiding')
      .setIcon(hide ? 'eye-off' : 'eye')
      .setSection('action')
      .onClick(() => {
        const { standard } = this
        this.save(files.reduce((patterns, file) => withHidden(file.path, hide, patterns, standard), this.plugin.settings.hiddenFiles))
        if (hide && !this.revealed) new Notice(`${files.length === 1 ? files[0]!.name : `${files.length} items`} hidden, not deleted. To see hidden files, use the command "Show or hide hidden files".`)
      }))
  }
}
