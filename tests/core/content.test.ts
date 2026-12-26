import { describe, expect, it } from 'vitest'
import { applyFixes, checkContent, headingId } from '../../src/core/content'
import type { ContentContext, ContentProblem } from '../../src/core/content'
import { buildPage } from '../../src/core/pages'
import type { HugoSite, PageEntry } from '../../src/types'

const lang = (key: string, weight: number) => ({ key, label: key, weight, contentDir: 'content' })
const SITE: HugoSite = {
  baseUrl: 'https://h.io/blog/', contentDir: 'content', defaultLanguage: 'en', languages: [lang('en', 1), lang('fr', 2)],
  renders: { links: true, callouts: false, highlights: false },
}
const FILES = ['content/posts/a.md', 'content/posts/b.md', 'content/posts/b.fr.md', 'content/posts/trip/index.md', 'content/other/c d.md', 'content/posts/draft.md']
const OTHER = ['private.md', 'media/pic 1.png', 'media/doc.pdf', 'content/posts/trip/in.png', 'content/posts/near.png', 'static/img/s.png']

const build = (path: string, site: HugoSite): PageEntry =>
  buildPage(path, path.includes('draft') ? '---\ndraft: true\n---\n' : '---\ntitle: T\n---\n', site, {
    path, kind: 'page', section: 'posts', publishDate: '', expiryDate: '',
    permalink: `https://h.io/blog/${path.replace(/^content\//, '').replace(/(\/index)?\.md$/, '/')}`,
  })

function check(text: string, { path = 'content/posts/a.md', site = SITE, ...over }: { path?: string; site?: HugoSite } & Partial<ContentContext> = {}) {
  const all = [...FILES, ...OTHER]
  const published = ['img/s.png', 'posts/near.png', 'posts/trip/in.png']
  return checkContent(text, 0, {
    page: build(path, site), site, now: Date.now(), ignored: [],
    pageAt: (p) => (FILES.includes(p) ? build(p, site) : undefined),
    exists: (p) => all.includes(p),
    resolve: (link) => all.find((f) => [`/${f}`, `/${f}`.replace(/\.md$/, '')].some((x) => x.endsWith(`/${link.replace(/^(\.\.?\/)+/, '')}`))) ?? null,
    staticAddress: (p) => (p.startsWith('static/') ? p.slice(7) : null),
    isPublished: async (address) => published.includes(address),
    place: async (p, folder) => ({ path: `${folder}/${p.slice(p.lastIndexOf('/') + 1)}`, copy: true }),
    ...over,
  })
}
const fixed = async (text: string, options?: Parameters<typeof check>[1]) => applyFixes(text, (await check(text, options)).flatMap((p: ContentProblem) => p.fix ?? []))

describe('links between posts', () => {
  it.each([
    ['[[b]]', '[b](b.md)'], ['[[b|the [other] one]]', '[[b|the [other] one]]'], ['[[b|other]]', '[other](b.md)'],
    ['[[b#My Heading: x]]', '[b](b.md#my-heading-x)'], ['[[b#^block]]', '[b](b.md)'], ['[[#Here]]', '[Here](#here)'],
    ['[[c d]]', '[c d](../other/c%20d.md)'], ['[[trip/index]]', '[T](trip/index.md)'], ['[x](c%20d.md)', '[x](../other/c%20d.md)'],
  ])('%s', async (before, after) => expect(await fixed(before)).toBe(after))

  it('leaves alone what works', async () => {
    expect(await check('[a](b.md) [b](../other/c%20d.md#x) [c](/posts/b.md) [d](posts/b.md) [e](/tags/) [f](b)')).toEqual([])
  })

  it('uses relref where Hugo would leave the name of the note', async () => {
    const site = { ...SITE, renders: { links: false } }
    expect(await fixed('[x](b.md#Two words) [[c d]]', { site })).toBe('[x](b.md#Two words) [c d]({{< relref "/other/c d.md" >}})')
    expect(await fixed('[x](b.md#two)', { site })).toBe('[x]({{< relref "/posts/b.md#two" >}})')
  })

  it('names the language of a page in another one', async () => {
    expect(await fixed('[[b.fr]]')).toBe('[b.fr]({{< relref path="/posts/b.fr.md" lang="fr" >}})')
  })

  it('explains what it cannot convert', async () => {
    const text = '[[nope]] [[private]] [[draft]] [x](nope.md) [y](draft.md)'
    const problems = await check(text)
    expect(problems.map((p) => p.fix)).toEqual(Array(5).fill(undefined))
    expect(problems.map((p) => p.message).join('\n')).toMatch(/no note called "nope"[\s\S]*private\.md is not a page[\s\S]*draft[\s\S]*no such page[\s\S]*draft/)
    // Between two drafts, the link works once both are published.
    expect(await fixed('[[draft]]', { path: 'content/posts/draft.md' })).toBe('[draft](draft.md)')
  })
})

describe('images', () => {
  const bundle = { path: 'content/posts/trip/index.md' }

  it('copies an image next to a post with its own folder', async () => {
    const [problem] = await check('![[pic 1.png|300]]', bundle)
    expect(problem?.fix).toMatchObject({ text: '![](pic%201.png)', copy: { from: 'media/pic 1.png', to: 'content/posts/trip/pic 1.png' } })
    expect(await fixed('![[in.png|A cat|300]] ![x](../../../media/pic%201.png)', bundle)).toBe('![A cat](in.png) ![x](pic%201.png)')
    expect(await fixed('![[doc.pdf]]', bundle)).toBe('[doc.pdf](doc.pdf)')
  })

  it('asks for a folder first when the post has none', async () => {
    expect(await check('![[pic 1.png]]')).toMatchObject([{ needsFolder: true }])
    expect(await check('![x](near.png)')).toMatchObject([{ needsFolder: true }])
  })

  it('links to the static folder with the base path', async () => {
    expect(await fixed('![[s.png]]')).toBe('![](/blog/img/s.png)')
  })

  it('leaves alone what works', async () => {
    expect(await check('![a](/img/s.png) ![b](/blog/img/s.png) ![c](../near.png) ![d](../../img/s.png)')).toEqual([])
    expect(await check('![a](in.png) ![b](./in.png)', bundle)).toEqual([])
  })

  it('reports missing files and notes inside notes', async () => {
    expect((await check('![[gone.png]] ![x](/gone.png) ![[b]]')).map((p) => p.message)).toEqual([
      expect.stringMatching(/gone\.png was not found/), expect.stringMatching(/not found/), expect.stringMatching(/one note inside another/),
    ])
  })
})

it('puts comments first in importance, and respects the theme and the settings', async () => {
  const text = '%% a %% ==b==\n> [!note]\n'
  expect((await check(text)).map((p) => [p.check, p.level])).toEqual([['comments', 'error'], ['highlights', 'warn'], ['callouts', 'warn']])
  expect((await check(text, { site: { ...SITE, renders: { highlights: true, callouts: true } } })).map((p) => p.check)).toEqual(['comments'])
  expect((await check(text, { ignored: ['comments', 'callouts'] })).map((p) => p.check)).toEqual(['highlights'])
})

it('names headings as Hugo does', () => expect(headingId('My Head: a (b) & c_d 中文!')).toBe('my-head-a-b--c_d-中文'))
