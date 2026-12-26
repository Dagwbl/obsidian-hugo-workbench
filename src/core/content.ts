import type { HugoSite, PageEntry } from '../types'
import { contentRelative, pageState } from './pages'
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
  isPublished(address: string): Promise<boolean>
  /** Where a file goes in a folder, and whether it still has to be copied there. */
  place(path: string, folder: string): Promise<{ path: string; copy: boolean }>
}

const CHECKS: Record<SyntaxKind, ContentCheck> = {
  comment: 'comments', wikilink: 'wikilinks', embed: 'wikilinks', highlight: 'highlights', callout: 'callouts', link: 'links', image: 'links',
}

const IMAGE = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i
const FILE = /\.(?:3gp|flac|m4a|mkv|mov|mp3|mp4|ogg|ogv|pdf|wav|webm|zip)$/i

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const encode = (path: string) => encodeURI(path).replace(/[()#?]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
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

/** The id Hugo gives a heading by default. */
export function headingId(heading: string): string {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-')
}

const basePath = (site: HugoSite) => { try { return new URL(site.baseUrl).pathname.replace(/\/$/, '') } catch { return '' } }

/** The folder whose files belong to the page, or null. */
const ownFolder = (page: PageEntry) => page.kind === 'collection' ? parentOf(page.path) : page.bundle

/** Everything in a post that readers would see broken, with a fix where there is a safe one. */
export async function checkContent(source: string, bodyStart: number, context: ContentContext): Promise<ContentProblem[]> {
  const { site, ignored } = context
  const problems: ContentProblem[] = []
  for (const finding of findSyntax(source, bodyStart)) {
    const check = CHECKS[finding.kind]
    if (ignored.includes(check)) continue
    const result = await inspect(finding, context, site)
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
    case 'link': return markdownLink(finding, context)
    case 'image': return image(finding, context)
  }
}

/** The address to write for a link to another page. */
function pageAddress(to: PageEntry, heading: string, { page, site }: ContentContext): string {
  const anchor = heading && !heading.startsWith('^') ? `#${headingId(heading.slice(heading.lastIndexOf('#') + 1))}` : ''
  if (to.language === page.language && site.renders?.links !== false) return encode(relativeTo(parentOf(page.path), to.path)) + anchor
  // Works in every version and theme, and stops the build when the page is gone.
  const path = `"/${contentRelative(to.path, site)}${anchor}"`
  return to.language === page.language ? `{{< relref ${path} >}}` : `{{< relref path=${path} lang="${to.language}" >}}`
}

function notLive(to: PageEntry, { page, site, now }: ContentContext): string | null {
  // Two drafts can be written side by side.
  if (pageState(page, site, now) !== 'live') return null
  const state = pageState(to, site, now)
  if (state === 'live') return null
  return `"${to.title}" is ${state === 'draft' ? 'a draft' : state === 'scheduled' ? 'not published yet' : 'expired'}, so this link leads nowhere.`
}

function wikilink({ start, end, target, heading, alias }: Finding, context: ContentContext): Result {
  const shown = 'Hugo shows this link as plain text.'
  if (!target) {
    if (!heading || heading.startsWith('^')) return { message: shown }
    return { message: shown, fix: { start, end, text: `[${escapeText(alias || heading)}](#${headingId(heading.slice(heading.lastIndexOf('#') + 1))})` } }
  }
  const path = context.resolve(target)
  if (!path) return { message: `${shown} There is no note called "${target}".` }
  const to = context.pageAt(path)
  if (!to) return { message: `${shown} ${path} is not a page of your site.` }
  const dead = notLive(to, context)
  if (dead) return { message: `${shown} ${dead}` }
  const text = alias || (/^_?index$/i.test(nameOf(target)) ? to.title : nameOf(target))
  return { message: shown, fix: { start, end, text: `[${escapeText(text)}](${pageAddress(to, heading, context)})` } }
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

function markdownLink({ start, end, target, heading }: Finding, context: ContentContext): Result | null {
  const { page, site } = context
  if (!/\.md$/i.test(target)) return null
  const contentDirs = [site.contentDir, ...site.languages.map((l) => l.contentDir)]
  // Hugo looks beside the page, then from the top of the content folder.
  const places = [target.startsWith('/') ? null : join(parentOf(page.path), target), ...contentDirs.map((dir) => join(dir, target.replace(/^\//, '')))]
  const here = places.flatMap((path) => (path === null ? [] : context.pageAt(path) ?? []))[0]
  const path = here?.path ?? context.resolve(target)
  const to = here ?? (path ? context.pageAt(path) : undefined)
  if (!to) return { message: path ? `This link leads nowhere: ${path} is not a page of your site.` : 'This link leads nowhere: there is no such page.' }
  const dead = notLive(to, context)
  if (dead) return { message: dead }
  if (here && here.language === page.language && site.renders?.links !== false) return null
  return {
    message: site.renders?.links === false ? 'This link leads nowhere: your Hugo does not turn note names into addresses.' : 'This link leads nowhere: Hugo cannot find the page from here.',
    fix: { start, end, text: pageAddress(to, heading, context) },
  }
}

async function image({ start, end, target }: Finding, context: ContentContext): Promise<Result | null> {
  const { page, site } = context
  if (!target) return null
  const folder = ownFolder(page)
  const base = basePath(site)
  if (target.startsWith('/')) {
    const addresses = [target, ...(base && target.startsWith(`${base}/`) ? [target.slice(base.length)] : [])]
    for (const address of addresses) if (await context.isPublished(address.slice(1))) return null
  } else {
    const beside = join(parentOf(page.path), target)
    if (folder !== null && beside?.startsWith(`${folder}/`) && context.exists(beside)) return null
    if (await context.isPublished(join('', target) ?? '')) return null
    // Until Hugo reports the address, there is no telling.
    if (!page.permalink) return null
    let { pathname } = new URL(page.permalink, 'http://localhost')
    try { pathname = decodeURIComponent(pathname) } catch { /* Keep it as it is. */ }
    const address = join(pathname.slice(0, pathname.lastIndexOf('/')).slice(base.length), target)
    if (address !== null && await context.isPublished(address)) return null
  }
  const path = context.resolve(target)
  if (!path) return { message: 'This image will be missing: the file was not found.' }
  const fixed = await fileFix(path, context)
  if (!fixed) return { message: `This image will be missing: Hugo does not look for it there. ${FOLDER_FIRST}`, needsFolder: true }
  return { message: 'This image will be missing: Hugo does not look for it there.', fix: { start, end, text: fixed.address, ...(fixed.copy ? { copy: fixed.copy } : {}) } }
}

/** The text with these fixes made. They must come from this very text. */
export function applyFixes(source: string, fixes: Fix[]): string {
  return [...fixes].sort((a, b) => b.start - a.start).reduce((text, { start, end, text: now }) => text.slice(0, start) + now + text.slice(end), source)
}
