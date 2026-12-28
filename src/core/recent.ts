import type { PageEntry } from '../types'

export interface EditedPost { page: PageEntry; modified: number }

/** Only the four newest posts and the most recent draft can appear on Home. */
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
    else if (newest.length < 4) newest.push(post)
    if (newest.length > 4) newest.pop()
  }
  return { draft, recent: newest.filter((item) => item !== draft).slice(0, 3) }
}
