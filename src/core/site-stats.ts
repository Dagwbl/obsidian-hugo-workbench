import type { HugoSite, PageEntry, PageState } from '../types'
import { pageState } from './pages'
import { withoutTranslations } from './activity'

/** File counts by language, independent of the filters on the home page. */
export function siteStats(pages: PageEntry[], collections: PageEntry[], site: HugoSite, now = Date.now()) {
  const counts = site.languages.map(() => ({ posts: 0, live: 0, draft: 0, scheduled: 0, expired: 0, unknown: 0, collections: 0 }))
  const byLanguage = new Map(site.languages.map(({ key }, i) => [key, counts[i]]))
  for (const page of pages) {
    const column = byLanguage.get(page.language)
    if (!column) continue
    column.posts++
    column[pageState(page, site, now)]++
  }
  for (const page of collections) {
    const column = byLanguage.get(page.language)
    if (column) column.collections++
  }
  const metrics: [PageState | 'posts' | 'collections', string][] = [
    ['posts', 'Post files'], ['live', 'Published'], ['draft', 'Drafts'], ['scheduled', 'Scheduled'],
    ['expired', 'Expired'], ['unknown', 'Unknown status'], ['collections', 'Collection pages'],
  ]
  const rows = metrics.filter(([key]) => ['posts', 'live', 'draft'].includes(key) || counts.some((c) => c[key]))
    .map(([key, label]) => ({ label, values: counts.map((c) => c[key]) }))
  return { posts: withoutTranslations(pages).length, rows }
}
