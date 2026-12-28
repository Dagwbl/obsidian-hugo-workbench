import { withoutTranslations } from '../../src/core/activity'
import { translationSkeleton } from '../../src/core/frontmatter'
import { describe, expect, it } from 'vitest'
import { buildPage, expectsTranslation, filterPages, MAIN_SECTIONS, pageState, translationPath, taxonomiesOf, translationStatus } from '../../src/core/pages'
import type { HugoSite, PageEntry, PageFilter } from '../../src/types'

const lang = (key: string, weight: number, contentDir = 'content') => ({ key, label: key, weight, contentDir })
const site: HugoSite = { baseUrl: 'https://h.io/', contentDir: 'content', defaultLanguage: 'en', languages: [lang('en', 1), lang('zh', 2)] }
const dirs: HugoSite = { ...site, contentDir: 'content/en', languages: [lang('en', 1, 'content/en'), lang('zh', 2, 'content/zh')] }
const nested: HugoSite = { ...site, languages: [lang('en', 1), lang('zh', 2, 'content/zh')] }
const page = (path: string, inner = '', s = site) => buildPage(path, `---\n${inner}\n---\n`, s)
const none: PageFilter = { text: '', folder: '', language: '', draft: 'all', terms: {}, from: '', to: '', missingLanguage: '' }

describe('buildPage', () => {
  it('fills every field', () => {
    const row = { path: 'content/posts/note/a.zh.md', permalink: 'https://h.io/zh/a/', kind: 'page', section: 'posts', publishDate: '2025-01-02T00:00:00Z', expiryDate: '0001-01-01T00:00:00Z' }
    expect(buildPage(row.path, '---\ntitle: T\ndate: 2025-01-02\ndraft: true\ntags: [a, 2, null]\n---\n', site, row)).toEqual({
      path: row.path, title: 'T', date: '2025-01-02', draft: true, publishAt: Date.UTC(2025, 0, 2), expireAt: null, terms: { tags: ['a', '2'] }, folder: 'posts/note', language: 'zh',
      kind: 'page', bundle: null, description: '', weight: 0,
      pathKey: 'posts/note/a', translationKey: '', permalink: row.permalink,
    })
  })

  it('falls back when front matter is missing or broken', () => {
    expect(buildPage('content/a.zh.md', 'text', site)).toMatchObject({ title: 'a', date: null, draft: false, terms: {}, folder: '', permalink: null })
    expect(page('content/a.md', 'a: [1').error).toBeTruthy()
  })

  it.each([
    ['content/v1.2.md', site, 'en', 'v1.2'], ['content/v1.2.zh.md', site, 'zh', 'v1.2'], ['content/a.fr.md', site, 'en', 'a.fr'],
    ['content/_index.zh.md', site, 'zh', '_index'], ['content/zh.md', site, 'en', 'zh'],
    ['content/zh/p/a.md', dirs, 'zh', 'p/a'], ['content/en/p/a.md', dirs, 'en', 'p/a'], ['content/en/p/a.zh.md', dirs, 'zh', 'p/a'],
    ['content/zh/a.md', nested, 'zh', 'a'], ['content/zhx/a.md', nested, 'en', 'zhx/a'],
  ])('%s: language and key', (path, s, language, pathKey) => {
    expect(page(path, '', s)).toMatchObject({ language, pathKey })
  })

  it.each([
    ['2025-01-01T00:30:00+08:00', '2025-01-01'], ['"2025-01-01 23:59:00 -0800"', '2025-01-01'], ['2025-1-2', '2025-01-02'],
    ['', null], ['soon', null], ['2025-13-01', null], ['2025', null],
  ])('date %s is the written day', (raw, date) => expect(page('content/a.md', `date: ${raw}`).date).toBe(date))

  it('keeps the written day of TOML dates', () => {
    expect(buildPage('content/a.md', '+++\ndate = 2025-01-01T00:30:00+08:00\n+++\n', site).date).toBe('2025-01-01')
    expect(buildPage('content/a.md', '+++\ndate = 2025-01-01\n+++\n', site).date).toBe('2025-01-01')
  })

  it('accepts a single tag, string booleans and any key case', () => {
    expect(page('content/a.md', 'Tags: one tag\nDraft: "true"\nTitle: X')).toMatchObject({ terms: { tags: ['one tag'] }, draft: true, title: 'X' })
    expect(page('content/a.md', 'draft: "false"').draft).toBe(false)
  })
})

describe('translations', () => {
  it('lists existing and missing languages', () => {
    const [a, b, c] = [page('content/p/a.md'), page('content/p/a.zh.md'), page('content/q/a.zh.md')]
    expect(translationStatus(a, [a, b, c], site)).toEqual({ existing: { en: a.path, zh: b.path }, missing: [], conflicts: [] })
    expect(translationStatus(c, [a, b, c], site)).toEqual({ existing: { zh: c.path }, missing: ['en'], conflicts: [] })
  })

  it('reports two files claiming one language', () => {
    const all = [page('content/about.en.md'), page('content/about.md')]
    for (const p of all) {
      expect(translationStatus(p, all, site)).toEqual({ existing: { en: p.path }, missing: ['zh'], conflicts: ['content/about.en.md', 'content/about.md'] })
    }
  })

  it.each([
    ['content/posts/a.md', 'zh', site, 'content/posts/a.zh.md'], ['content/posts/a.zh.md', 'en', site, 'content/posts/a.en.md'],
    ['content/v1.2.md', 'zh', site, 'content/v1.2.zh.md'], ['content/en/p/a.md', 'zh', dirs, 'content/zh/p/a.md'],
    ['content/zh/p/a.zh.md', 'en', dirs, 'content/en/p/a.en.md'], ['content/zh/a.md', 'en', nested, 'content/a.md'],
  ])('%s to %s', (path, language, s, expected) => {
    const from = page(path, '', s)
    expect(translationPath(from, language, s)).toBe(expected)
    expect(page(expected, '', s)).toMatchObject({ language, pathKey: from.pathKey })
  })

  it('rejects an unknown language', () => expect(() => translationPath(page('content/a.md'), 'fr', site)).toThrow())
})

describe('taxonomies', () => {
  it('reads the ones the site has, the usual ones first', () => {
    const own = { ...site, taxonomies: ['Places', 'tags', 'series'] }
    expect(taxonomiesOf(own)).toEqual(['series', 'tags', 'Places'])
    const text = '---\nseries: Rock\ntags: [a]\nplaces: [Kingston]\ncategories: [x]\n---\n'
    expect(buildPage('content/a.md', text, own).terms).toEqual({ series: ['Rock'], tags: ['a'], Places: ['Kingston'] })
    expect(buildPage('content/a.md', text, site).terms).toEqual({ categories: ['x'], tags: ['a'] })
    const pages = [buildPage('content/a.md', text, own), buildPage('content/b.md', '---\ntags: [a]\n---\n', own)]
    expect(filterPages(pages, { ...none, terms: { tags: ['A'], series: ['rock'] } }, own).map((p) => p.path)).toEqual(['content/a.md'])
  })
})

describe('filterPages', () => {
  const all = [
    page('content/posts/a.md', 'title: Old\ndate: 2024-01-01\ntags: [Go]'), page('content/posts/note/b.md', 'title: Undated\ndraft: true'),
    page('content/posts/note/b.zh.md', 'title: 新\ndate: 2025-06-01'), page('content/posts2/c.zh.md', 'title: Cafe\u0301\ndate: 2025-01-01'),
  ]
  const names = (f: Partial<PageFilter>) => filterPages(all, { ...none, ...f }, site).map((p) => p.path.replace(/^content\/|\.md$/g, ''))

  it.each<[Partial<PageFilter>, string[]]>([
    [{}, ['posts/note/b.zh', 'posts2/c.zh', 'posts/a', 'posts/note/b']],
    [{ text: ' OLD ' }, ['posts/a']], [{ text: 'NOTE/' }, ['posts/note/b.zh', 'posts/note/b']], [{ text: 'caf\u00e9' }, ['posts2/c.zh']],
    [{ folder: 'posts' }, ['posts/note/b.zh', 'posts/a', 'posts/note/b']], [{ language: 'zh' }, ['posts/note/b.zh', 'posts2/c.zh']],
    [{ draft: 'draft' }, ['posts/note/b']], [{ draft: 'published', language: 'en' }, ['posts/a']], [{ terms: { tags: ['go'] } }, ['posts/a']], [{ terms: { tags: ['go', 'nothing'] } }, []],
    [{ from: '2024-01-01', to: '2025-01-01' }, ['posts2/c.zh', 'posts/a']], [{ missingLanguage: 'zh' }, ['posts/a']], [{ missingLanguage: 'en' }, ['posts2/c.zh']],
  ])('%j', (filter, expected) => expect(names(filter)).toEqual(expected))

  it('does not reorder its input', () => {
    const before = [...all]
    filterPages(all, none, site)
    expect(all).toEqual(before)
  })
})

describe('main sections', () => {
  const sections: HugoSite = { ...site, mainSections: ['posts', 'letter'] }
  const paths = ['content/posts/note/a.md', 'content/letter/b.md', 'content/diary/2025/c.md', 'content/posts2/d.md', 'content/about.md']
  const all = paths.map((path) => buildPage(path, '', site))
  const any = { text: '', folder: '', language: '', draft: 'all', terms: {}, from: '', to: '', missingLanguage: '' } as const
  const names = (filter: Partial<PageFilter>, s = sections, offered?: (p: PageEntry) => boolean) =>
    filterPages(all, { ...any, ...filter }, s, offered).map((p) => p.path).sort()

  it('keeps only the sections Hugo calls main', () => {
    expect(names({ folder: MAIN_SECTIONS })).toEqual(['content/letter/b.md', 'content/posts/note/a.md'])
    expect(names({})).toHaveLength(5)
  })
  it('keeps everything when Hugo names none', () => {
    expect(names({ folder: MAIN_SECTIONS }, site)).toHaveLength(5)
  })
  it('expects translations in main sections, chosen folders, or everywhere', () => {
    const expected = (folders: string[], s = sections) => all.filter((p) => expectsTranslation(p, folders, s)).map((p) => p.path)
    expect(expected([])).toEqual(['content/posts/note/a.md', 'content/letter/b.md'])
    expect(expected([], site)).toHaveLength(5)
    expect(expected(['diary'])).toEqual(['content/diary/2025/c.md'])
    expect(expected(['*'])).toHaveLength(5)
  })
  it('does not call a page untranslated where none is expected', () => {
    expect(names({ missingLanguage: 'zh' }, sections, (p) => expectsTranslation(p, [], sections)))
      .toEqual(['content/letter/b.md', 'content/posts/note/a.md'])
  })
})

it('shows the filename when the title is not a single value', () => {
  expect(buildPage('content/a.md', '---\ntitle: [x, y]\nslug: {a: 1}\n---\n', site).title).toBe('a')
})

describe('pageState', () => {
  const now = Date.UTC(2026, 0, 1)
  const state = (inner: string, s = site) => pageState(page('content/a.md', inner), s, now)

  it('follows the dates as Hugo does', () => {
    expect(state('date: 2025-01-01')).toBe('live')
    expect(state('')).toBe('live')
    expect(state('date: 2027-01-01')).toBe('scheduled')
    expect(state('date: 2025-01-01\npublishDate: 2027-01-01')).toBe('scheduled')
    expect(state('date: 2027-01-01\npublishDate: 2025-01-01')).toBe('live')
    expect(state('expiryDate: 2025-01-01')).toBe('expired')
    expect(state('date: 2027-01-01\ndraft: true')).toBe('draft')
    expect(state('date: 2027-01-01', { ...site, buildFuture: true })).toBe('live')
    expect(state('expiryDate: 2025-01-01', { ...site, buildExpired: true })).toBe('live')
  })

  it('believes Hugo over the front matter', () => {
    const row = { path: 'content/a.md', permalink: '', kind: 'page', section: '', publishDate: '2027-01-01T00:00:00-05:00', expiryDate: '0001-01-01T00:00:00Z' }
    expect(pageState(buildPage(row.path, '---\ndate: 2025-01-01\n---\n', site, row), site, now)).toBe('scheduled')
  })

  it('filters by it', () => {
    const all = [page('content/a.md', 'date: 2025-01-01'), page('content/b.md', 'date: 2027-01-01'), page('content/c.md', 'expiryDate: 2025-01-01'), page('content/d.md', 'draft: true')]
    const by = (draft: PageFilter['draft']) => filterPages(all, { ...none, draft }, site, undefined, now).map((p) => p.path)
    expect([by('published'), by('scheduled'), by('expired'), by('draft')]).toEqual([['content/a.md'], ['content/b.md'], ['content/c.md'], ['content/d.md']])
  })
})

describe('explicit translation keys', () => {
  it('matches localized names in different folders and formats, including drafts', () => {
    const en = page('content/en/travel/trip.md', 'TranslationKey: Journey', dirs)
    const zh = buildPage('content/zh/notes/旅行/index.md', '+++\ntranslationKey = "Journey"\ndraft = true\n+++\n', dirs)
    const other = buildPage('content/zh/travel/trip.md', '{"translationKey":"journey"}\n', dirs)
    const pages = [en, zh, other]
    expect(translationStatus(en, pages, dirs)).toEqual({ existing: { en: en.path, zh: zh.path }, missing: [], conflicts: [] })
    expect(filterPages(pages, { ...none, missingLanguage: 'en' }, dirs)).toEqual([other])
    expect(filterPages(pages, { ...none, text: 'JOURNEY' }, dirs)).toHaveLength(3)
    expect(withoutTranslations(pages)).toEqual([en, other])
  })

  it('keeps path matching, explicit groups and collection pages separate', () => {
    const a = page('content/p/a.md', 'translationKey: ""')
    const b = page('content/p/a.zh.md', 'translationKey: p/a')
    const c = page('content/p/_index.md', 'translationKey: p/a')
    const d = page('content/other.zh.md', 'translationKey: p/a')
    const all = [a, b, c, d]
    expect(translationStatus(a, all, site).missing).toEqual(['zh'])
    expect(translationStatus(b, all, site)).toMatchObject({ missing: ['en'], conflicts: [d.path, b.path] })
    expect(withoutTranslations(all)).toEqual([a, b, c])
  })

  it('copies an opaque key into the draft without using it in a filename', () => {
    const source = '---\ntranslationKey: ../../private/key\n---\nBody'
    const en = buildPage('content/posts/a.md', source, site)
    const path = translationPath(en, 'zh', site)
    expect(path).toBe('content/posts/a.zh.md')
    expect(buildPage(path, translationSkeleton(source), site)).toMatchObject({ draft: true, translationKey: '../../private/key' })
  })
})
