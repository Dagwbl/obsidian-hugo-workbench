import { DEFAULT_TAXONOMIES } from '../core/pages'
import { node } from '../node'
import type { Env } from '../node'
import type { HugoListRow, HugoSite, LanguageInfo } from '../types'

const onWindows = () => node.process.platform === 'win32'

/** Apps launched from the Dock or a desktop menu do not get the shell's PATH. */
function installDirs(): string[] {
  const home = node.os.homedir()
  if (!onWindows()) {
    return ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin', node.path.join(home, 'go/bin'), node.path.join(home, '.local/bin')]
  }
  const local = node.process.env.LOCALAPPDATA ?? node.path.join(home, 'AppData/Local')
  return [
    node.path.join(local, 'Microsoft/WinGet/Links'),
    node.path.join(home, 'scoop/shims'),
    node.path.join(node.process.env.ProgramData ?? 'C:/ProgramData', 'chocolatey/bin'),
    node.path.join(node.process.env.ProgramFiles ?? 'C:/Program Files', 'Hugo/bin'),
    'C:/Hugo/bin',
    node.path.join(home, 'go/bin'),
  ]
}

function pathDirs(): string[] {
  return (node.process.env.PATH ?? '').split(node.path.delimiter).filter((dir) => node.path.isAbsolute(dir))
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    await node.fs.promises.access(path, node.fs.constants.X_OK)
    return (await node.fs.promises.stat(path)).isFile()
  } catch {
    return false
  }
}

/** Configured path if set, else the first hugo found on PATH or in the usual install folders. Null if none. */
export async function findHugo(configured: string): Promise<string | null> {
  const wanted = configured.trim().replace(/^~(?=[\\/])/, () => node.os.homedir())
  if (wanted) return await isExecutable(wanted) ? wanted : null
  return findProgram('hugo')
}

export async function findProgram(name: string): Promise<string | null> {
  for (const dir of [...pathDirs(), ...installDirs()]) {
    const path = node.path.join(dir, onWindows() ? `${name}.exe` : name)
    if (await isExecutable(path)) return path
  }
  return null
}

/** Environment for Hugo and Git, which look for sass, go or credential helpers on PATH. */
export function toolEnv(binary: string): Env {
  const dirs = [...pathDirs(), node.path.dirname(binary), ...installDirs()]
  return { ...node.process.env, PATH: [...new Set(dirs)].join(node.path.delimiter) }
}

/** The ERROR entries in Hugo's log output, with their continuation lines. Empty when there are none. */
export function hugoErrors(log: string): string {
  const entries: string[] = []
  let inError = false
  for (const line of log.split(/\r?\n/)) {
    const level = /^(ERROR|WARN|INFO|DEBUG)\s+/.exec(line)
    if (level) {
      inError = level[1] === 'ERROR'
      if (inError) entries.push(line.slice(level[0].length))
    } else if (inError) {
      entries[entries.length - 1] += `\n${line}`
    }
  }
  const messages = [...new Set(entries.map((entry) => entry.trimEnd()))]
  const useful = messages.filter((message) => !/^logged \d+ error\(s\)$/.test(message))
  return (useful.length ? useful : messages).join('\n')
}

/** Before 0.154 or so, Hugo gave its reason for stopping as an "Error:" line on standard output. */
export function finalError(stdout: string): string {
  return /^Error: (?:command error: )?([\s\S]*)/m.exec(stdout)?.[1]?.trim() ?? ''
}

/** The oldest version the tests pass with. */
export const OLDEST_HUGO = '0.140'

/** Whether this output of "hugo version" is older than another version, by default the oldest that we test with. Unknown versions, such as own builds, are not. */
export function isOldHugo(version: string, oldest = OLDEST_HUGO): boolean {
  const [, major, minor] = /\bv(\d+)\.(\d+)/.exec(version) ?? []
  const [oldMajor, oldMinor] = oldest.split('.').map(Number) as [number, number]
  return !!major && (+major < oldMajor || (+major === oldMajor && +minor! < oldMinor))
}

/** "0.150.0" from the output of "hugo version", which also names the build. */
export const shortVersion = (version: string) => /\bv(\d+(?:\.\d+)+)/.exec(version)?.[1] ?? version

export class HugoCli {
  constructor(readonly binary: string, readonly siteRoot: string) {}

  async version(): Promise<string> {
    return (await this.run(['version'])).trim()
  }

  async site(): Promise<HugoSite> {
    const json = await this.run(['config', '--format', 'json'])
    const site = parseHugoConfig(json)
    const hooks = await findHooks(this.siteRoot, readConfig(json))
    // A template of the site's own is free to do what it likes, so give it the benefit of the doubt.
    return { ...site, renders: { ...site.renders, links: site.renders?.links || hooks.link, callouts: hooks.blockquote } }
  }

  /** Where the site and its themes keep their files, as Hugo prints it. */
  mounts(): Promise<string> { return this.run(['config', 'mounts']) }

  async list(): Promise<HugoListRow[]> {
    return parseHugoList(await this.run(['list', 'all']))
  }

  /** Builds the site as it would be published, without writing it anywhere. Rejects with Hugo's errors. */
  async check(): Promise<void> {
    await this.run(['--renderToMemory'])
  }

  /** `path` is vault-relative and includes the content dir. Rejects with Hugo's own message; never overwrites. */
  async newContent(path: string, archetype = ''): Promise<void> {
    const { languages } = await this.site()
    const inContent = languages.some(({ contentDir }) => path.startsWith(`${contentDir}/`))
    if (!inContent || path.includes('\\') || path.split('/').includes('..')) {
      throw new Error(`"${path}" is not inside a content folder of this site.`)
    }
    const target = node.path.join(this.siteRoot, path)
    if (await node.fs.promises.lstat(target).catch(() => null)) throw new Error(`${path} already exists.`)

    // The content dir stays in the argument: without it Hugo may pick another language's folder.
    const failure = await this.run(['new', 'content', ...(archetype ? ['--kind', archetype] : []), '--', path]).then(() => null, (error: Error) => error)
    const created = await node.fs.promises.stat(target).catch(() => null)
    // Hugo also exits 1 for unrelated site errors after writing a good file.
    if (created?.isFile() && !isUnfinished(await node.fs.promises.readFile(target, 'utf8'))) return
    // Leaving the unfinished file would block the next attempt.
    if (created?.isFile()) await node.fs.promises.unlink(target)
    throw failure ?? new Error(`Hugo did not create ${path}.`)
  }

  private run(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const options = {
        cwd: this.siteRoot, env: toolEnv(this.binary), encoding: 'utf8', maxBuffer: Infinity, windowsHide: true,
      } as const
      node.childProcess.execFile(this.binary, args, options, (error, stdout, stderr) => {
        if (error) reject(new Error(hugoErrors(stderr) || stderr.trim() || finalError(stdout) || error.message))
        else resolve(stdout)
      })
    })
  }
}

/** Hugo writes an empty or never-published placeholder first, and leaves it when the site or archetype is broken. */
function isUnfinished(text: string): boolean {
  return !text.trim() || (/Content Placeholder/.test(text) && /render["']?\s*[:=]\s*["']?never/.test(text))
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  const cell = /(?:"((?:[^"]|"")*)"|([^,\r\n]*))(,|\r?\n|$)/y
  while (cell.lastIndex < text.length) {
    const match = cell.exec(text)
    if (!match) throw new Error('Hugo printed a page list that cannot be read.')
    row.push(match[1] !== undefined ? match[1].replaceAll('""', '"') : match[2] ?? '')
    if (match[3] === ',' && cell.lastIndex < text.length) continue
    rows.push(row)
    row = []
  }
  return rows
}

export function parseHugoList(csv: string): HugoListRow[] {
  const start = csv.search(/^(?=.*\bpath\b)(?=.*\bpermalink\b)[\w,]+\r?$/m)
  if (start < 0) throw new Error('Hugo did not print a page list.')
  const [header = [], ...rows] = parseCsv(csv.slice(start))
  const column = (name: string) => {
    const index = header.indexOf(name)
    return (row: string[]) => row[index] ?? ''
  }
  const path = column('path'), permalink = column('permalink'), kind = column('kind'), section = column('section')
  const publishDate = column('publishDate'), expiryDate = column('expiryDate')
  return rows.filter((row) => path(row)).map((row) => ({
    path: path(row).replaceAll('\\', '/'), permalink: permalink(row), kind: kind(row), section: section(row),
    publishDate: publishDate(row), expiryDate: expiryDate(row),
  }))
}

interface RawMount {
  source?: string
  target?: string
  lang?: string
  sites?: { matrix?: { languages?: string[] | null } }
}

interface RawConfig {
  baseurl?: string
  contentdir?: string
  publishdir?: string
  defaultcontentlanguage?: string
  mainsections?: string[] | null
  buildfuture?: boolean
  /** From the singular name to the plural, which is what the front matter uses. */
  taxonomies?: Record<string, string> | null
  buildexpired?: boolean
  themesdir?: string
  markup?: { goldmark?: {
    // "enabledefault" before 0.148.
    renderhooks?: { link?: { useembedded?: string; enabledefault?: boolean } }
    extensions?: { extras?: { mark?: { enable?: boolean } } | null }
  } }
  languages?: Record<string, {
    label?: string; languagename?: string; weight?: number; contentdir?: string; disabled?: boolean
    taxonomies?: Record<string, string> | null
  }> | null
  module?: { mounts?: RawMount[] | null; imports?: { path?: string }[] | null } | null
}

function cleanDir(dir: string): string {
  return dir.replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '')
}

function readConfig(json: string): RawConfig {
  try {
    return JSON.parse(json.slice(Math.max(0, json.search(/^\{/m)))) as RawConfig
  } catch {
    throw new Error('Hugo printed a config that cannot be read.')
  }
}

/** Whether the site or its themes bring templates for links and callouts. True as well when a theme is not here to look at. */
async function findHooks(siteRoot: string, { module, themesdir }: RawConfig): Promise<{ link: boolean; blockquote: boolean }> {
  const folders = (module?.mounts ?? []).filter((mount) => mount.source && mount.target?.startsWith('layouts')).map((mount) => node.path.resolve(siteRoot, mount.source!))
  if (!folders.length) folders.push(node.path.join(siteRoot, 'layouts'))
  let unknown = false
  for (const { path } of module?.imports ?? []) {
    if (!path) continue
    const places = [node.path.resolve(siteRoot, themesdir || 'themes', path), node.path.join(siteRoot, '_vendor', path)]
    const found = (await Promise.all(places.map((place) => node.fs.promises.stat(place).then(() => [place], () => [])))).flat()[0]
    if (found) folders.push(node.path.join(found, 'layouts'))
    else unknown = true
  }
  const files = (await Promise.all(folders.map((folder) => node.fs.promises.readdir(folder, { recursive: true }).catch(() => [])))).flat()
  const has = (name: string) => unknown || files.some((file) => new RegExp(`(?:^|[\\\\/])_markup[\\\\/]render-${name}(?:[-.][^\\\\/]*)?$`).test(file))
  return { link: has('link'), blockquote: has('blockquote') }
}

export function parseHugoConfig(json: string): HugoSite {
  const raw = readConfig(json)
  const contentDir = cleanDir(raw.contentdir || 'content')
  const publishDir = cleanDir(raw.publishdir || 'public')
  const defaultLanguage = raw.defaultcontentlanguage || 'en'
  const link = raw.markup?.goldmark?.renderhooks?.link

  // Recent versions leave languages.x.contentdir out and list it as a mount instead.
  const mounts = (raw.module?.mounts ?? []).filter((mount) => mount.source && mount.target === 'content')
  const mountLanguages = (mount: RawMount) => mount.sites?.matrix?.languages ?? (mount.lang ? [mount.lang] : [])
  const dirFor = (key: string) =>
    (mounts.find((mount) => mountLanguages(mount).includes(key))
      ?? mounts.find((mount) => !mountLanguages(mount).length))?.source ?? contentDir

  const languages = Object.entries(raw.languages ?? {})
    .filter(([, language]) => !language.disabled)
    .map(([key, language]): LanguageInfo => ({
      key,
      label: language.label || language.languagename || key,
      weight: language.weight ?? 0,
      contentDir: cleanDir(language.contentdir || dirFor(key)),
    }))
    // Like Hugo: no weight goes last, ties by key.
    .sort((a, b) => (a.weight || Infinity) - (b.weight || Infinity) || (a.key < b.key ? -1 : 1))
  if (!languages.length) {
    languages.push({ key: defaultLanguage, label: defaultLanguage, weight: 0, contentDir: cleanDir(dirFor(defaultLanguage)) })
  }
  // A language can have its own.
  const taxonomies = [...new Set([raw, ...Object.values(raw.languages ?? {})].flatMap((part) => Object.values(part.taxonomies ?? {})))]
  const usual = !raw.taxonomies || (taxonomies.length === DEFAULT_TAXONOMIES.length && DEFAULT_TAXONOMIES.every((name) => taxonomies.includes(name)))
  return {
    baseUrl: raw.baseurl ?? '',
    // Older versions report another language's folder as the main one.
    contentDir: languages.find((l) => l.key === defaultLanguage)?.contentDir ?? contentDir,
    defaultLanguage, languages,
    ...(raw.mainsections?.length ? { mainSections: raw.mainsections } : {}),
    ...(!usual ? { taxonomies } : {}),
    ...(publishDir !== 'public' ? { publishDir } : {}),
    ...(raw.buildfuture ? { buildFuture: true } : {}),
    ...(raw.buildexpired ? { buildExpired: true } : {}),
    renders: {
      links: link?.enabledefault === true || ['always', 'fallback'].includes(link?.useembedded ?? ''),
      highlights: raw.markup?.goldmark?.extensions?.extras?.mark?.enable === true,
    },
  }
}

/** Moves a permalink from the site's base URL to the running server's. */
export function previewUrl(permalink: string, baseUrl: string, serverUrl: string): string {
  const base = baseUrl.replace(/\/*$/, '/')
  const server = serverUrl.replace(/\/*$/, '/')
  if (`${permalink}/` === base) return server
  if (permalink.startsWith(base)) return server + permalink.slice(base.length)
  const { pathname, search, hash } = new URL(permalink, server)
  return new URL(pathname + search + hash, server).href
}
