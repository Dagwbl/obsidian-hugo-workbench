/** Shared contract between core, hugo and ui. All paths are vault-relative with forward slashes. */
export interface LanguageInfo { key: string; label: string; weight: number; contentDir: string }

export interface HugoSite {
  baseUrl: string
  contentDir: string
  defaultLanguage: string
  /** Sorted by weight. Always at least one entry. */
  languages: LanguageInfo[]
  /** Top-level folders the site treats as its real content. Absent when Hugo names none. */
  mainSections?: string[]
  /** The ways the site groups pages, as named in the front matter. Absent when they are Hugo's own: categories and tags. */
  taxonomies?: string[]
  /** What the site turns into HTML beyond plain Markdown. Absent, or a part of it, when that is not known. */
  renders?: { links?: boolean; images?: boolean; customHeadings?: boolean; callouts?: boolean; highlights?: boolean }
  /** Where the site is built to. Absent when that is the usual folder, public. */
  publishDir?: string
  /** The site publishes pages before their date. */
  buildFuture?: boolean
  /** The site keeps pages after they expire. */
  buildExpired?: boolean
}

export type FrontMatterFormat = 'yaml' | 'toml' | 'json' | 'none'

export interface ParsedFrontMatter {
  format: FrontMatterFormat
  data: Record<string, unknown>
  /** Offset in the source where the body starts. */
  bodyStart: number
  /** Set when a front matter block exists but cannot be parsed. */
  error?: string
}

/** One row of `hugo list all`. */
export interface HugoListRow {
  draft?: boolean
  path: string; permalink: string; kind: string; section: string
  /** With the site's timezone and front matter settings applied; "" when there is none. */
  publishDate: string; expiryDate: string
}

export interface PageEntry {
  path: string
  /** Front matter title, or the base filename when absent. */
  title: string
  /** YYYY-MM-DD, or null. */
  date: string | null
  draft: boolean
  /** When it goes online and when it is taken off again, in milliseconds. Null is always. */
  publishAt: number | null
  expireAt: number | null
  /** Its categories, tags and so on, by the name of the taxonomy. Without those it has none of. */
  terms: Record<string, string[]>
  /** Folder below the content dir, e.g. "posts/note"; "" at the root. For a bundle, the folder that holds it. */
  folder: string
  /** A collection is an _index file: the page of its folder. */
  kind: 'page' | 'collection'
  /** Vault path of the folder a page has to itself, when it is an index file. Everything else in there belongs to the page. */
  bundle: string | null
  description: string
  /** Sort order among its siblings; 0 is unset and goes last. */
  weight: number
  language: string
  /** Content-relative path without the language suffix or extension. */
  pathKey: string
  /** Explicit front matter value, empty for path-based matching. Never a filesystem path. */
  translationKey: string
  /** Null until Hugo reports it. */
  permalink: string | null
  error?: string
}

/** Whether readers can see a page. */
export type PageState = 'unknown' | 'draft' | 'scheduled' | 'expired' | 'live'

export interface TranslationStatus {
  /** language key -> path of the existing file. */
  existing: Record<string, string>
  /** Language keys with no file. */
  missing: string[]
  /** Paths claiming the same page and language, e.g. about.md + about.en.md. Empty when fine. */
  conflicts: string[]
}

export interface PageFilter {
  text: string
  /** Matches the folder and everything below it; "" is all, MAIN_SECTIONS the main sections. */
  folder: string
  language: string
  draft: 'all' | 'draft' | 'published' | 'scheduled' | 'expired'
  /** Match all selected terms. An empty term means no category or series. */
  terms: Record<string, string[]>
  /** Inclusive YYYY-MM-DD bounds; "" is open. */
  from: string
  to: string
  /** Language key: keep only pages with no version in it; "" is off. */
  missingLanguage: string
}

export interface CheckResult { level: 'ok' | 'warn' | 'error'; field: string; message: string; /** How much of the limit is used, 1 being all of it. */ used?: number }

export type ServerState = 'stopped' | 'starting' | 'running' | 'failed'
export interface ServerStatus {
  state: ServerState
  /** Root URL from Hugo, trailing slash included, once running. */
  url: string | null
  /** Latest build error, cleared by the next successful build. */
  error: string | null
}
