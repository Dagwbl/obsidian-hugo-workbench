import { Component, debounce, FileView, Keymap, Notice, Platform, TFile, TFolder } from 'obsidian'
import type { Menu, TAbstractFile, WorkspaceLeaf } from 'obsidian'
import { fillTemplate, folderNote, isExcluded, NOTE_TYPES, notePath, renamedFolder, renamedNote } from '../core/folder-notes'
import type { NoteRules, NoteType } from '../core/folder-notes'
import { contentRelative } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { openPage } from './actions'
import { NewCollectionModal } from './new-collection'
import { FolderOverview, OVERVIEW_BLOCK } from './overview'
import { dateFormatter, messageOf } from './util'

const HAS_NOTE = 'hwb-has-folder-note'
const HIDDEN = 'hwb-hidden-folder-note'
const ACTIVE = 'hwb-active-folder-note'

const EMPTY_NOTE: Record<NoteType, string> = { md: '', canvas: '{}', base: 'views:\n  - type: table\n    name: Table\n' }

/** Not in Obsidian's types: the Templater plugin, which has its own way to fill in a template. */
interface WithTemplater { plugins?: { plugins?: Record<string, { templater?: { write_template_to_file?: (template: TFile, file: TFile) => Promise<void> } } | undefined> } }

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
  /** Whether overviews were set up, which can only be done once. */
  private overviews = false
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
    this.registerEvent(vault.on('create', (file) => {
      this.refreshSoon()
      if (file instanceof TFolder) this.folderAdded(file)
    }))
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
    this.settingsChanged()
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

  /** Applies the settings. Call after a change of them. */
  settingsChanged() {
    this.refresh()
    if (this.overviews || !this.plugin.settings.folderNotes) return
    this.overviews = true
    try {
      this.plugin.registerMarkdownCodeBlockProcessor(OVERVIEW_BLOCK, (source, el, context) => {
        context.addChild(new FolderOverview(el, this.plugin, source, context))
      })
    } catch (e) {
      // Another folder note plugin is still on and draws them.
      console.warn('Hugo Workbench does not draw folder overviews, because another plugin does.', e)
    }
  }

  private get rules(): NoteRules {
    const { folderNoteName: name, folderNotesBeside: beside, excludedFolders: excluded } = this.plugin.settings
    return { name, beside, excluded }
  }

  /** The note of a folder, or null. */
  noteOf(folder: TFolder): TFile | null {
    if (folder.isRoot()) return null
    const { vault } = this.plugin.app
    const files = folder.children.flatMap((file) => (file instanceof TFile ? [file.path] : []))
    const path = folderNote(folder.path, files, (p) => vault.getFileByPath(p) !== null, this.plugin.store.site, this.rules)
    return path === null ? null : vault.getFileByPath(path)
  }

  /** The folder a file is the note of, or null. */
  folderOf(file: TFile): TFolder | null {
    const { parent } = file
    if (!parent) return null
    if (this.noteOf(parent) === file) return parent
    if (!this.rules.beside) return null
    return parent.children.find((item): item is TFolder => item instanceof TFolder && this.noteOf(item) === file) ?? null
  }

  /** The note of the folder that holds a file. For a folder note itself, that of the folder above. */
  noteAbove(file: TFile): TFile | null {
    const own = this.folderOf(file)
    const folder = own ? own.parent : file.parent
    return folder && this.noteOf(folder)
  }

  /** Marks folders and names tabs again. */
  private refresh() {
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
      explorer.findAll('[data-hwb-style]').forEach((el) => { delete el.dataset.hwbStyle })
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
      if (note) row.dataset.hwbStyle = settings.folderNoteStyle
      else delete row.dataset.hwbStyle
      row.toggleClass(ACTIVE, !!note && settings.hideFolderNotes && note === active)
    }
    const hidden = new Map<TFolder, Set<TFile | null>>()
    const notesIn = (folder: TFolder) => {
      let found = hidden.get(folder)
      if (!found) {
        const beside = this.rules.beside ? folder.children.flatMap((item) => (item instanceof TFolder ? [noteOf(item)] : [])) : []
        hidden.set(folder, found = new Set([noteOf(folder), ...beside]))
      }
      return found
    }
    for (const row of explorer.findAll('.nav-file-title[data-path]')) {
      const file = app.vault.getFileByPath(row.dataset.path ?? '')
      row.toggleClass(HIDDEN, !!file?.parent && settings.hideFolderNotes && notesIn(file.parent).has(file))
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
    const { workspace } = this.plugin.app
    void workspace.getLeaf(Keymap.isModEvent(evt)).openFile(note)
    // As after a tap on a note, or the file explorer would still cover it.
    if (Platform.isMobile) workspace.leftSplit.collapse()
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
      const folder = settings.folderNotes && file ? this.folderOf(file) : null
      if (!folder && !this.namedTabs.has(leaf)) return
      setTabTitle(leaf, folder ? folder.name : view.getDisplayText())
      if (folder) this.namedTabs.add(leaf)
      else this.namedTabs.delete(leaf)
    })
  }

  /** How to give a folder its note, or null when it has one or cannot have one. */
  private creator(folder: TFolder): (() => void) | null {
    const { store } = this.plugin
    if (folder.isRoot() || this.noteOf(folder) || isExcluded(folder.path, this.rules)) return null
    // Everything in the folder of a post belongs to that post.
    if (store.content.pages.some((p) => p.bundle && folder.path.startsWith(`${p.bundle}/`))) return null
    const index = `${folder.path}/_index.md`
    if (!store.isContent(index)) return () => void this.create(folder)
    const inside = contentRelative(index, store.site).slice(0, -'/_index.md'.length)
    return inside ? () => new NewCollectionModal(this.plugin, { folder: inside, language: store.build(index, '').language }).open() : null
  }

  private addMenuItem(menu: Menu, folder: TFolder) {
    if (!this.plugin.settings.folderNotes) return
    const create = this.creator(folder)
    if (create) menu.addItem((item) => item.setTitle('Create folder note').setIcon('file-plus').setSection('action-primary').onClick(create))
    const note = this.noteOf(folder)
    // While it is hidden, it has no row of its own to delete it from.
    if (note) menu.addItem((item) => item.setTitle('Delete folder note').setIcon('trash').setSection('danger').onClick(() => void this.plugin.app.fileManager.promptForDeletion(note)))
  }

  private async create(folder: TFolder, open = true) {
    const { app, settings } = this.plugin
    try {
      const type = settings.folderNoteType
      const file = await app.vault.create(`${notePath(folder.path, this.rules)}.${type}`, EMPTY_NOTE[type])
      if (type === 'md') await this.applyTemplate(file, folder.name)
      if (open) await openPage(app, file.path)
    } catch (e) {
      new Notice(`The folder note was not created. ${messageOf(e)}`)
    }
  }

  private async applyTemplate(file: TFile, title: string) {
    const { app, settings } = this.plugin
    const wanted = settings.folderNoteTemplate.trim()
    if (!wanted) return
    const template = app.vault.getFileByPath(wanted) ?? app.vault.getFileByPath(`${wanted}.md`)
    if (!template) {
      new Notice(`The folder note is empty, because there is no template ${wanted}.`)
      return
    }
    const templater = (app as typeof app & WithTemplater).plugins?.plugins?.['templater-obsidian']?.templater
    if (templater?.write_template_to_file) await templater.write_template_to_file(template, file)
    const text = await app.vault.read(templater?.write_template_to_file ? file : template)
    await app.vault.modify(file, fillTemplate(text, title, dateFormatter()))
  }

  /**
   * Gives a new folder its note once it has its name. Only a folder that is being named right now was made by hand:
   * sync also adds folders, and their notes are still on the way.
   */
  private folderAdded(folder: TFolder) {
    if (!this.plugin.settings.folderNotes || !this.plugin.settings.autoFolderNotes) return
    let named = false
    const check = () => {
      if (this.plugin.app.vault.getFolderByPath(folder.path) !== folder) return
      const naming = [...this.explorers.keys()].some((el) => el.find(`.nav-folder-title[data-path="${CSS.escape(folder.path)}"] [contenteditable="true"]`))
      named ||= naming
      if (naming) window.setTimeout(check, 300)
      else if (named && !this.noteOf(folder) && !isExcluded(folder.path, this.rules) && !this.plugin.store.isContent(`${folder.path}/_index.md`)) void this.create(folder, false)
    }
    window.setTimeout(check, 300)
  }

  private renamed(file: TAbstractFile, oldPath: string) {
    const { app, settings, store } = this.plugin
    const to = this.outdated.get(file)
    this.outdated.delete(file)
    if (to) return void this.rename(file, to)
    if (!settings.folderNotes) return
    if (file instanceof TFolder) {
      const rename = renamedNote(oldPath, file.path, this.rules)
      // In the site, a folder with an index file has its note already.
      if (!rename || this.noteOf(file)) return
      for (const type of NOTE_TYPES) {
        const from = `${rename.from}.${type}`
        // Obsidian reports a renamed folder first and the files in it a moment later, so they wait for their own turn.
        const inside = file.children.find((child) => child.name === from.slice(file.path.length + 1) && from.startsWith(`${file.path}/`))
        if (inside) return void this.outdated.set(inside, `${rename.to}.${type}`)
        const beside = app.vault.getFileByPath(from)
        if (beside) return void this.rename(beside, `${rename.to}.${type}`)
      }
      return
    }
    const rename = renamedFolder(oldPath, file.path, store.site, this.rules)
    const folder = rename && app.vault.getFolderByPath(rename.from)
    if (folder) void this.rename(folder, rename.to)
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
