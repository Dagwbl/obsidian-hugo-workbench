import { Component, debounce, Keymap, Notice, TFile, TFolder } from 'obsidian'
import type { Menu, TAbstractFile } from 'obsidian'
import { folderNote, renamedNote } from '../core/folder-notes'
import { contentRelative } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { openPage } from './actions'
import { NewCollectionModal } from './new-collection'
import { messageOf } from './util'

const HAS_NOTE = 'hwb-has-folder-note'
const HIDDEN = 'hwb-hidden-folder-note'
const ACTIVE = 'hwb-active-folder-note'

/** Lets a click on a folder in the file explorer open the note of that folder. */
export class FolderNotes extends Component {
  /** File explorers that are being watched, with how to stop. */
  private readonly explorers = new Map<HTMLElement, () => void>()
  /** Notes still named like their folder was, with their new path. */
  private readonly outdated = new Map<TAbstractFile, string>()
  private readonly refreshSoon = debounce(() => this.refresh(), 50)

  constructor(private readonly plugin: HugoWorkbenchPlugin) { super() }

  /** Call once the workspace is ready. */
  start() {
    const { vault, workspace } = this.plugin.app
    this.registerEvent(workspace.on('layout-change', () => this.watchExplorers()))
    this.registerEvent(workspace.on('active-leaf-change', () => this.watchExplorers()))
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
    this.watchExplorers()
  }

  onunload() {
    this.refreshSoon.cancel()
    for (const stop of this.explorers.values()) stop()
    this.explorers.clear()
    this.outdated.clear()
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

  /** Marks the rows of every file explorer again. Call after a change of settings. */
  refresh() { for (const explorer of this.explorers.keys()) this.mark(explorer) }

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
    const note = folder && this.noteOf(folder)
    if (!note) return
    // A closed folder also opens, as usual. An open one stays open: the arrow closes it.
    if (evt.button === 1 || !row.parentElement?.hasClass('is-collapsed')) {
      evt.preventDefault()
      evt.stopPropagation()
    }
    void this.plugin.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(note)
  }

  private addMenuItem(menu: Menu, folder: TFolder) {
    const { settings, store } = this.plugin
    if (!settings.folderNotes || folder.isRoot() || this.noteOf(folder)) return
    // Everything in the folder of a post belongs to that post.
    if (store.content.pages.some((p) => p.bundle && folder.path.startsWith(`${p.bundle}/`))) return
    const index = `${folder.path}/_index.md`
    const inside = store.isContent(index) ? contentRelative(index, store.site).slice(0, -'/_index.md'.length) : null
    if (inside === '') return
    menu.addItem((item) => item.setTitle('Create folder note').setIcon('file-plus').setSection('action-primary').onClick(() => {
      if (inside === null) void this.create(folder)
      else new NewCollectionModal(this.plugin, { folder: inside, language: store.build(index, '').language }).open()
    }))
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
    if (to) void this.renameNote(file, to)
  }

  private async renameNote(note: TAbstractFile, to: string) {
    const { app } = this.plugin
    if (app.vault.getAbstractFileByPath(to)) return
    try {
      await app.fileManager.renameFile(note, to)
    } catch (e) {
      new Notice(`The folder note kept its old name. ${messageOf(e)}`)
    }
  }
}
