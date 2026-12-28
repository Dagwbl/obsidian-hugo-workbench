import { expect, it } from 'vitest'
import { buildPage } from '../../src/core/pages'
import { recentPosts } from '../../src/core/recent'
import { splitContent } from '../../src/core/collections'

const site = { baseUrl: '/', contentDir: 'content', defaultLanguage: 'en', languages: [] }
const page = (name: string, fields = '') => buildPage(`content/${name}.md`, `---\n${fields}\n---\n`, site)
const draft = page('draft', 'draft: true\ndate: 2001-01-01')
const posts = [page('archive'), page('older'), page('old'), page('new'), page('planned', 'date: 2099-01-01'), page('last'), draft]

it('ranks by local edits independently of publication date and avoids repeating the featured draft', () => {
  const times = new Map(posts.map((p, i) => [p.path, i]))
  const read = () => recentPosts(posts, (path) => times.get(path))
  expect(read().draft?.page).toBe(draft)
  expect(read().recent.map((p) => p.page.title)).toEqual(['last', 'planned', 'new', 'old', 'older'])
  times.set('content/old.md', 10)
  expect(read().recent.map((p) => p.page.title)).toEqual(['old', 'last', 'planned', 'new', 'older'])
  times.set(draft.path, -1)
  expect(read().draft?.page).toBe(draft)
  expect(read().recent.map((p) => p.page.title)).toEqual(['old', 'last', 'planned', 'new', 'older'])
})

it('includes inherited drafts, resolves timestamp ties consistently and retains other drafts', () => {
  const inherited = { ...page('a'), draft: true }
  for (const pages of [[draft, inherited], [inherited, draft]]) {
    const result = recentPosts(pages, () => 10)
    expect(result.draft?.page).toBe(inherited)
    expect(result.recent.map((p) => p.page)).toEqual([draft])
  }
})

it('skips deleted files, collection pages and bundle resources, and handles empty sites', () => {
  const { pages } = splitContent([page('trip/index'), page('trip/caption', 'draft: true'), page('_index'), draft])
  const result = recentPosts(pages, (path) => path === draft.path ? undefined : 100)
  expect(result.draft).toBeUndefined()
  expect(result.recent.map((p) => p.page.path)).toEqual(['content/trip/index.md'])
  expect(recentPosts([], () => 0).recent).toEqual([])
  expect(recentPosts([{ ...draft, error: 'Broken YAML' }], () => 1).draft).toBeUndefined()
})
