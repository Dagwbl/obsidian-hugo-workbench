import { Component, debounce, FileView, Keymap, Notice, TFile, TFolder } from 'obsidian'
import type { Menu, TAbstractFile, WorkspaceLeaf } from 'obsidian'
import { folderNote, renamedFolder, renamedNote } from '../core/folder-notes'
import { contentRelative } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { openPage } from './actions'
import { NewCollectionModal } from './new-collection'
import { messageOf } from './util'

const HAS_NOTE = 'hwb-has-folder-note'
const HIDDEN = 'hwb-hidden-folder-note'
const ACTIVE = 'hwb-active-folder-note'

function setTabTitle(leaf: WorkspaceLeaf, title: string) {
  // Not in Obsidian's types. Without it, the tab keeps its usual name.
  (leaf as WorkspaceLeaf & { tabHeaderInnerTitleEl?: HTMLElement }).tabHeaderInnerTitleEl?.setText(title)
}

/** Lets a click on a folder, in the file explorer or in the path above a note, open the note of that folder. */
export class FolderNotes extends Component {
  /** File explorers that are being watched, with how to stop. */
  private readonly explorers = new Map<HTMLElement, () => void>()
  /** Notes still named like their folder was, with their new path. */
  private readonly outdated = new Map<TAbstractFile, string>()
  /** Tabs that show the name of a folder. */
  private readonly namedTabs = new Set<WorkspaceLeaf>()
  private readonly refreshSoon = debounce(() => this.refresh(), 50)

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super() }

  /** Call once the workspace is ready. */
  start() {
    const { vault, workspace } = this.plugin.app
    const layoutChanged = () => {
      this.watchExplorers()
      this.nameTabs()
    }
    this.registerEvent(workspace.on('layout-change', layoutChanged))
    this.registerEvent(workspace.on('active-leaf-change', layoutChanged))
    this.registerEvent(workspace.on('file-open', () => this.refresh()))
    this.registerEvent(workspace.on('file-menu', (menu, file) => { if (file instanceof TFolder) this.addMenuItem(menu, file) }))
    this.registerEvent(vault.on('create', this.refreshSoon))
    this.registerEvent(vault.on('delete', this.refreshSoon))
    this.registerEvent(vault.on('rename', (file, oldPath) => {
      this.refreshSoon()
      this.renamed(file, oldPath)
    }))
    // The languages and the content folder may turn out different once Hugo has answered.
    this.register(this.plugin.store.onChange(this.refreshSoon))
    const watchPaths = (doc: Document) => {
      for (const type of ['click', 'auxclick'] as const) this.registerDomEvent(doc, type, (evt) => this.pathClicked(evt), { capture: true })
    }
    watchPaths(workspace.containerEl.doc)
    this.registerEvent(workspace.on('window-open', ({ doc }) => watchPaths(doc)))
    layoutChanged()
  }

  onunload() {
    this.refreshSoon.cancel()
    for (const stop of this.explorers.values()) stop()
    this.explorers.clear()
    this.outdated.clear()
    for (const leaf of this.namedTabs) setTabTitle(leaf, leaf.view.getDisplayText())
    this.namedTabs.clear()
  }

  /** The note of a folder, or null. */
  noteOf(folder: TFolder): TFile | null {
    const files = folder.children.flatMap((file) => (file instanceof TFile ? [file.path] : []))
    const path = folder.isRoot() ? null : folderNote(folder.path, files, this.plugin.store.site)
    return path === null ? null : this.plugin.app.vault.getFileByPath(path)
  }

  /** The note of the folder that holds a file. For a folder note itself, that of the folder above. */
  noteAbove(file: TFile): TFile | null {
    let folder = file.parent
    if (folder && this.noteOf(folder) === file) folder = folder.parent
    return folder && this.noteOf(folder)
  }

  /** Marks folders and names tabs again. Call after a change of settings. */
  refresh() {
    for (const explorer of this.explorers.keys()) this.mark(explorer)
    this.nameTabs()
  }

  private watchExplorers() {
    const current = new Set(this.plugin.app.workspace.getLeavesOfType('file-explorer').map((leaf) => leaf.view.containerEl))
    for (const [explorer, stop] of this.explorers) {
      if (current.has(explorer)) continue
      stop()
      this.explorers.delete(explorer)
    }
    for (const explorer of current) if (!this.explorers.has(explorer)) this.watch(explorer)
  }

  private watch(explorer: HTMLElement) {
    const onClick = (evt: MouseEvent) => this.clicked(evt)
    // While capturing, so before Obsidian folds or unfolds the folder.
    explorer.addEventListener('click', onClick, true)
    explorer.addEventListener('auxclick', onClick, true)
    // Rows are drawn when they scroll into view.
    const observer = new MutationObserver(() => this.mark(explorer))
    observer.observe(explorer, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-path'] })
    this.explorers.set(explorer, () => {
      observer.disconnect()
      explorer.removeEventListener('click', onClick, true)
      explorer.removeEventListener('auxclick', onClick, true)
      for (const name of [HAS_NOTE, HIDDEN, ACTIVE]) explorer.findAll(`.${name}`).forEach((el) => el.removeClass(name))
    })
    this.mark(explorer)
  }

  private mark(explorer: HTMLElement) {
    const { app, settings } = this.plugin
    const active = app.workspace.getActiveFile()
    const notes = new Map<TFolder, TFile | null>()
    const noteOf = (folder: TFolder | null) => {
      if (!folder || !settings.folderNotes) return null
      let note = notes.get(folder)
      if (note === undefined) notes.set(folder, note = this.noteOf(folder))
      return note
    }
    for (const row of explorer.findAll('.nav-folder-title[data-path]')) {
      const note = noteOf(app.vault.getFolderByPath(row.dataset.path ?? ''))
      row.toggleClass(HAS_NOTE, !!note)
      row.toggleClass(ACTIVE, !!note && settings.hideFolderNotes && note === active)
    }
    for (const row of explorer.findAll('.nav-file-title[data-path]')) {
      const file = app.vault.getFileByPath(row.dataset.path ?? '')
      row.toggleClass(HIDDEN, !!file && settings.hideFolderNotes && noteOf(file.parent) === file)
    }
  }

  private clicked(evt: MouseEvent) {
    // Shift and Alt select several rows. The right button opens the menu.
    if (!this.plugin.settings.folderNotes || evt.shiftKey || evt.altKey || evt.button > 1) return
    const target = evt.target as Element
    const row = target.closest<HTMLElement>('.nav-folder-title')
    if (!row || target.closest('.collapse-icon, [contenteditable="true"]')) return
    const folder = this.plugin.app.vault.getFolderByPath(row.dataset.path ?? '')
    if (!folder) return
    const note = this.noteOf(folder)
    if (!note) {
      const create = evt.button === 0 && Keymap.isModEvent(evt) ? this.creator(folder) : null
      if (!create) return
      evt.preventDefault()
      evt.stopPropagation()
      create()
      return
    }
    // A closed folder also opens, as usual. An open one stays open: the arrow closes it.
    if (evt.button === 1 || !row.parentElement?.hasClass('is-collapsed')) {
      evt.preventDefault()
      evt.stopPropagation()
    }
    void this.plugin.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(note)
  }

  /** A click on a folder in the path above a note. */
  private pathClicked(evt: MouseEvent) {
    if (!this.plugin.settings.folderNotes || evt.shiftKey || evt.altKey || evt.button > 1) return
    const crumb = (evt.target as Element).closest('.view-header-breadcrumb')
    if (!crumb) return
    const { workspace } = this.plugin.app
    let leaf: WorkspaceLeaf | null = null
    workspace.iterateAllLeaves((l) => { if (l.view.containerEl.contains(crumb)) leaf = l })
    const view = (leaf as WorkspaceLeaf | null)?.view
    if (!leaf || !(view instanceof FileView)) return
    // One element per folder, from the top down. They do not say which folder they are.
    const crumbs = [...crumb.parentElement?.querySelectorAll('.view-header-breadcrumb') ?? []]
    let folder = view.file?.parent ?? null
    for (let i = crumbs.length - 1; i > crumbs.indexOf(crumb); i--) folder = folder?.parent ?? null
    const note = folder && this.noteOf(folder)
    if (!note) return
    evt.preventDefault()
    evt.stopPropagation()
    const pane = Keymap.isModEvent(evt)
    void (pane ? workspace.getLeaf(pane) : leaf as WorkspaceLeaf).openFile(note)
  }

  /** Every index file has the same name, so its tab shows the folder instead. */
  private nameTabs() {
    const { app, settings } = this.plugin
    app.workspace.iterateAllLeaves((leaf) => {
      const { view } = leaf
      const file = view instanceof FileView ? view.file : null
      const folder = file?.parent
      const named = settings.folderNotes && !!folder && this.noteOf(folder) === file
      if (!named && !this.namedTabs.has(leaf)) return
      setTabTitle(leaf, named ? folder.name : view.getDisplayText())
      if (named) this.namedTabs.add(leaf)
      else this.namedTabs.delete(leaf)
    })
  }

  /** How to give a folder its note, or null when it has one or cannot have one. */
  private creator(folder: TFolder): (() => void) | null {
    const { store } = this.plugin
    if (folder.isRoot() || this.noteOf(folder)) return null
    // Everything in the folder of a post belongs to that post.
    if (store.content.pages.some((p) => p.bundle && folder.path.startsWith(`${p.bundle}/`))) return null
    const index = `${folder.path}/_index.md`
    if (!store.isContent(index)) return () => void this.create(folder)
    const inside = contentRelative(index, store.site).slice(0, -'/_index.md'.length)
    return inside ? () => new NewCollectionModal(this.plugin, { folder: inside, language: store.build(index, '').language }).open() : null
  }

  private addMenuItem(menu: Menu, folder: TFolder) {
    const create = this.plugin.settings.folderNotes ? this.creator(folder) : null
    if (create) menu.addItem((item) => item.setTitle('Create folder note').setIcon('file-plus').setSection('action-primary').onClick(create))
  }

  private async create(folder: TFolder) {
    const { app } = this.plugin
    try {
      const { path } = await app.vault.create(`${folder.path}/${folder.name}.md`, '')
      await openPage(app, path)
    } catch (e) {
      new Notice(`The folder note was not created. ${messageOf(e)}`)
    }
  }

  /** Obsidian reports a renamed folder first and the files in it a moment later, so the note waits for its own turn. */
  private renamed(file: TAbstractFile, oldPath: string) {
    const { settings, store } = this.plugin
    if (file instanceof TFolder) {
      const rename = settings.folderNotes ? renamedNote(oldPath, file.path, store.site) : null
      const note = rename && file.children.find((child) => child.name === rename.from.slice(file.path.length + 1))
      if (note) this.outdated.set(note, rename.to)
      return
    }
    const to = this.outdated.get(file)
    this.outdated.delete(file)
    if (to) return void this.rename(file, to)
    const rename = settings.folderNotes ? renamedFolder(oldPath, file.path, store.site) : null
    if (rename && file.parent) void this.rename(file.parent, rename.to)
  }

  private async rename(file: TAbstractFile, to: string) {
    const { app } = this.plugin
    if (app.vault.getAbstractFileByPath(to)) return
    try {
      await app.fileManager.renameFile(file, to)
    } catch (e) {
      new Notice(`${file.name} kept its old name. ${messageOf(e)}`)
    }
  }
}
