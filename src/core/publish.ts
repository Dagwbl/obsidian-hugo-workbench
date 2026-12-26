import type { HugoSite, PageEntry, PageState } from '../types'
import { pageState } from './pages'

export interface PublishPage { path: string; kind: 'new' | 'changed' | 'deleted'; title: string; draft: boolean; state: PageState }

/** Files under static/ or beside pages, as opposed to templates, settings and hidden files such as .obsidian. */
export function isMedia(path: string, contentDirs: string[]): boolean {
  return !/(^|\/)\./.test(path) && ['static', ...contentDirs].some((dir) => path.startsWith(`${dir}/`))
}

/** Whether a page's text names this file, plainly or percent-encoded. */
export function mentions(text: string, path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return [name, encodeURI(name), encodeURIComponent(name)].some((form) => text.includes(form))
}

export function defaultMessage(pages: PublishPage[], files: number): string {
  if (pages.length === 1) {
    const [{ kind, draft, state, title }] = pages as [PublishPage]
    const verb = kind === 'deleted' ? 'Remove' : draft ? 'Save draft' : kind === 'new' && state === 'scheduled' ? 'Schedule' : kind === 'new' ? 'Publish' : 'Update'
    return `${verb}: ${title}`
  }
  if (pages.length) return `${pages.every((p) => p.kind === 'new' && p.state === 'live') ? 'Publish' : 'Update'} ${pages.length} pages`
  return files === 1 ? 'Update 1 file' : `Update ${files} files`
}

const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : [])

/** What readers will notice, in one line. */
export function summarize(pages: PublishPage[], files: number): string {
  const live = pages.filter((p) => p.state === 'live' && p.kind !== 'deleted').length
  const parts = [
    ...count(live, 'page goes live', 'pages go live'),
    ...count(pages.filter((p) => p.kind === 'deleted').length, 'page is removed', 'pages are removed'),
    ...count(pages.filter((p) => p.draft && p.kind !== 'deleted').length, 'draft stays off the site', 'drafts stay off the site'),
    ...count(pages.filter((p) => p.state === 'scheduled' && p.kind !== 'deleted').length, 'page waits for its date', 'pages wait for their date'),
    ...count(pages.filter((p) => p.state === 'expired' && p.kind !== 'deleted').length, 'page has expired', 'pages have expired'),
    ...count(files, 'other file', 'other files'),
  ]
  return parts.join(', ')
}

export const toPublishPage = (kind: PublishPage['kind'], page: PageEntry, site: HugoSite): PublishPage =>
  ({ path: page.path, kind, title: page.title, draft: kind !== 'deleted' && page.draft, state: pageState(page, site) })
