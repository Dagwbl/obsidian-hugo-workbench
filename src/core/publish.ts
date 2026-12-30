import type { HugoSite, PageEntry, PageState } from '../types'
import { encode } from './content'
import { pageState } from './pages'

export const PUBLISH_SITES = { testing: 'Testing site', public: 'Public site' }
export type PublishUrls = Record<keyof typeof PUBLISH_SITES, string>

export function publishUrl(value: string): string | null {
  const text = value.trim()
  if (!text) return ''
  if (!/^https?:\/\//i.test(text)) return null
  try {
    const url = new URL(text)
    return url.username || url.password ? null : url.href
  } catch {
    return null
  }
}

export interface PublishPage { path: string; kind: 'new' | 'changed' | 'deleted'; title: string; draft: boolean; state: PageState }

/** Files under static/ or beside pages, as opposed to templates, settings and hidden files such as .obsidian. */
export function isMedia(path: string, contentDirs: string[]): boolean {
  return !/(^|\/)\./.test(path) && ['static', ...contentDirs].some((dir) => path.startsWith(`${dir}/`))
}

/** Whether a page's text names this file, plainly or percent-encoded. */
export function mentions(text: string, path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return [name, encodeURI(name), encodeURIComponent(name), encode(name)].some((form) => text.includes(form))
}

export function defaultMessage(pages: PublishPage[], files: number): string {
  if (pages.length === 1) {
    const [{ kind, draft, state, title }] = pages as [PublishPage]
    const verb = kind === 'deleted' ? 'Remove' : state === 'unknown' ? 'Update' : draft ? 'Save draft' : kind === 'new' && state === 'scheduled' ? 'Schedule' : kind === 'new' ? 'Publish' : 'Update'
    return `${verb}: ${title}`
  }
  if (pages.length) return `${pages.every((p) => p.kind === 'new' && p.state === 'live') ? 'Publish' : 'Update'} ${pages.length} pages`
  return files === 1 ? 'Update 1 file' : `Update ${files} files`
}

const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : [])

/** What readers will notice, in one line. */
export function summarize(pages: PublishPage[], files: number): string {
  const live = pages.filter((p) => p.state === 'live')
  const parts = [
    ...count(live.filter((p) => p.kind === 'new').length, 'new page', 'new pages'),
    ...count(live.filter((p) => p.kind === 'changed').length, 'page updated', 'pages updated'),
    ...count(pages.filter((p) => p.state === 'unknown' && p.kind !== 'deleted').length, 'page with unknown status', 'pages with unknown status'),
    ...count(pages.filter((p) => p.kind === 'deleted').length, 'page is removed', 'pages are removed'),
    ...count(pages.filter((p) => p.state === 'draft' && p.kind !== 'deleted').length, 'draft included', 'drafts included'),
    ...count(pages.filter((p) => p.state === 'scheduled' && p.kind !== 'deleted').length, 'page waits for its date', 'pages wait for their date'),
    ...count(pages.filter((p) => p.state === 'expired' && p.kind !== 'deleted').length, 'page has expired', 'pages have expired'),
    ...count(files, 'other file', 'other files'),
  ]
  return parts.join(', ')
}

export function toPublishPage(kind: PublishPage['kind'], page: PageEntry, site: HugoSite, verified: boolean): PublishPage {
  const draft = kind !== 'deleted' && page.draft
  const state = kind !== 'deleted' && !verified && !draft ? 'unknown' : pageState(page, site)
  return { path: page.path, kind, title: page.title, draft, state }
}

export function autoSelect(page: PublishPage) {
  return page.kind === 'deleted' || (!page.draft && page.state !== 'unknown')
}
