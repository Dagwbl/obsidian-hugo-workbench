import { describe, expect, it } from 'vitest'
import { aliasesAfterMove, bundleProblem, expectedUrl, moveProblem, planBundle, planMove, renamed } from '../../src/core/move'
import { buildPage } from '../../src/core/pages'
import type { HugoSite } from '../../src/types'

const lang = (key: string, weight: number, contentDir = 'content') => ({ key, label: key, weight, contentDir })
const site: HugoSite = { baseUrl: 'https://h.io/sub/', contentDir: 'content', defaultLanguage: 'en', languages: [lang('en', 1), lang('zh', 2)] }
const dirs: HugoSite = { ...site, contentDir: 'c/en', languages: [lang('en', 1, 'c/en'), lang('zh', 2, 'c/zh')] }
const plan = (paths: string[], folder: string, s = site) => planMove(paths.map((p) => buildPage(p, '', s)), folder, s).map(({ from, to }) => `${from} > ${to}`)

describe('planMove', () => {
  it('moves every translation, in whichever content folder it is', () => {
    expect(plan(['content/p/a.md', 'content/p/a.zh.md'], 'q/r')).toEqual(['content/p/a.md > content/q/r/a.md', 'content/p/a.zh.md > content/q/r/a.zh.md'])
    expect(plan(['c/en/p/a.md', 'c/zh/p/a.md'], 'q', dirs)).toEqual(['c/en/p/a.md > c/en/q/a.md', 'c/zh/p/a.md > c/zh/q/a.md'])
    expect(plan(['content/p/a.md'], '')).toEqual(['content/p/a.md > content/a.md'])
    expect(plan(['content/p/a.md'], 'p')).toEqual([])
  })

  it('moves the folder of a bundle once', () => {
    expect(plan(['content/p/t/index.md', 'content/p/t/index.zh.md'], 'q')).toEqual(['content/p/t > content/q/t'])
    expect(plan(['content/p/t/index.md'], 'p')).toEqual([])
    const renames = [{ from: 'content/p/t', to: 'content/q/t' }]
    expect(renamed('content/p/t/index.zh.md', renames)).toBe('content/q/t/index.zh.md')
    expect(renamed('content/p/tt/index.md', renames)).toBe('content/p/tt/index.md')
  })
})

it('refuses a taken name and the inside of another post', () => {
  const pages = ['p/a.md', 'p/a.zh.md', 'q/a/index.md', 'r/a.zh.md', 's/b.md', 'p/t/index.md'].map((p) => buildPage(`content/${p}`, '', site))
  const problem = (n: number, folder: string) => moveProblem(n === 5 ? [pages[5]!] : pages.slice(0, 2), folder, pages)
  expect(problem(0, 'q')).toMatch('q/a/index.md already')
  expect(problem(0, 'r')).toMatch('r/a.zh.md already')
  expect(problem(0, 'q/a')).toMatch(/belongs to the post/)
  expect(problem(0, 'q/a/deep')).toMatch(/belongs to the post/)
  expect(problem(5, 'p/t')).toMatch(/belongs to the post/)
  for (const folder of ['s', '', 'q/ab', 'p']) expect(problem(0, folder), folder).toBeNull()
})

describe('aliasesAfterMove', () => {
  const at = (path: string) => `https://h.io/sub/${path}`
  it('redirects the old address, decoded and relative', () => {
    expect(aliasesAfterMove([], at('posts/note/a/'), at('posts/essay/a/'), true, site)).toEqual(['../note/a/'])
    expect(aliasesAfterMove([], at('posts/note/a/'), at('a/'), true, site)).toEqual(['posts/note/a/'])
    expect(aliasesAfterMove([], at('zh/p/%E6%96%B0/'), at('zh/q/%E6%96%B0/'), true, site)).toEqual(['../p/新/'])
    expect(aliasesAfterMove([], at('p/a.html'), at('q/a.html'), true, site)).toEqual(['../p/a.html'])
  })
  it('does nothing when the address did not change', () => {
    expect(aliasesAfterMove(['../x/'], at('2025/a/'), at('2025/a/'), true, site)).toEqual(['../x/'])
  })
  it('keeps earlier redirects working on a second move', () => {
    expect(aliasesAfterMove(['../note/a/', '/old/', 'https://x.io/'], at('posts/essay/a/'), at('letter/a/'), true, site))
      .toEqual(['../posts/note/a/', '/old/', 'https://x.io/', '../posts/essay/a/'])
  })
  it('never redirects a page to itself when it moves back', () => {
    expect(aliasesAfterMove(['../note/a/'], at('posts/essay/a/'), at('posts/note/a/'), true, site)).toEqual(['../essay/a/'])
    for (const alias of ['/posts/note/a', '/zh/posts/note/a/', '/sub/zh/posts/note/a/']) {
      expect(aliasesAfterMove([alias], at('zh/posts/essay/a/'), at('zh/posts/note/a/'), false, site), alias).toEqual([])
    }
  })
  it('adjusts earlier redirects even when no new one is wanted', () => {
    expect(aliasesAfterMove(['x/'], at('p/q/a/'), at('r/a/'), false, site)).toEqual(['../p/q/x/'])
  })
})

it.each([
  ['https://h.io/zh/posts/note/a/', 'posts/note', 'posts/My Essay', 'https://h.io/zh/posts/my-essay/a/'],
  ['https://h.io/posts/my-slug/', 'posts/note', 'letter/x', 'https://h.io/letter/my-slug/'],
  ['https://h.io/2025/a/', 'posts/note', 'letter', null],
  ['https://h.io/a/', '', 'letter', 'https://h.io/letter/a/'],
  ['/posts/a/', 'posts', '', '/a/'],
  ['https://h.io/posts/a/', 'posts/note', 'posts/essay', null],
])('expects %s to move from %s to %s as %s', (url, from, to, expected) => {
  expect(expectedUrl(url, from, to)).toBe(expected)
})

it('gives a page and its translations one folder, unless other pages are in it', () => {
  const page = (path: string, s = site) => buildPage(path, '', s)
  const versions = [page('content/p/a.b.md'), page('content/p/a.b.zh.md')]
  expect(planBundle(versions)).toEqual([{ from: 'content/p/a.b.md', to: 'content/p/a.b/index.md' }, { from: 'content/p/a.b.zh.md', to: 'content/p/a.b/index.zh.md' }])
  expect(planBundle([page('c/zh/a.md', dirs)])).toEqual([{ from: 'c/zh/a.md', to: 'c/zh/a/index.md' }])
  expect(bundleProblem(versions, versions)).toBeNull()
  expect(bundleProblem(versions, [...versions, page('content/p/a.b/x.md')])).toMatch(/already holds/)
  expect(bundleProblem([page('content/p/t/index.md')], [])).toMatch(/already has/)
})

it('bundles and moves localized versions using each filename and guards shared folders', () => {
  const keyed = (path: string) => buildPage(path, '---\ntranslationKey: ../wrong\n---\n', site)
  const versions = [keyed('content/p/a.md'), keyed('content/q/b.zh.md')]
  expect(planBundle(versions).map((r) => r.to)).toEqual(['content/p/a/index.md', 'content/q/b/index.zh.md'])
  expect(planMove(versions, 'z', site).map((r) => r.to)).toEqual(['content/z/a.md', 'content/z/b.zh.md'])
  const bundle = keyed('content/p/a/index.md')
  const other = buildPage('content/p/a/index.zh.md', '', site)
  expect(moveProblem([bundle], 'z', [bundle, other])).toMatch(/shares this bundle/)
})
