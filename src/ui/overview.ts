import { debounce, Keymap, MarkdownRenderChild, parseYaml, TFile, TFolder } from 'obsidian'
import type { MarkdownPostProcessorContext, TAbstractFile } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'

export const OVERVIEW_BLOCK = 'folder-overview'

export const NEW_OVERVIEW = `\`\`\`${OVERVIEW_BLOCK}
folderPath: ""
depth: 3
includeTypes: [folder, markdown]
sortBy: name
sortByAsc: true
\`\`\`
`

const TYPES: Record<string, string> = {
  md: 'markdown', canvas: 'canvas', base: 'base', pdf: 'pdf',
  ...Object.fromEntries(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'avif'].map((e) => [e, 'image'])),
  ...Object.fromEntries(['mp3', 'wav', 'm4a', 'ogg', '3gp', 'flac'].map((e) => [e, 'audio'])),
  ...Object.fromEntries(['mp4', 'webm', 'ogv', 'mov', 'mkv'].map((e) => [e, 'video'])),
}

interface Options {
  folderPath: string; title: string; showTitle: boolean; depth: number; includeTypes: string[]
  sortBy: string; sortByAsc: boolean; showEmptyFolders: boolean; showFolderNotes: boolean
}

/** Settings as the Folder notes plugin writes them, so its blocks keep working. Others are ignored. */
function readOptions(source: string): Options {
  const data = (parseYaml(source) ?? {}) as Partial<Record<keyof Options, unknown>>
  if (typeof data !== 'object') throw new Error('Expected settings such as "depth: 3".')
  const text = (value: unknown, or: string) => (typeof value === 'string' ? value.trim() : or)
  const yes = (value: unknown, or: boolean) => (typeof value === 'boolean' ? value : or)
  return {
    folderPath: text(data.folderPath, ''),
    title: text(data.title, '{{folderName}} overview'),
    showTitle: yes(data.showTitle, false),
    depth: Math.max(1, Number(data.depth ?? 3) || 3),
    includeTypes: Array.isArray(data.includeTypes) ? data.includeTypes.map((type) => String(type).toLowerCase()) : ['folder', 'markdown'],
    sortBy: text(data.sortBy, 'name'),
    sortByAsc: yes(data.sortByAsc, true),
    showEmptyFolders: yes(data.showEmptyFolders, false),
    showFolderNotes: yes(data.showFolderNotes, false),
  }
}

/** A list of what is in a folder, kept up to date. */
export class FolderOverview extends MarkdownRenderChild {
  private readonly refresh = debounce(() => this.render(), 200)
  private readonly collator = new Intl.Collator(undefined, { numeric: true })

  constructor(el: HTMLElement, private readonly plugin: HugoWorkbenchPlugin, private readonly source: string, private readonly context: MarkdownPostProcessorContext) { super(el) }

  onload() {
    const { vault } = this.plugin.app
    this.registerEvent(vault.on('create', this.refresh))
    this.registerEvent(vault.on('delete', this.refresh))
    this.registerEvent(vault.on('rename', this.refresh))
    this.render()
  }

  onunload() { this.refresh.cancel() }

  private render() {
    const { containerEl } = this
    containerEl.empty()
    containerEl.addClass('hwb-overview')
    try {
      const options = readOptions(this.source)
      const folder = this.folder(options.folderPath)
      if (options.showTitle) containerEl.createEl('h1', { text: options.title.replace(/\{\{\s*folderName\s*\}\}/g, folder.isRoot() ? this.plugin.app.vault.getName() : folder.name) })
      if (!this.list(containerEl, folder, options, 1)) containerEl.createDiv({ cls: 'hwb-hint', text: 'Nothing to list in this folder.' })
    } catch (e) {
      containerEl.createDiv({ cls: 'hwb-error', text: `The overview cannot be shown. ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  private folder(path: string): TFolder {
    const { vault } = this.plugin.app
    // Folder notes writes these two instead of a path.
    if (path && !/^(File’s parent folder path|Path of folder linked to the file)$/.test(path)) {
      const folder = path === '/' ? vault.getRoot() : vault.getFolderByPath(path.replace(/^\/+|\/+$/g, ''))
      if (!folder) throw new Error(`There is no folder ${path}.`)
      return folder
    }
    const file = vault.getFileByPath(this.context.sourcePath)
    if (!file) throw new Error('This note is not in the vault.')
    return this.plugin.folderNotes.folderOf(file) ?? file.parent ?? vault.getRoot()
  }

  private list(parent: HTMLElement, folder: TFolder, options: Options, level: number): number {
    const { folderNotes } = this.plugin
    const includes = (type: string) => options.includeTypes.includes('all') || options.includeTypes.includes(type)
    const items = folder.children.filter((item) => {
      if (item instanceof TFolder) return includes('folder')
      if (!(item instanceof TFile) || item.path === this.context.sourcePath) return false
      return includes(TYPES[item.extension.toLowerCase()] ?? 'other') && (options.showFolderNotes || !folderNotes.folderOf(item))
    })
    items.sort((a, b) => Number(b instanceof TFolder) - Number(a instanceof TFolder) || this.compare(a, b, options))
    const list = createEl('ul')
    let count = 0
    for (const item of items) {
      const row = createEl('li')
      if (item instanceof TFolder) {
        const note = folderNotes.noteOf(item)
        if (note) this.link(row, item.name, note)
        else row.createSpan({ text: item.name })
        const inside = level < options.depth ? this.list(row, item, options, level + 1) : item.children.length
        if (!inside && !note && !options.showEmptyFolders) continue
      } else if (item instanceof TFile) this.link(row, item.extension === 'md' ? item.basename : item.name, item)
      list.append(row)
      count++
    }
    if (count) parent.append(list)
    return count
  }

  private compare(a: TAbstractFile, b: TAbstractFile, { sortBy, sortByAsc }: Options): number {
    const time = (file: TAbstractFile) => (file instanceof TFile ? sortBy === 'created' ? file.stat.ctime : file.stat.mtime : 0)
    const order = (sortBy === 'name' ? 0 : time(a) - time(b)) || this.collator.compare(a.name, b.name)
    return sortByAsc ? order : -order
  }

  private link(parent: HTMLElement, text: string, file: TFile) {
    const link = parent.createEl('a', { cls: 'internal-link', text, href: file.path, attr: { 'data-href': file.path } })
    const open = (evt: MouseEvent) => {
      if (evt.button > 1) return
      evt.preventDefault()
      evt.stopPropagation()
      void this.plugin.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file)
    }
    link.addEventListener('click', open)
    link.addEventListener('auxclick', open)
  }
}
