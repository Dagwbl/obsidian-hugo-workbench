import { missingTermLabel, termKey } from './taxonomy-filters'
import type { HugoListRow, HugoSite, PageEntry, PageFilter, PageState, TranslationStatus } from '../types'
import { asText, getField, parseFrontMatter } from './frontmatter'

const cleanDir = (dir: string) => dir.replace(/\\/g, '/').replace(/^(\.?\/)+|\/+$/g, '').replace(/^\.$/, '')
const isInside = (path: string, dir: string) => dir === '' || path.startsWith(`${dir}/`)
const join = (...parts: string[]) => parts.filter(Boolean).join('/')

interface Location { relative: string; key: string; language: string; hasSuffix: boolean }

function locate(path: string, site: HugoSite): Location {
  const dirs = [cleanDir(site.contentDir), ...site.languages.map((l) => cleanDir(l.contentDir))]
  const dir = dirs.filter((d) => isInside(path, d)).sort((a, b) => b.length - a.length)[0] ?? ''
  const relative = dir ? path.slice(dir.length + 1) : path
  const bare = relative.replace(/\.[^./]+$/, '')

  const suffix = /[^/]\.([^./]+)$/.exec(bare)?.[1]
  const named = suffix && site.languages.find((l) => l.key.toLowerCase() === suffix.toLowerCase())
  if (named) return { relative, key: bare.slice(0, -suffix.length - 1), language: named.key, hasSuffix: true }

  const owners = site.languages.filter((l) => cleanDir(l.contentDir) === dir)
  const owner = owners.find((l) => l.key === site.defaultLanguage) ?? owners[0]
  return { relative, key: bare, language: owner?.key ?? site.defaultLanguage, hasSuffix: false }
}

/** The calendar day as written, whatever the timezone. */
function writtenDay(value: unknown): string | null {
  // TOML dates keep their offset in toISOString, so this is the written day for them too.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10)
  const [, year, month, day] = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(asText(value)) ?? []
  if (!year || !month || !day || +month < 1 || +month > 12 || +day < 1 || +day > 31) return null
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
}

function instant(value: unknown): number | null {
  const time = value instanceof Date ? value.getTime() : Date.parse(asText(value).trim())
  // Hugo writes the year 1 for "none".
  return Number.isNaN(time) || time <= Date.UTC(2, 0) ? null : time
}

/** When the page is online. Hugo knows best; the front matter will do until it has answered. */
export function pageDates(row: HugoListRow | undefined, data: Record<string, unknown>): Pick<PageEntry, 'publishAt' | 'expireAt'> {
  if (row) return { publishAt: instant(row.publishDate), expireAt: instant(row.expiryDate) }
  return { publishAt: instant(getField(data, 'publishDate')) ?? instant(getField(data, 'date')), expireAt: instant(getField(data, 'expiryDate')) }
}

export function pageState(page: PageEntry, site: HugoSite, now = Date.now()): PageState {
  if (page.error) return 'unknown'
  if (page.draft) return 'draft'
  if (page.expireAt !== null && page.expireAt <= now && !site.buildExpired) return 'expired'
  if (page.publishAt !== null && page.publishAt > now && !site.buildFuture) return 'scheduled'
  return 'live'
}

/** What Hugo uses when a site names no taxonomies, which it leaves out of its settings here. */
export const DEFAULT_TAXONOMIES = ['categories', 'tags']

/** The usual ones in a fixed order, then the site's own. */
export function taxonomiesOf(site: HugoSite): string[] {
  const usual = ['categories', 'series', 'tags']
  const place = (name: string) => (usual.indexOf(name.toLowerCase()) + 1) || usual.length + 1
  return [...site.taxonomies ?? DEFAULT_TAXONOMIES].sort((a, b) => place(a) - place(b) || a.localeCompare(b))
}

function toTerms(value: unknown): string[] {
  const list: unknown[] = Array.isArray(value) ? value : [value]
  return list.map((t) => asText(t).trim()).filter(Boolean)
}

export function buildPage(path: string, text: string, site: HugoSite, row?: HugoListRow): PageEntry {
  const { data, error } = parseFrontMatter(text)
  const { relative, key, language } = locate(path, site)
  const title = asText(getField(data, 'title')).trim()
  const parent = relative.slice(0, Math.max(0, relative.lastIndexOf('/')))
  const name = key.slice(key.lastIndexOf('/') + 1)
  const isBundle = name === 'index' && parent !== ''
  const isIndex = isBundle || name === '_index'
  return {
    path,
    title: title || (isIndex && parent ? parent.slice(parent.lastIndexOf('/') + 1) : name),
    date: writtenDay(getField(data, 'date')),
    draft: row?.draft === true || /^(true|t|1)$/i.test(asText(getField(data, 'draft'))),
    ...pageDates(row, data),
    terms: Object.fromEntries(taxonomiesOf(site).map((name) => [name, toTerms(getField(data, name))] as const).filter(([, terms]) => terms.length)),
    folder: isBundle ? parent.slice(0, Math.max(0, parent.lastIndexOf('/'))) : parent,
    kind: name === '_index' ? 'collection' : 'page',
    bundle: isBundle ? path.slice(0, path.lastIndexOf('/')) : null,
    description: asText(getField(data, 'description')).trim(),
    weight: Number(asText(getField(data, 'weight'))) || 0,
    language,
    pathKey: key,
    translationKey: asText(getField(data, 'translationKey')),
    permalink: row?.permalink || null,
    ...(error ? { error } : {}),
  }
}

/** Whether a Markdown file is in one of the site's content folders. */
export const inContent = (path: string, site: HugoSite) =>
  /\.md$/i.test(path) && [site.contentDir, ...site.languages.map((l) => l.contentDir)].some((dir) => isInside(path, cleanDir(dir)))

/** Path below the content folder that holds it. */
export const contentRelative = (path: string, site: HugoSite) => locate(path, site).relative

// A key that looks like another page's path still names a separate group.
export function translationGroup(page: PageEntry): string {
  return page.translationKey ? `${page.kind}:key:${page.translationKey}` : `path:${page.pathKey}`
}

export function translationGroups(pages: PageEntry[]): Map<string, PageEntry[]> {
  const groups = new Map<string, PageEntry[]>()
  for (const page of pages) {
    const key = translationGroup(page)
    const group = groups.get(key)
    if (group) group.push(page)
    else groups.set(key, [page])
  }
  return groups
}

export function translationStatus(page: PageEntry, all: PageEntry[], site: HugoSite): TranslationStatus {
  const group = translationGroup(page)
  const existing: Record<string, string> = { [page.language]: page.path }
  const byLanguage = new Map<string, Set<string>>([[page.language, new Set([page.path])]])
  for (const other of all) {
    if (translationGroup(other) !== group) continue
    existing[other.language] ??= other.path
    const paths = byLanguage.get(other.language) ?? new Set()
    byLanguage.set(other.language, paths.add(other.path))
  }
  return {
    existing,
    missing: site.languages.map((l) => l.key).filter((key) => !byLanguage.has(key)),
    conflicts: [...byLanguage.values()].filter((paths) => paths.size > 1).flatMap((paths) => [...paths]).sort(),
  }
}

/** Where the translation of `page` in `language` belongs. */
export function translationPath(page: PageEntry, language: string, site: HugoSite): string {
  const target = site.languages.find((l) => l.key === language)
  if (!target) throw new Error(`"${language}" is not a language of this site`)
  const extension = /\.[^./]+$/.exec(page.path)?.[0] ?? '.md'
  const base = join(cleanDir(target.contentDir), page.pathKey)
  const plain = base + extension
  // Follow the source's naming style, but only drop the suffix where the folder alone says the language.
  const plainWorks = !locate(page.path, site).hasSuffix && locate(plain, site).language === language
  return plainWorks ? plain : `${base}.${language}${extension}`
}

// macOS can hand out decomposed filenames, which would not match typed text.
const fold = termKey

/** Folder filter value for the site's main sections. No real folder can have this name. */
export const MAIN_SECTIONS = '*main'

export const inFolder = (page: { folder: string }, folder: string) => page.folder === folder || page.folder.startsWith(`${folder}/`)

const inMainSections = (page: PageEntry, { mainSections }: HugoSite) => !mainSections || mainSections.some((s) => inFolder(page, s))

/** Whether a missing translation of this page is worth pointing out. No folders means the main sections; "*" means all. */
export function expectsTranslation(page: PageEntry, folders: string[], site: HugoSite): boolean {
  if (!folders.length) return inMainSections(page, site)
  return folders.some((folder) => folder === '*' || inFolder(page, folder))
}

/** Filtered, newest first, undated last. `translatable` limits which pages can count as missing a translation. */
export function filterPages(all: PageEntry[], filter: PageFilter, site: HugoSite, translatable: (page: PageEntry) => boolean = () => true, now = Date.now()): PageEntry[] {
  const state = filter.draft === 'published' ? 'live' : filter.draft
  const text = fold(filter.text.trim())
  const wanted = Object.entries(filter.terms).flatMap(([name, terms]) => terms.map((term) => [name, fold(term)] as const))
  const translated = new Set(all.filter((p) => p.language === filter.missingLanguage).map(translationGroup))
  return all
    .filter((p) =>
      (!text || fold(p.title).includes(text) || fold(p.path).includes(text) || fold(p.translationKey).includes(text))
      && (!filter.folder || (filter.folder === MAIN_SECTIONS ? inMainSections(p, site) : inFolder(p, filter.folder)))
      && (!filter.language || p.language === filter.language)
      && (filter.draft === 'all' || pageState(p, site, now) === state)
      && wanted.every(([name, term]) => term === '' && missingTermLabel(name)
        ? !p.terms[name]?.length
        : p.terms[name]?.some((t) => fold(t) === term))
      && (!filter.from || (p.date !== null && p.date >= filter.from))
      && (!filter.to || (p.date !== null && p.date <= filter.to))
      && (!filter.missingLanguage || (translatable(p) && !translated.has(translationGroup(p)))))
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.path.localeCompare(b.path))
}
