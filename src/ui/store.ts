import { Component, FileSystemAdapter, TFile } from 'obsidian'
import type { TAbstractFile } from 'obsidian'
import { splitContent } from '../core/collections'
import { combineShortcodes, HUGO_SHORTCODES } from '../core/shortcodes'
import type { Shortcode } from '../core/shortcodes'
import { headingIds } from '../core/headings'
import { parseFrontMatter } from '../core/frontmatter'
import { archetypeName } from '../core/post-types'
import { buildPage, inContent, pageDates, translationGroup, translationGroups, translationStatus } from '../core/pages'
import { findHugo, HugoCli, isOldHugo, OLDEST_HUGO, shortVersion } from '../hugo/cli'
import { readSite } from '../hugo/config-file'
import { mountedArchetypes, mountedFile, parseMounts } from '../hugo/mounts'
import type { Mount } from '../hugo/mounts'
import { diskFiles, findShortcodes } from '../hugo/shortcodes'
import { findSite, SitePaths } from '../hugo/site-folder'
import type HugoWorkbenchPlugin from '../main'
import { node, ON_COMPUTER } from '../node'
import type { HugoListRow, HugoSite, PageEntry, TranslationStatus } from '../types'
import { cleanDir, messageOf, withAncestors } from './util'

const LIST_DELAY = 2000
const RELOAD_DELAY = 1000
const READ_BATCH = 50
const CONFIG_FILE = /^(?:(?:hugo|config)\.(?:ya?ml|toml|json)|config\/.+)$/

const FALLBACK_SITE: HugoSite = {
  baseUrl: '',
  contentDir: 'content',
  defaultLanguage: 'en',
  languages: [{ key: 'en', label: 'English', weight: 1, contentDir: 'content' }],
}

/** Every content page, kept in step with the vault and with Hugo. */
export class PageStore extends Component {
  site: HugoSite
  cli: HugoCli | null = null
  version: string | null = null
  detectedBinary: string | null = null
  /** Null until the site has been found. */
  paths: SitePaths | null = null
  /** Content folders as the site names them, for files that are not in the vault. */
  siteContentDirs: string[] = ['content']
  archetypes: string[] = []
  /** False until the files have been read once. */
  ready = false

  private readonly pages = new Map<string, PageEntry>()
  private rows = new Map<string, HugoListRow>()
  private readonly anchorCache = new Map<string, Promise<Set<string> | null>>()
  private permalinks: Map<string, PageEntry> | null = null
  /** Front matter as last seen, to tell body edits from edits that matter here. */
  private readonly heads = new Map<string, string>()
  /** Latest read per path. A slower, older read finds another number here and is dropped. */
  private readonly reads = new Map<string, number>()
  private readCount = 0
  private groups: Map<string, PageEntry[]> | null = null
  private split: ReturnType<typeof splitContent> | null = null
  private generation = 0
  private readonly listeners = new Set<() => void>()
  private connectProblem: string | null = null
  private listProblem: string | null = null
  private listTimer: number | null = null
  private reloadTimer: number | null = null
  private listing: Promise<void> | null = null
  private listAgain = false

  constructor(private readonly plugin: HugoWorkbenchPlugin) {
    super()
    this.site = plugin.settings.lastSite ?? FALLBACK_SITE
  }

  /** Call once the workspace is ready: before that, Obsidian reports every existing file as new. */
  start() {
    const { vault } = this.plugin.app
    this.registerEvent(vault.on('create', (file) => this.changed(file)))
    this.registerEvent(vault.on('modify', (file) => this.changed(file)))
    this.registerEvent(vault.on('delete', (file) => this.removed(file.path)))
    // Moving a folder also reports each file inside it.
    this.registerEvent(vault.on('rename', (file, oldPath) => {
      this.removed(oldPath)
      this.changed(file)
    }))
    void this.reload()
  }

  onunload() {
    this.generation++
    this.reads.clear()
    this.listeners.clear()
    this.cli = null
    if (this.listTimer !== null) window.clearTimeout(this.listTimer)
    if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer)
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  emit() { for (const listener of [...this.listeners]) listener() }

  /** Every Markdown file in the content folders. */
  get all(): PageEntry[] { return [...this.pages.values()] }

  /** The posts, and the pages of the folders they are in. */
  get content(): ReturnType<typeof splitContent> { return this.split ??= splitContent(this.all) }

  private pagesChanged() {
    this.groups = null
    this.split = null
    this.permalinks = null
  }

  /** Why Hugo data is missing or old, in plain words. */
  get problem(): string | null { return this.connectProblem ?? this.listProblem }

  /** True while addresses may still change. */
  get updating(): boolean { return this.listTimer !== null || this.listing !== null }

  get contentDirs(): string[] {
    return [...new Set([this.site.contentDir, ...this.site.languages.map((l) => l.contentDir)].map(cleanDir))]
  }

  get(path: string): PageEntry | undefined { return this.pages.get(path) }

  pageAtUrl(url: string): PageEntry | undefined {
    const key = (value: string) => value.replace(/\/(?:index\.html)?$/, '')
    if (!this.permalinks) {
      this.permalinks = new Map()
      for (const page of this.pages.values()) {
        if (page.permalink) this.permalinks.set(key(page.permalink), page)
      }
    }
    return this.permalinks.get(key(url))
  }

  /** Read linked notes on demand and invalidate their heading IDs on the next vault edit. */
  anchors(path: string): Promise<Set<string> | null> {
    const cached = this.anchorCache.get(path)
    if (cached) return cached
    const { vault } = this.plugin.app
    const file = vault.getFileByPath(path)
    if (!file) return Promise.resolve(null)
    const pending = vault.cachedRead(file).then((text) => {
      const fm = parseFrontMatter(text)
      return fm.error ? null : headingIds(text.slice(fm.bodyStart))
    }, () => null)
    this.anchorCache.set(path, pending)
    return pending
  }

  isContent(path: string): boolean { return inContent(path, this.site) }

  build(path: string, text: string): PageEntry {
    return buildPage(path, text, this.site, this.rows.get(path.normalize('NFC')))
  }

  hasDraftStatus(path: string): boolean {
    return !this.problem && this.rows.get(path.normalize('NFC'))?.draft !== undefined
  }

  statusOf(page: PageEntry): TranslationStatus {
    this.groups ??= translationGroups([...this.content.pages, ...this.content.collections])
    return translationStatus(page, this.groups.get(translationGroup(page)) ?? [], this.site)
  }

  /** Reads the site settings, all pages and their addresses again. */
  async reload() {
    const generation = ++this.generation
    this.shortcodeList = null
    this.mountList = null
    const stale = () => generation !== this.generation
    // Asking Hugo takes a moment, so show files at once if the languages are known from last time.
    if (!this.ready && this.plugin.settings.lastSite) await this.scan(stale)
    if (stale()) return
    await this.connect(stale)
    if (stale()) return
    const archetypes = await this.readArchetypes()
    if (stale()) return
    this.archetypes = archetypes
    await this.scan(stale)
    if (stale()) return
    await this.refreshList()
  }

  async refreshList(): Promise<void> {
    if (this.listTimer !== null) window.clearTimeout(this.listTimer)
    this.listTimer = null
    if (this.listing) {
      this.listAgain = true
      return this.listing
    }
    if (!this.cli) return this.emit()
    this.listing = this.runList()
    try { await this.listing } finally {
      this.listing = null
      this.emit()
    }
  }

  /** Vault path of the site, for a phone, where there are no paths outside the vault. */
  siteFolder = ''

  toVault(sitePath: string): string | null {
    if (this.paths) return this.paths.toVault(sitePath)
    return this.siteFolder ? `${this.siteFolder}/${sitePath}` : sitePath
  }

  toSite(vaultPath: string): string | null {
    if (this.paths) return this.paths.toSite(vaultPath)
    if (!this.siteFolder) return vaultPath
    return vaultPath.startsWith(`${this.siteFolder}/`) ? vaultPath.slice(this.siteFolder.length + 1) : null
  }

  private mountList: Promise<Mount[] | null> | null = null

  private mounts() {
    if (!this.cli) return null
    return this.mountList ??= this.cli.mounts().then(parseMounts).catch(() => null)
  }

  private async readArchetypes(): Promise<string[]> {
    const mounts = await this.mounts()
    if (mounts) return mountedArchetypes(mounts)
    if (this.paths) return mountedArchetypes([{ folder: node.path.join(this.paths.siteRoot, 'archetypes'), target: 'archetypes', from: 'site' }])
    const folder = this.toVault('archetypes') + '/'
    return this.plugin.app.vault.getMarkdownFiles().flatMap(({ path }) => {
      if (!path.startsWith(folder)) return []
      return archetypeName(path.slice(folder.length)) ?? []
    }).sort()
  }

  /** Static and content files have output addresses. Assets need a render hook. */
  async isPublished(address: string, tree: 'assets' | 'static' | 'published' = 'published'): Promise<boolean> {
    if (!address || /[\\\0:]/.test(address) || address.split('/').some((part) => part === '..')) return false
    const dirs = tree === 'published' ? ['static', ...this.siteContentDirs] : [tree]
    if (!ON_COMPUTER) {
      const { vault } = this.plugin.app
      if (tree === 'published' && !vault.getFolderByPath(this.toVault('static') ?? '')) return true
      const roots = tree === 'published' ? [this.toVault('static'), ...this.contentDirs] : [this.toVault(tree)]
      return roots.some((dir) => dir !== null && vault.getFileByPath(dir ? `${dir}/${address}` : address) !== null)
    }
    const { paths } = this
    if (!paths) return false
    const mounts = await this.mounts()
    if (mounts?.length) return mountedFile(mounts, address, tree)
    const places = dirs.map((dir) => node.path.join(paths.siteRoot, dir, address))
    return (await Promise.all(places.map((place) => node.fs.promises.stat(place).then((f) => f.isFile(), () => false)))).includes(true)
  }

  private shortcodeList: Promise<Shortcode[]> | null = null

  /** Everything between {{< and >}} that this site knows. Read when first asked for, and again after a template changed. */
  shortcodes(): Promise<Shortcode[]> { return this.shortcodeList ??= this.readShortcodes() }

  private async readShortcodes(): Promise<Shortcode[]> {
    const { adapter } = this.plugin.app.vault
    const mounts = await this.mounts()
    if (mounts) return combineShortcodes(await findShortcodes(diskFiles, mounts), HUGO_SHORTCODES)
    // Without Hugo, take the usual folders.
    const { paths } = this
    const root = paths ? paths.siteRoot.replaceAll('\\', '/') : this.siteFolder
    const inSite = (path: string) => (root ? `${root}/${path}` : path)
    const source = paths ? diskFiles : { list: (folder: string) => adapter.list(folder), read: (path: string) => adapter.read(path) }
    const themes = await source.list(inSite('themes')).then(({ folders }) => folders, () => [])
    const folders: Mount[] = [{ folder: inSite('layouts'), target: 'layouts', from: 'site' }, ...themes.map((theme) => ({ folder: `${theme}/layouts`, target: 'layouts', from: 'theme' as const, module: theme.slice(theme.lastIndexOf('/') + 1) }))]
    return combineShortcodes(await findShortcodes(source, folders), HUGO_SHORTCODES)
  }

  private async runList() {
    do {
      this.listAgain = false
      const { cli } = this
      if (!cli) return
      try {
        const rows = await cli.list()
        if (cli !== this.cli) continue
        // Hugo reports names as the disk stores them, which on a Mac may be decomposed. Obsidian composes them.
        this.rows = new Map(rows.map((row) => [this.toVault(row.path)?.normalize('NFC') ?? '', row]))
        this.listProblem = null
      } catch (e) {
        if (cli !== this.cli) continue
        this.listProblem = `Hugo could not list the pages, so addresses may be missing or old. ${messageOf(e)}`
      }
      for (const [path, page] of this.pages) {
        const row = this.rows.get(path.normalize('NFC'))
        // Cascades can change a child's draft status without changing its own file.
        if (row?.draft !== undefined && row.draft !== page.draft) {
          this.pages.set(path, this.build(path, this.heads.get(path) ?? ''))
          continue
        }
        this.pages.set(path, { ...page, permalink: row?.permalink || null, ...(row ? pageDates(row, {}) : {}) })
      }
      this.pagesChanged()
    } while (this.listAgain)
  }

  /** On a phone there is no Hugo to ask, but its answers from a computer come along with synced settings. */
  private async connectWithoutHugo(stale: () => boolean) {
    const { app: { vault }, settings } = this.plugin
    let site = settings.lastSite
    let problem: string | null = null
    if (!site) {
      const { adapter } = vault
      try {
        site = await readSite({ list: (folder) => adapter.list(folder || '/'), read: (path) => adapter.read(path) })
        if (!site) problem = 'No Hugo config file was found in this vault, so the languages of your site are unknown.'
      } catch (e) {
        problem = `The settings of your site could not be read. ${messageOf(e)}`
      }
      if (problem) problem += ' To fix this, open the vault with this plugin on your computer once and sync its settings.'
    }
    if (stale()) return
    this.connectProblem = problem
    const contentDir = vault.getFolderByPath('content') ? 'content' : ''
    this.site = site ?? { ...FALLBACK_SITE, contentDir, languages: FALLBACK_SITE.languages.map((l) => ({ ...l, contentDir })) }
    // The site is the folder above its content folder, which may be split by language.
    const above = withAncestors(this.site.contentDir).slice(0, -1).reverse()
    this.siteFolder = above.find((dir) => ['static', 'archetypes', 'layouts', 'themes'].some((name) => vault.getFolderByPath(`${dir}/${name}`))) ?? (above.length === 1 && !vault.getFolderByPath('static') ? above[0]! : '')
  }

  private async connect(stale: () => boolean) {
    if (!ON_COMPUTER) return this.connectWithoutHugo(stale)
    const { settings } = this.plugin
    let cli: HugoCli | null = null
    let version: string | null = null
    let binary: string | null = null
    let site: HugoSite | null = null
    let problem: string | null = null
    let paths: SitePaths | null = null
    let siteContentDirs: string[] | null = null
    let step = 'Hugo could not read this site\'s settings. '
    try {
      const { adapter } = this.plugin.app.vault
      if (!(adapter instanceof FileSystemAdapter)) throw new Error('The vault is not a folder on this computer.')
      const vaultRoot = adapter.getBasePath()
      step = ''
      paths = new SitePaths(vaultRoot, await findSite(vaultRoot, settings.siteFolder))
      step = 'Hugo could not read this site\'s settings. '
      const hugoPath = await this.plugin.adoptHugoPath()
      binary = await findHugo(hugoPath)
      if (binary) {
        const candidate = new HugoCli(binary, paths.siteRoot)
        version = await candidate.version()
        if (isOldHugo(version)) {
          step = ''
          throw new Error(`Found Hugo ${shortVersion(version)} at ${binary}. Install Hugo ${OLDEST_HUGO} or later, or choose a newer Hugo path.`)
        }
        cli = candidate
        const own = await cli.site()
        siteContentDirs = [...new Set([own.contentDir, ...own.languages.map((l) => l.contentDir)])]
        site = paths.siteInVault(own)
      } else {
        const languages = settings.lastSite ? '' : 'the languages are unknown, and '
        problem = hugoPath
          ? `Hugo was not found at ${hugoPath}. Correct the Hugo path in the settings, or clear it to search automatically.`
          : 'Hugo was not found. Install it, or set the Hugo path in the settings.'
        problem += ` Until then ${languages}there are no page addresses, new posts or preview.`
      }
    } catch (e) {
      problem = step + messageOf(e)
    }
    if (stale()) return
    this.cli = cli
    this.mountList = null
    this.detectedBinary = binary
    this.version = version
    this.connectProblem = problem
    this.paths = paths
    if (siteContentDirs) this.siteContentDirs = siteContentDirs
    if (!site) {
      // Without Hugo, assume the usual folder in a site that is not the vault itself.
      if (paths && !settings.lastSite) {
        const contentDir = paths.toVault('content') ?? ''
        this.site = { ...FALLBACK_SITE, contentDir, languages: FALLBACK_SITE.languages.map((l) => ({ ...l, contentDir })) }
      }
      return
    }
    this.site = site
    if (JSON.stringify(settings.lastSite) !== JSON.stringify(site)) {
      settings.lastSite = site
      await this.plugin.saveSettings()
    }
  }

  private async scan(stale: () => boolean) {
    const files = this.plugin.app.vault.getMarkdownFiles().filter((file) => this.isContent(file.path))
    const paths = new Set(files.map((file) => file.path))
    for (const path of [...this.pages.keys()]) if (!paths.has(path)) this.forget(path)
    for (let i = 0; i < files.length; i += READ_BATCH) {
      await Promise.all(files.slice(i, i + READ_BATCH).map((file) => this.read(file)))
      if (stale()) return
    }
    this.ready = true
    this.emit()
  }

  /** Returns whether anything outside the body changed. */
  private async read(file: TFile): Promise<boolean> {
    const { path } = file
    this.anchorCache.delete(path)
    const id = ++this.readCount
    this.reads.set(path, id)
    let text: string
    try {
      text = await this.plugin.app.vault.cachedRead(file)
    } catch (e) {
      // The file can vanish between the event and the read; the delete event tidies up.
      console.warn(`Hugo Workbench could not read ${path}`, e)
      return false
    }
    if (this.reads.get(path) !== id || file.path !== path) return false
    const head = text.slice(0, parseFrontMatter(text).bodyStart)
    const changed = this.heads.get(path) !== head || !this.pages.has(path)
    this.heads.set(path, head)
    this.pages.set(path, this.build(path, text))
    this.pagesChanged()
    return changed
  }

  private affectsSite(path: string) {
    const relative = this.toSite(path)
    return !!relative && (CONFIG_FILE.test(relative) || /(?:^|\/)archetypes(?:\/|$)/.test(relative))
  }

  private changed(file: TAbstractFile) {
    if (this.affectsSite(file.path)) this.scheduleReload()
    this.checkShortcodes(file.path)
    if (!(file instanceof TFile) || !this.isContent(file.path)) return
    void this.read(file).then((changed) => { if (changed) this.scheduleList() })
  }

  private removed(path: string) {
    if (this.affectsSite(path)) this.scheduleReload()
    this.checkShortcodes(path)
    const known = this.pages.has(path)
    this.forget(path)
    if (known) this.scheduleList()
  }

  private checkShortcodes(path: string) {
    if (!/(?:^|\/)_?shortcodes\//.test(path)) return
    this.shortcodeList = null
    this.emit()
  }

  private forget(path: string) {
    this.pages.delete(path)
    this.heads.delete(path)
    this.anchorCache.delete(path)
    this.reads.delete(path)
    this.pagesChanged()
  }

  private scheduleList() {
    if (this.cli) {
      if (this.listTimer !== null) window.clearTimeout(this.listTimer)
      this.listTimer = window.setTimeout(() => void this.refreshList(), LIST_DELAY)
    }
    this.emit()
  }

  private scheduleReload() {
    if (this.reloadTimer !== null) window.clearTimeout(this.reloadTimer)
    this.reloadTimer = window.setTimeout(() => {
      this.reloadTimer = null
      void this.reload()
    }, RELOAD_DELAY)
  }
}
