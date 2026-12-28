import type { HugoSite, PageEntry } from '../types'
import { contentRelative, pageState } from './pages'
import { headingId, headingIds } from './headings'
import { findSyntax } from './syntax'
import type { Finding, SyntaxKind } from './syntax'

export type ContentCheck = 'comments' | 'wikilinks' | 'links' | 'highlights' | 'callouts'

export interface Fix {
  start: number
  end: number
  text: string
  /** A file to copy next to the post first. Vault paths. */
  copy?: { from: string; to: string }
}

export interface ContentProblem {
  check: ContentCheck
  /** Errors are what readers should never see; warnings only look wrong. */
  level: 'error' | 'warn'
  line: number
  snippet: string
  message: string
  fix?: Fix
  /** It can be fixed once the post has a folder of its own for its images. */
  needsFolder?: boolean
}

/** What the checks need to know about the vault and the site. */
export interface ContentContext {
  page: PageEntry
  site: HugoSite
  now: number
  ignored: readonly ContentCheck[]
  pageAt(path: string): PageEntry | undefined
  /** Whether the vault has this file. */
  exists(path: string): boolean
  /** The file Obsidian would open for a link, as a vault path. */
  resolve(link: string): string | null
  /** The address of a file in the static folder, without the site's base path. */
  staticAddress(path: string): string | null
  /** Whether the site publishes a file at this address, given without its first slash. */
  isPublished(address: string, tree?: 'assets' | 'static' | 'published'): Promise<boolean>
  /** Known public URLs, including pages whose slug differs from their filename. */
  pageAtUrl?(url: string): PageEntry | undefined
  anchors?(path: string): Promise<Set<string> | null>
  /** Where a file goes in a folder, and whether it still has to be copied there. */
  place(path: string, folder: string): Promise<{ path: string; copy: boolean }>
}

const CHECKS: Record<SyntaxKind, ContentCheck> = {
  comment: 'comments', wikilink: 'wikilinks', embed: 'wikilinks', highlight: 'highlights', callout: 'callouts', link: 'links', image: 'links',
}

export const IMAGE = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i
export const FILE = /\.(?:3gp|flac|m4a|mkv|mov|mp3|mp4|ogg|ogv|pdf|wav|webm|zip)$/i

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const encode = (path: string) => encodeURI(path).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const escapeText = (text: string) => text.replace(/[[\]]/g, '\\$&')

/** Follows "." and "..". Null when it leaves the top. */
function join(folder: string, relative: string): string | null {
  const parts = relative.startsWith('/') ? [] : folder.split('/').filter(Boolean)
  for (const part of relative.split('/')) {
    if (part === '..') { if (parts.pop() === undefined) return null }
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

function relativeTo(folder: string, path: string): string {
  const from = folder.split('/').filter(Boolean)
  const to = path.split('/')
  let shared = 0
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++
  return '../'.repeat(from.length - shared) + to.slice(shared).join('/')
}

export { headingId } from './headings'

export const basePath = (site: HugoSite) => { try { return new URL(site.baseUrl, 'https://localhost').pathname.replace(/\/$/, '') } catch { return '' } }

/** The folder whose files belong to the page, or null. */
const ownFolder = (page: PageEntry) => page.kind === 'collection' ? parentOf(page.path) : page.bundle

/** Everything in a post that readers would see broken, with a fix where there is a safe one. */
export async function checkContent(source: string, bodyStart: number, context: ContentContext): Promise<ContentProblem[]> {
  const { site, ignored } = context
  const problems: ContentProblem[] = []
  let local: Set<string> | undefined
  const anchors = (path: string) => path === context.page.path
    ? Promise.resolve(local ??= headingIds(source.slice(bodyStart)))
    : context.anchors?.(path) ?? Promise.resolve(null)
  const current = { ...context, anchors }
  for (const finding of findSyntax(source, bodyStart)) {
    const check = CHECKS[finding.kind]
    if (ignored.includes(check)) continue
    const result = await inspect(finding, current, site)
    if (result) problems.push({ check, level: finding.kind === 'comment' ? 'error' : 'warn', line: finding.line, snippet: finding.snippet, ...result })
  }
  return problems
}

type Result = Pick<ContentProblem, 'message' | 'fix' | 'needsFolder'>

async function inspect(finding: Finding, context: ContentContext, { renders }: HugoSite): Promise<Result | null> {
  switch (finding.kind) {
    case 'comment': return { message: 'Readers can see this comment. Hugo does not hide it as Obsidian does.' }
    case 'highlight': return renders?.highlights ? null : { message: 'The equals signs show up as text. Hugo can highlight if you turn on its "mark" extension.' }
    // Without news from the theme, assume that it can.
    case 'callout': return renders?.callouts === false ? { message: 'This callout becomes a plain quote. Your theme has no template for callouts.' } : null
    case 'wikilink': return wikilink(finding, context)
    case 'embed': return embed(finding, context)
    case 'link': return IMAGE.test(finding.target) || FILE.test(finding.target) ? resource(finding, context) : markdownLink(finding, context)
    case 'image': return resource(finding, context)
  }
}

/** The address to write for a link to another page. */
function pageAddress(to: PageEntry, anchor: string, { page, site }: ContentContext): string {
  if (to.language === page.language && site.renders?.links !== false) return encode(relativeTo(parentOf(page.path), to.path)) + anchor
  // Works in every version and theme, and stops the build when the page is gone.
  const path = `"/${contentRelative(to.path, site)}${anchor}"`
  return to.language === page.language ? `{{< relref ${path} >}}` : `{{< relref path=${path} lang="${to.language}" >}}`
}

function notLive(to: PageEntry, { page, site, now }: ContentContext): string | null {
  // Two drafts can be written side by side.
  if (pageState(page, site, now) !== 'live') return null
  const state = pageState(to, site, now)
  if (state === 'live' || state === 'unknown') return null
  return `"${to.title}" is ${state === 'draft' ? 'a draft' : state === 'scheduled' ? 'not published yet' : 'expired'}, so this link leads nowhere.`
}

async function wikilink({ start, end, target, heading, alias }: Finding, context: ContentContext): Promise<Result> {
  const shown = 'Hugo shows this link as plain text.'
  if (heading.startsWith('^')) return { message: `${shown} Hugo cannot link to an Obsidian block ID.` }
  const id = headingId(heading.slice(heading.lastIndexOf('#') + 1))
  if (!target) {
    if (!id) return { message: shown }
    const missing = await anchorProblem(context.page, id, context)
    if (missing) return { message: `${shown} ${missing.message}` }
    return { message: shown, fix: { start, end, text: `[${escapeText(alias || heading)}](#${id})` } }
  }
  const path = context.resolve(target)
  if (!path) return { message: `${shown} There is no note called "${target}".` }
  const to = context.pageAt(path)
  if (!to) return { message: `${shown} ${path} is not a page of your site.` }
  const dead = notLive(to, context)
  if (dead) return { message: `${shown} ${dead}` }
  const missing = await anchorProblem(to, id, context)
  if (missing) return { message: `${shown} ${missing.message}` }
  const text = alias || (/^_?index$/i.test(nameOf(target)) ? to.title : nameOf(target))
  return { message: shown, fix: { start, end, text: `[${escapeText(text)}](${pageAddress(to, id ? '#' + id : '', context)})` } }
}

/** Points to a file in a way that works in Obsidian and on the site. */
async function fileFix(path: string, context: ContentContext): Promise<{ address: string; copy?: Fix['copy'] } | null> {
  const { page, site } = context
  const inStatic = context.staticAddress(path)
  if (inStatic !== null) return { address: encode(`${basePath(site)}/${inStatic}`) }
  const folder = ownFolder(page)
  if (folder === null) return null
  if (path.startsWith(`${folder}/`)) return { address: encode(relativeTo(folder, path)) }
  const { path: to, copy } = await context.place(path, folder)
  return { address: encode(nameOf(to)), ...(copy ? { copy: { from: path, to } } : {}) }
}

const FOLDER_FIRST = 'The post needs its own folder before the file can go with it.'

async function embed({ start, end, target, alias }: Finding, context: ContentContext): Promise<Result> {
  const path = context.resolve(target)
  const isImage = IMAGE.test(path ?? target)
  const shown = isImage ? 'Hugo shows this as text, not as an image.' : 'Hugo shows this as text.'
  if (!path) return { message: `${shown} ${target || 'The file'} was not found.` }
  if (!isImage && !FILE.test(path)) return { message: `${shown} It cannot put one note inside another.` }
  const fixed = await fileFix(path, context)
  if (!fixed) return { message: `${shown} ${FOLDER_FIRST}`, needsFolder: true }
  // "300" and "300x200" are sizes, which Markdown cannot say.
  const label = alias.split('|').filter((part) => !/^\d+(?:x\d+)?$/.test(part.trim())).join(' ').trim()
  const text = isImage ? `![${escapeText(label)}](${fixed.address})` : `[${escapeText(label || nameOf(path))}](${fixed.address})`
  return { message: shown, fix: { start, end, text, ...(fixed.copy ? { copy: fixed.copy } : {}) } }
}

async function anchorProblem(to: PageEntry, heading: string, context: ContentContext): Promise<Result | null> {
  if (!heading || context.site.renders?.customHeadings || /^(?:top$|fn:|fnref:|:~:text=)/.test(heading)) return null
  const ids = await context.anchors?.(to.path)
  if (!ids || ids.has(heading)) return null
  const alt = headingId(heading)
  const hint = ids.has(alt) ? ` Did you mean "#${alt}"?` : ''
  return { message: `No heading or anchor named "#${heading}" was found in ${to.path}.${hint}` }
}

async function markdownLink(finding: Finding, context: ContentContext): Promise<Result | null> {
  const { start, end, target, heading, suffix = '', form } = finding
  const { page, site } = context
  if (!target) return anchorProblem(page, heading, context)
  const markdown = /\.md$/i.test(target)
  if (!markdown) {
    // Unknown URLs may be aliases, generated pages, or routes provided by the host.
    let to: PageEntry | undefined
    if (page.permalink && context.pageAtUrl) {
      try {
        const base = new URL(page.permalink, 'https://localhost')
        to = context.pageAtUrl(new URL(target, base).href)
      } catch { return null }
    }
    // Embedded Markdown hooks can resolve extensionless page names.
    if (!to && site.renders?.links && form !== 'html' && !/\.[^/]+$/.test(target)) {
      const dir = site.languages.find((l) => l.key === page.language)?.contentDir ?? site.contentDir
      const key = target.replace(/\/$/, '')
      for (const parent of target.startsWith('/') ? [dir] : [parentOf(page.path), dir]) {
        const path = join(parent, key.replace(/^\//, ''))
        if (!path) continue
        to = context.pageAt(path + '.md') ?? context.pageAt(path + '/index.md') ?? context.pageAt(path + '/_index.md')
        if (to) break
      }
    }
    const dead = to && notLive(to, context)
    return dead ? { message: dead } : to ? anchorProblem(to, heading, context) : null
  }
  const language = site.languages.find((l) => l.key === page.language)
  const contentDirs = new Set([language?.contentDir ?? site.contentDir, site.contentDir, ...site.languages.map((l) => l.contentDir)])
  const places = [target.startsWith('/') ? null : join(parentOf(page.path), target),
    ...[...contentDirs].map((dir) => join(dir, target.replace(/^\//, '')))]
  const here = places.flatMap((path) => (path === null ? [] : context.pageAt(path) ?? []))[0]
  const path = here?.path ?? context.resolve(target)
  const to = here ?? (path ? context.pageAt(path) : undefined)
  if (!to) return { message: path ? `This link leads nowhere: ${path} is not a page of your site.` : 'This link leads nowhere: there is no such page.' }
  const dead = notLive(to, context)
  if (dead) return { message: dead }
  if (form === 'html') return { message: 'An HTML link to a Markdown file bypasses Hugo’s link render hook. Use the published address.' }
  const anchor = await anchorProblem(to, heading, context)
  if (anchor) return anchor
  if (here && here.language === page.language && site.renders?.links !== false) return null
  const message = site.renders?.links === false ? 'This link leads nowhere: your Hugo does not turn note names into addresses.' : 'This link leads nowhere: Hugo cannot find the page from here.'
  if (form) return { message }
  // A query string cannot safely be folded into a relref shortcode.
  const shortcode = to.language !== page.language || site.renders?.links === false
  if (shortcode && (suffix.startsWith('?') || /["{}\r\n]/.test(heading + to.path))) return { message }
  return { message, fix: { start, end, text: pageAddress(to, suffix, context) } }
}

async function resource(finding: Finding, context: ContentContext): Promise<Result | null> {
  const { start, end, target, form, suffix = '' } = finding
  const { page, site } = context
  if (!target) return null
  const folder = ownFolder(page)
  const base = basePath(site)
  const root = join('', target)
  const hook = finding.kind === 'image' ? site.renders?.images : site.renders?.links
  if (form !== 'html' && hook && root && await context.isPublished(root, 'assets')) return null
  if (target.startsWith('/')) {
    const address = base && target.startsWith(`${base}/`) ? target.slice(base.length) : target
    const normalized = join('', address)
    if (normalized && await context.isPublished(normalized)) {
      if (base && address === target && await context.isPublished(normalized, 'static')) {
        const message = `This address omits the site's base path (${base}).`
        return form ? { message } : { message, fix: { start, end, text: encode(`${base}/${normalized}`) + suffix } }
      }
      return null
    }
  } else {
    const beside = join(parentOf(page.path), target)
    if (folder !== null && beside !== null && (!folder || beside.startsWith(`${folder}/`)) && context.exists(beside)) return null
    if (!page.permalink) return null
    let pathname: string
    try { pathname = decodeURIComponent(new URL(page.permalink, 'http://localhost').pathname) } catch { return null }
    const dir = pathname.slice(0, pathname.lastIndexOf('/'))
    const address = join(dir === base || dir.startsWith(base + '/') ? dir.slice(base.length) : dir, target)
    if (address && await context.isPublished(address)) return null
  }
  const what = finding.kind === 'image' ? 'image' : 'file'
  if (root && !target.startsWith('/') && await context.isPublished(root, 'static')) {
    const address = encode(`${base}/${root}`) + suffix
    const message = `This ${what} is in a static folder. Its site address is ${address}.`
    return form ? { message } : { message, fix: { start, end, text: address } }
  }
  const path = context.resolve(target)
  if (!path) return { message: `This ${what} will be missing: the file was not found.` }
  if (finding.kind === 'image' && !IMAGE.test(path)) return { message: `Check this image: ${path} is not a recognized image file.` }
  const message = `This ${what} will be missing: Hugo does not look for it there.`
  if (form || (!IMAGE.test(path) && !FILE.test(path))) return { message }
  const fixed = await fileFix(path, context)
  if (!fixed) return { message: `${message} ${FOLDER_FIRST}`, needsFolder: true }
  return { message, fix: { start, end, text: fixed.address + suffix, ...(fixed.copy ? { copy: fixed.copy } : {}) } }
}

/** The text with these fixes made. They must come from this very text. */
export function applyFixes(source: string, fixes: Fix[]): string {
  return [...fixes].sort((a, b) => b.start - a.start).reduce((text, { start, end, text: now }) => text.slice(0, start) + now + text.slice(end), source)
}
