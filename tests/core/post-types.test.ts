import { describe, expect, it } from 'vitest'
import { activityWeeks, monthWeeks, shiftMonth, withoutTranslations } from '../../src/core/activity'
import { splitContent } from '../../src/core/collections'
import { buildPage } from '../../src/core/pages'
import { appendEntry, archetypePostTypes, detectPostFolders, detectPostTypes, fill, mergePostTypes, newTypeId, postPlace, postTypeProblem } from '../../src/core/post-types'
import type { PostType } from '../../src/core/post-types'
import type { HugoSite } from '../../src/types'

const format = (pattern: string) => pattern.replace('YYYY', '2026').replace('MM', '01').replace('DD', '02').replace('HH', '14').replace('mm', '30')
const type = (change: Partial<PostType> = {}): PostType => ({ id: 'd', name: 'Diary', icon: '', path: 'diary/{{YYYY}}/{{YYYY-MM-DD}}', archetype: '', language: '', askTitle: false, entry: '', ...change })

it('fills in dates and words, and leaves inserted text alone', () => {
  expect(fill('### {{HH:mm}} {{ text }}', format, { text: 'cost $& {{YYYY}}' })).toBe('### 14:30 cost $& {{YYYY}}')
})

it('works out folder and filename', () => {
  expect(postPlace(type(), '', format)).toEqual({ folder: 'diary/2026', name: '2026-01-02' })
  expect(postPlace(type({ path: '/posts/{{YYYY}}-{{title}}.md' }), 'Hello, World', format)).toEqual({ folder: 'posts', name: '2026-hello-world' })
  expect(postPlace(type({ path: 'posts/{{YYYY}}-{{title}}' }), '  ', format)).toEqual({ folder: 'posts', name: '' })
  expect(postPlace(type({ path: '{{YYYY}}' }), '', format)).toEqual({ folder: '', name: '2026' })
})

it.each([
  [{}, null], [{ askTitle: true, path: 'p/{{title}}' }, null], [{ entry: '### {{HH:mm}} {{text}}' }, null],
  [{ name: ' ' }, /name/], [{ path: '' }, /where/], [{ path: 'p/{{title}}' }, /Ask for a title/], [{ askTitle: true, path: '{{title}}/a' }, /Only the filename/],
  [{ path: 'd/{{HH:mm}}' }, /character/], [{ path: '../x/a' }, /character/], [{ entry: 'x' }, /\{\{text\}\}/], [{ askTitle: true, path: '{{title}}', entry: '{{text}}' }, /without/],
] as [Partial<PostType>, RegExp | null][])('checks %j', (change, expected) => {
  const problem = postTypeProblem(type(change), format)
  if (expected) expect(problem).toMatch(expected)
  else expect(problem).toBeNull()
})

it('gives each type its own id', () => {
  expect(newTypeId('My Note', ['my-note', 'my-note-2'])).toBe('my-note-3')
  expect(newTypeId('📓', [])).toBe('type')
})

it.each([
  ['---\na: 1\n---\n', '---\na: 1\n---\n\n### x\n'], ['---\na: 1\n---\nhi\n\n\n', '---\na: 1\n---\nhi\n\n### x\n'],
  ['a\r\nb', 'a\r\nb\r\n\r\n### x\r\n'], ['', '### x\n'],
])('appends to %j', (source, expected) => expect(appendEntry(source, '### x\n')).toBe(expected))

it('offers the vault’s writing folders once and keeps custom shortcuts for the same folder', () => {
  const site: HugoSite = {
    baseUrl: '', contentDir: 'content/en', defaultLanguage: 'en',
    languages: [{ key: 'en', label: 'English', weight: 1, contentDir: 'content/en' }, { key: 'zh', label: 'Chinese', weight: 2, contentDir: 'content/zh' }],
  }
  const { pages, collections } = splitContent([
    'en/letter/hello.md', 'zh/letter/hello.md', 'en/posts/note/today.md', 'en/posts/note/2026/january.md',
    'en/diary/2026/january.md', 'en/poem/_index.md', 'en/letter/birthday/index.md', 'en/letter/birthday/details.md', 'en/about.md',
  ].map((path) => buildPage(`content/${path}`, '', site)))
  const shortcuts = detectPostTypes(detectPostFolders(pages, collections), [type()])
  expect(shortcuts.map((shortcut) => postPlace(shortcut, 'My next post', format))).toEqual([
    { folder: 'letter', name: 'my-next-post' },
    { folder: 'poem', name: 'my-next-post' },
    { folder: 'posts/note', name: 'my-next-post' },
  ])
  const remaining = detectPostFolders(pages.filter((page) => page.folder !== 'letter'), collections)
  expect(detectPostTypes(remaining, [type()]).map((shortcut) => shortcut.path))
    .toEqual(['poem/{{title}}', 'posts/note/{{title}}'])
})

it('uses named templates, suggests matching folders, and leaves custom templates alone', () => {
  const custom = type({ archetype: 'diary' })
  const shortcuts = archetypePostTypes(['diary', 'letter', 'note', 'travel'], ['letter', 'posts/note', 'diary'], 'posts', [custom])
  expect(shortcuts.map((shortcut) => [shortcut.archetype, postPlace(shortcut, 'When I arrived', format)])).toEqual([
    ['letter', { folder: 'letter', name: 'when-i-arrived' }],
    ['note', { folder: 'posts/note', name: 'when-i-arrived' }],
    ['travel', { folder: 'posts', name: 'when-i-arrived' }],
  ])
})

it('keeps an edited detected shortcut once, even when its folder or archetype changed', () => {
  const folders = ['letter', 'posts/note']
  const fromFolders = detectPostTypes(folders, [])
  const fromArchetypes = archetypePostTypes(['letter', 'note'], folders, '', [])
  for (const [initial, refresh] of [
    [fromFolders, (custom: PostType[]) => detectPostTypes(folders, custom)],
    [fromArchetypes, (custom: PostType[]) => archetypePostTypes(['letter', 'note'], folders, '', custom)],
  ] as const) {
    const customized = { ...initial[0]!, name: 'Correspondence', path: 'mail/{{title}}', archetype: 'personal-letter' }
    expect(mergePostTypes([customized], refresh([customized]))).toEqual([customized, initial[1]])
    expect(mergePostTypes([], refresh([]))).toEqual(initial)
  }
})

describe('activity', () => {
  const lang = (key: string, weight: number) => ({ key, label: key, weight, contentDir: 'content' })
  const site: HugoSite = { baseUrl: '', contentDir: 'content', defaultLanguage: 'en', languages: [lang('en', 1), lang('zh', 2)] }
  const page = (path: string, date: string) => buildPage(`content/${path}`, `---\ndate: ${date}\n---\n`, site)

  it('counts a post and its translation once, and ends today', () => {
    const pages = [page('a.md', '2026-01-01'), page('a.zh.md', '2026-01-01'), page('b.md', '2026-01-01'), page('c.md', '2025-12-29'), page('d.md', '2026-02-01')]
    expect(withoutTranslations(pages)).toHaveLength(4)
    // 2 January 2026 is a Friday.
    const weeks = activityWeeks(pages, '2026-01-02', 1, 2)
    expect(weeks.map((w) => w.map((d) => d && d.date.slice(5)))).toEqual([
      ['12-22', '12-23', '12-24', '12-25', '12-26', '12-27', '12-28'], ['12-29', '12-30', '12-31', '01-01', '01-02', null, null],
    ])
    expect(weeks[1]!.map((d) => d?.count)).toEqual([1, 0, 0, 2, 0, undefined, undefined])
    expect(activityWeeks(pages, '2026-01-04', 0, 1)[0]!.map((d) => d?.date.slice(5))).toEqual(['01-04', undefined, undefined, undefined, undefined, undefined, undefined])
  })

  it('shows a month in whole weeks, with days still to come', () => {
    const pages = [page('a.md', '2026-02-01'), page('a.zh.md', '2026-02-01'), page('b.md', '2026-02-28'), page('c.md', '2026-03-01')]
    // February 2026 starts on a Sunday and has 28 days.
    for (const [month, weekStart, rows, length] of [['2026-02', 0, 4, 28], ['2026-02', 1, 5, 28], ['2026-08', 0, 6, 31], ['2024-02', 1, 5, 29]] as const) {
      const weeks = monthWeeks(pages, month, weekStart)
      const days = weeks.flat().filter((d) => d !== null)
      expect([weeks.length, days.length, days[0]!.date]).toEqual([rows, length, `${month}-01`])
      expect(weeks.every((w) => w.length === 7)).toBe(true)
    }
    expect(monthWeeks(pages, '2026-02', 1).flat().filter((d) => d?.count).map((d) => [d!.date, d!.count])).toEqual([['2026-02-01', 1], ['2026-02-28', 1]])
    expect([shiftMonth('2026-01', -1), shiftMonth('2026-12', 1)]).toEqual(['2025-12', '2027-01'])
  })

  it('has four levels', () => {
    const pages = [1, 2, 3, 4, 5, 9].flatMap((n) => Array.from({ length: n }, (_v, i) => page(`${n}/${i}.md`, `2026-01-0${n}`)))
    const level = new Map(activityWeeks(pages, '2026-01-10', 0, 2).flat().map((d) => [d?.date.slice(8), d?.level]))
    expect(['01', '02', '03', '04', '05', '06', '09'].map((day) => level.get(day))).toEqual([1, 2, 3, 3, 4, 0, 4])
  })
})
