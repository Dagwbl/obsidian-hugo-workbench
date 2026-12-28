import { DEFAULT_TAXONOMIES } from '../core/pages'
import { diagnostics, generatedPages } from './diagnostics'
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
  return diagnostics(log).filter((entry) => entry.level === 'error').map((entry) => entry.message).join('\n')
}

export const OLDEST_HUGO = '0.160.0'

/** Locally built Hugo binaries may not report a version. */
export function isOldHugo(version: string): boolean {
  const [, major, minor] = /\bv(\d+)\.(\d+)/.exec(version) ?? []
  const [oldMajor, oldMinor] = OLDEST_HUGO.split('.').map(Number) as [number, number]
  return !!major && (+major < oldMajor || (+major === oldMajor && +minor! < oldMinor))
}

/** "0.160.0" from the output of "hugo version", which also names the build. */
export const shortVersion = (version: string) => /\bv(\d+(?:\.\d+)+)/.exec(version)?.[1] ?? version

export class HugoCli {
  constructor(readonly binary: string, readonly siteRoot: string) {}

  async version(): Promise<string> {
    return (await this.run(['version'])).trim()
  }

  async site(): Promise<HugoSite> {
    // Without --printZero Hugo omits languages that use all the defaults.
    const json = await this.run(['config', '--format', 'json', '--printZero'])
    const site = parseHugoConfig(json)
    const hooks = await findHooks(this.siteRoot, readConfig(json))
    // A template of the site's own is free to do what it likes, so give it the benefit of the doubt.
    return { ...site, renders: { ...site.renders, links: site.renders?.links || hooks.link, images: site.renders?.images || hooks.image, ...(hooks.heading ? { customHeadings: true } : {}), callouts: hooks.blockquote } }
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

  /** Keep Hugo's structured log even if the build fails. No output goes to the publish directory. */
  async diagnose(signal?: AbortSignal) {
    const { stdout, stderr, error } = await this.execute(['--renderToMemory', '--printPathWarnings', '--printI18nWarnings'], signal)
    return { findings: diagnostics(stderr, error?.message), generated: error ? undefined : generatedPages(stdout) }
  }

  async duplicatePaths(): Promise<string[]> {
    const { findings } = await this.diagnose()
    const errors = findings.filter((item) => item.level === 'error')
    if (errors.length) throw new Error(errors.map((item) => item.message).join('\n'))
    return findings.filter((item) => /^Duplicate target paths?:/i.test(item.message)).map((item) => item.message)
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

  private async run(args: string[]): Promise<string> {
    const { stdout, stderr, error } = await this.execute(args)
    if (error) throw new Error(hugoErrors(stderr) || stderr.trim() || error.message)
    return stdout
  }

  private execute(args: string[], signal?: AbortSignal) {
    return new Promise<{ stdout: string; stderr: string; error: Error | null }>((resolve) => {
      const options = {
        cwd: this.siteRoot, env: toolEnv(this.binary), encoding: 'utf8', maxBuffer: Infinity, windowsHide: true, signal,
      } as const
      node.childProcess.execFile(this.binary, args, options, (error, stdout, stderr) => {
        resolve({ stdout, stderr, error })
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
  const draft = column('draft')
  const publishDate = column('publishDate'), expiryDate = column('expiryDate')
  return rows.filter((row) => path(row)).map((row) => ({
    path: path(row).replaceAll('\\', '/'), permalink: permalink(row), kind: kind(row), section: section(row),
    draft: /^(true|false)$/.test(draft(row)) ? draft(row) === 'true' : undefined,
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
    renderhooks?: { link?: { useembedded?: string }; image?: { useembedded?: string } }
    parser?: { autoheadingid?: boolean; autoidtype?: string }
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
async function findHooks(siteRoot: string, { module, themesdir }: RawConfig): Promise<{ link: boolean; image: boolean; heading: boolean; blockquote: boolean }> {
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
  return { link: has('link'), image: has('image'), heading: has('heading'), blockquote: has('blockquote') }
}

export function parseHugoConfig(json: string): HugoSite {
  const raw = readConfig(json)
  const contentDir = cleanDir(raw.contentdir || 'content')
  const publishDir = cleanDir(raw.publishdir || 'public')
  const defaultLanguage = raw.defaultcontentlanguage || 'en'
  const { renderhooks, parser } = raw.markup?.goldmark ?? {}

  // Hugo reports language directories as mounts. On mobile we also read the raw config directly.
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
    contentDir: languages.find((l) => l.key === defaultLanguage)?.contentDir ?? contentDir,
    defaultLanguage, languages,
    ...(raw.mainsections?.length ? { mainSections: raw.mainsections } : {}),
    ...(!usual ? { taxonomies } : {}),
    ...(publishDir !== 'public' ? { publishDir } : {}),
    ...(raw.buildfuture ? { buildFuture: true } : {}),
    ...(raw.buildexpired ? { buildExpired: true } : {}),
    renders: {
      links: ['always', 'fallback'].includes(renderhooks?.link?.useembedded ?? ''),
      images: ['always', 'fallback'].includes(renderhooks?.image?.useembedded ?? ''),
      ...(parser?.autoheadingid === false || (parser?.autoidtype && parser.autoidtype !== 'github') ? { customHeadings: true } : {}),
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
