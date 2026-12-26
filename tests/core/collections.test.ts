import { describe, expect, it } from 'vitest'
import { buildCollections, findCollections, flatten, planOrder, splitContent } from '../../src/core/collections'
import { buildPage } from '../../src/core/pages'
import type { HugoSite } from '../../src/types'

const lang = (key: string, weight: number) => ({ key, label: key, weight, contentDir: 'content' })
const site: HugoSite = { baseUrl: 'https://h.io/', contentDir: 'content', defaultLanguage: 'en', languages: [lang('en', 1), lang('zh', 2)], mainSections: ['posts'] }
const page = (path: string, inner = '') => buildPage(`content/${path}`, `---\n${inner}\n---\n`, site)

describe('splitContent', () => {
  it('tells posts, folder pages and files that belong to a post apart', () => {
    const all = ['_index.md', 'a.md', 'p/_index.zh.md', 'p/a.md', 'p/b/index.md', 'p/b/index.zh.md', 'p/b/notes.md', 'p/b/deep/_index.md', 'p/b/deep/index.md', 'p/bc/x.md'].map((p) => page(p))
    const { pages, collections } = splitContent(all)
    expect(pages.map((p) => p.path.slice(8))).toEqual(['a.md', 'p/a.md', 'p/b/index.md', 'p/b/index.zh.md', 'p/bc/x.md'])
    expect(collections.map((p) => p.path.slice(8))).toEqual(['_index.md', 'p/_index.zh.md'])
  })

  it('names a post with its own folder after that folder and files it one level up', () => {
    expect(page('p/trip/index.zh.md')).toMatchObject({ title: 'trip', folder: 'p', bundle: 'content/p/trip', kind: 'page', language: 'zh' })
    expect(page('trip/index.md')).toMatchObject({ folder: '', bundle: 'content/trip' })
    expect(page('index.md')).toMatchObject({ folder: '', bundle: null })
    expect(page('p/_index.md', 'weight: 3\ndescription: D')).toMatchObject({ title: 'p', folder: 'p', kind: 'collection', bundle: null, weight: 3, description: 'D' })
  })
})

describe('buildCollections', () => {
  const tree = (paths: [string, string?][], language = '') => {
    const { pages, collections } = splitContent(paths.map(([p, inner]) => page(p, inner)))
    return buildCollections(pages, collections, language, site)
  }

  it('sorts by weight then title, unweighted last, and counts what is below', () => {
    const result = flatten(tree([
      ['posts/z/_index.md', 'title: Zed\nweight: 1'], ['posts/b/_index.md', 'title: Part 10'], ['posts/a/_index.md', 'title: Part 2'],
      ['posts/z/1.md'], ['posts/z/1.zh.md'], ['posts/x.md'], ['posts/b/b/index.md'], ['root.md'],
    ]))
    expect(result.map(({ collection: c, depth }) => [c.title, c.count, depth])).toEqual([['posts', 4, 0], ['Zed', 2, 1], ['Part 2', 0, 1], ['Part 10', 1, 1]])
  })

  it('uses the title in the wanted language, then the default one', () => {
    const paths: [string, string?][] = [['posts/_index.zh.md', 'title: 文章'], ['posts/_index.en.md', 'title: Posts'], ['q/_index.zh.md', 'title: 问']]
    expect(tree(paths, 'zh').map((c) => c.title).sort()).toEqual(['文章', '问'].sort())
    expect(tree(paths).map((c) => c.title)).toContain('Posts')
    expect(tree(paths).map((c) => c.title)).toContain('问')
  })

  it('points out a missing page only beside folders that have one, or in the main sections', () => {
    const flagged = flatten(tree([
      ['project/read/_index.md'], ['project/tao/a.md'], ['diary/2022/may/a.md'], ['diary/2022/june/a.md'], ['posts/new/a.md'], ['top/a.md'],
    ])).filter(({ collection }) => collection.missingPage).map(({ collection }) => collection.folder)
    expect(flagged).toEqual(['posts/new', 'project/tao'])
  })
})

describe('findCollections', () => {
  const { pages, collections } = splitContent([
    page('posts/garden/_index.md', 'title: Flowers'), page('posts/garden/roses/a.md'), page('posts/garden/tulips/a.md'), page('posts/tools/a.md'), page('diary/2026/a.md'),
  ])
  const tree = buildCollections(pages, collections, '', site)
  const find = (text: string) => {
    const found = findCollections(tree, text)
    return { folders: flatten(found.tree).map(({ collection }) => collection.folder), open: found.open.sort() }
  }

  it('keeps the way to what it finds, and names the folders to open', () => {
    expect(find(' ROSES ')).toEqual({ folders: ['posts', 'posts/garden', 'posts/garden/roses'], open: ['posts', 'posts/garden'] })
  })

  it('finds by title and by folder name, and keeps what is in a match', () => {
    const all = { folders: ['posts', 'posts/garden', 'posts/garden/roses', 'posts/garden/tulips'], open: ['posts'] }
    expect(find('flower')).toEqual(all)
    expect(find('garden')).toEqual(all)
  })

  it('does not match the folders above, and leaves the tree itself alone', () => {
    const before = JSON.stringify(tree)
    expect(find('diary').folders).toEqual(['diary', 'diary/2026'])
    expect(find('nothing')).toEqual({ folders: [], open: [] })
    expect(JSON.stringify(tree)).toBe(before)
  })
})

describe('planOrder', () => {
  const plan = (weights: Record<string, number | number[]>, moved: string, before: string | null) =>
    Object.fromEntries(planOrder(Object.entries(weights).map(([folder, w]) => ({ folder, weights: [w].flat() })), moved, before).map((c) => [c.folder, c.weight]))

  it('changes only the moved one when there is room', () => {
    expect(plan({ a: 10, b: 20, c: 30 }, 'c', 'b')).toEqual({ c: 15 })
    expect(plan({ a: 10, b: 20, c: 30 }, 'a', null)).toEqual({ a: 40 })
    expect(plan({ a: 10, b: 20, c: 0 }, 'c', 'a')).toEqual({ c: 5 })
    expect(plan({ a: 0, b: 0, c: 0 }, 'c', 'a')).toEqual({ c: 10 })
    expect(plan({ a: -5, b: 3 }, 'b', 'a')).toEqual({ b: -15 })
  })

  it('numbers them again when there is no room, and leaves those without a weight at the end alone', () => {
    expect(plan({ a: 1, b: 2, c: 3, d: 0 }, 'c', 'b')).toEqual({ a: 10, c: 20, b: 30 })
    expect(plan({ a: 1, b: 2 }, 'b', 'a')).toEqual({ b: 10, a: 20 })
    expect(plan({ a: 0, b: 0, c: 0, d: 0 }, 'a', 'c')).toEqual({ b: 10, a: 20 })
    expect(plan({ a: 10, b: 10, c: 10 }, 'c', 'b')).toEqual({ c: 20, b: 30 })
  })

  it('numbers them again when languages disagree', () => {
    expect(plan({ a: [10, 10], b: [20, 5], c: [30, 30] }, 'c', 'a')).toEqual({ c: 10, a: 20, b: 30 })
  })

  it('changes nothing when it stays where it is', () => {
    expect(plan({ a: 1, b: 2 }, 'a', 'b')).toEqual({})
    expect(plan({ a: 1, b: 2 }, 'b', null)).toEqual({})
    expect(plan({ a: 1, b: 2 }, 'a', 'a')).toEqual({})
  })

  it('always gives the wanted order', () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 500; round++) {
      const sorted = (list: { folder: string; weights: number[] }[]) => [...list].sort((a, b) => (a.weights[0] || Infinity) - (b.weights[0] || Infinity) || a.folder.localeCompare(b.folder))
      const items = sorted(Array.from({ length: 2 + random(5) }, (_, i) => ({ folder: `f${i}`, weights: [random(3) ? random(9) - 2 : 0] })))
      const moved = items[random(items.length)]!.folder
      const others = items.map((s) => s.folder).filter((f) => f !== moved)
      const at = random(others.length + 1)
      const result = new Map(planOrder(items, moved, others[at] ?? null).map((c) => [c.folder, c.weight]))
      const wanted = [...others.slice(0, at), moved, ...others.slice(at)]
      expect(sorted(items.map((s) => ({ ...s, weights: [result.get(s.folder) ?? s.weights[0]!] }))).map((s) => s.folder), JSON.stringify([items, moved, at])).toEqual(wanted)
    }
  })
})
