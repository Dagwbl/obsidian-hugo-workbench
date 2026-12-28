import type { PageEntry } from '../types'

export interface EditedPost { page: PageEntry; modified: number }

const RECENT_LIMIT = 5

/** Keep enough candidates to show five recent posts alongside the featured draft. */
export function recentPosts(pages: PageEntry[], modifiedAt: (path: string) => number | undefined) {
  const newest: EditedPost[] = []
  let draft: EditedPost | undefined
  const before = (a: EditedPost, b: EditedPost) => a.modified > b.modified || (a.modified === b.modified && a.page.path < b.page.path)
  for (const page of pages) {
    if (page.kind !== 'page') continue
    const modified = modifiedAt(page.path)
    if (modified === undefined || !Number.isFinite(modified)) continue
    const post = { page, modified }
    if (page.draft && !page.error && (!draft || before(post, draft))) draft = post
    const index = newest.findIndex((item) => before(post, item))
    if (index !== -1) newest.splice(index, 0, post)
    else if (newest.length <= RECENT_LIMIT) newest.push(post)
    if (newest.length > RECENT_LIMIT + 1) newest.pop()
  }
  return { draft, recent: newest.filter((item) => item !== draft).slice(0, RECENT_LIMIT) }
}
