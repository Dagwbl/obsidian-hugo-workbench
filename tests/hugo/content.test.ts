import { execFile } from 'node:child_process'
import { access, copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { applyFixes, checkContent } from '../../src/core/content'
import type { ContentContext } from '../../src/core/content'
import { parseFrontMatter } from '../../src/core/frontmatter'
import { buildPage, pageState, translationStatus } from '../../src/core/pages'
import { findHugo, HugoCli } from '../../src/hugo/cli'
import { tempDir } from './helpers'

const binary = (await findHugo(''))!
// Hugo writes no file for an empty page.
const LAYOUT = '<main>{{ .Content }}</main>'
const POST = `---
title: Trip
---
[[b]] [[b#Two Words|two]] [[c d]] [[b.fr]] ![[pic 1.png]] ![[s.png]] ![y](near.png)
[one](b.md) [far](../../other/c%20d.md) [short](c%20d.md)
`
const FILES: Record<string, string> = {
  'layouts/_default/single.html': LAYOUT, 'layouts/_default/list.html': LAYOUT, 'layouts/index.html': LAYOUT,
  'content/posts/trip/index.md': POST, 'content/posts/b.md': '---\ntitle: B\n---\n## Two Words\n', 'content/other/c d.md': '---\ntitle: C\n---\n',
  'content/posts/near.png': 'near', 'media/pic 1.png': 'pic', 'static/img/s.png': 's',
}
const FRENCH = { 'content/posts/b.fr.md': '---\ntitle: BF\n---\n' }

async function open(root: string, files: string[]) {
  const cli = new HugoCli(binary, root)
  const site = await cli.site()
  const rows = new Map((await cli.list()).map((row) => [row.path, row]))
  const pageAt = async (path: string) => buildPage(path, await readFile(join(root, path), 'utf8'), site, rows.get(path))
  const pages = new Map(await Promise.all(files.filter((f) => /^content.*\.md$/.test(f)).map(async (f) => [f, await pageAt(f)] as const)))
  const context = (path: string): ContentContext => ({
    page: pages.get(path)!, site, now: Date.now(), ignored: [],
    pageAt: (p) => pages.get(p), exists: (p) => files.includes(p),
    resolve: (link) => files.find((f) => [`/${f}`, `/${f}`.replace(/\.md$/, '')].some((x) => x.endsWith(`/${link}`))) ?? null,
    staticAddress: (p) => (p.startsWith('static/') ? p.slice(7) : null),
    isPublished: (address, tree) => Promise.any((tree && tree !== 'published' ? [tree] : ['static', 'content']).map((d) => access(join(root, d, address)))).then(() => true, () => false),
    place: (p, folder) => Promise.resolve({ path: `${folder}/${p.slice(p.lastIndexOf('/') + 1)}`, copy: true }),
  })
  return { cli, site, pages, context }
}

it.each([
  ['one language', '', {}], ['two languages', 'defaultContentLanguage = "en"\n[languages.en]\nweight = 1\n[languages.fr]\nweight = 2\n', FRENCH],
])('converts a post so that Hugo finds everything, with %s', async (_name, config, more) => {
  const files = { ...FILES, ...more, 'hugo.toml': `baseURL = "https://h.io/blog/"\n${config}` }
  const root = await tempDir(files)
  const { context } = await open(root, Object.keys(files))
  const path = 'content/posts/trip/index.md'
  const problems = await checkContent(POST, parseFrontMatter(POST).bodyStart, context(path))
  for (const { fix } of problems) if (fix?.copy) await copyFile(join(root, fix.copy.from), join(root, fix.copy.to))
  await writeFile(join(root, path), applyFixes(POST, problems.flatMap((p) => p.fix ?? [])))
  await promisify(execFile)(binary, ['-d', 'out'], { cwd: root })

  const html = await readFile(join(root, 'out/posts/trip/index.html'), 'utf8')
  const missing: string[] = []
  const addresses = [...html.matchAll(/(?:href|src)="([^"]*)"/g)].map((m) => new URL(m[1]!, 'https://h.io/blog/posts/trip/'))
  for (const { pathname } of addresses) {
    const file = decodeURIComponent(pathname).replace(/^\/blog/, '').replace(/\/$/, '/index.html')
    await access(join(root, 'out', file)).catch(() => missing.push(pathname))
  }
  expect(missing).toEqual([])
  expect(addresses).toHaveLength(more === FRENCH ? 10 : 9)
  expect(html).toContain('/blog/posts/b/#two-words')
  if (more !== FRENCH) expect(html).toContain('[[b.fr]]')
  // And once converted, there is nothing left to report but the link to a note that does not exist.
  const after = await open(root, [...Object.keys(files), 'content/posts/trip/pic 1.png', 'content/posts/trip/near.png'])
  const text = await readFile(join(root, path), 'utf8')
  expect(await checkContent(text, parseFrontMatter(text).bodyStart, after.context(path))).toHaveLength(more === FRENCH ? 0 : 1)
})

it('looks for templates of the site and its themes', async () => {
  const renders = async (files: Record<string, string>, config = '') => (await new HugoCli(binary, await tempDir({ 'hugo.toml': `baseURL = "/"\n${config}`, ...files })).site()).renders
  const hook = '{{ .Text }}'
  expect((await renders({}))?.callouts).toBe(false)
  expect(await renders({ 'layouts/_default/_markup/render-blockquote-alert.html': hook, 'layouts/_default/_markup/render-link.html': hook })).toMatchObject({ callouts: true, links: true })
  expect((await renders({ 'themes/t/layouts/_markup/render-blockquote.html': hook }, 'theme = "t"'))?.callouts).toBe(true)
  expect((await renders({ 'themes/t/layouts/x.html': hook }, 'theme = "t"'))?.callouts).toBe(false)
})

it('agrees with Hugo on what is online', async () => {
  const post = (inner: string) => `---\ntitle: X\n${inner}\n---\n`
  const files = {
    'hugo.toml': 'baseURL = "https://h.io/"\n', 'layouts/_default/single.html': LAYOUT, 'layouts/_default/list.html': LAYOUT, 'layouts/index.html': LAYOUT,
    'content/live.md': post('date: 2024-01-01'), 'content/later.md': post('date: 2099-01-01'), 'content/later2.md': post('date: 2024-01-01\npublishDate: 2099-01-01'),
    'content/gone.md': post('date: 2020-01-01\nexpiryDate: 2021-01-01'), 'content/draft.md': post('draft: true'),
  }
  const root = await tempDir(files)
  const { site, pages } = await open(root, Object.keys(files))
  await promisify(execFile)(binary, ['-d', 'out'], { cwd: root })
  for (const [path, page] of pages) {
    const online = await access(join(root, 'out', path.slice(8, -3), 'index.html')).then(() => true, () => false)
    expect(pageState(page, site) === 'live', path).toBe(online)
  }
  expect([...pages.values()].map((p) => pageState(p, site))).toEqual(['live', 'scheduled', 'scheduled', 'expired', 'draft'])
})

it('matches heading fragments in the HTML Hugo actually emits', async () => {
  const body = [
    '## A [link](https://example.org) and a `word`', '## 中文', '## 中文',
    '## Explicit {#MixedCase}', '## My _test_', '## !!!', 'Setext heading', '=============',
  ].join('\n\n').replace('heading\n\n=', 'heading\n=')
  const files = { 'hugo.toml': 'baseURL = "https://example.org/"', 'layouts/single.html': LAYOUT, 'content/article.md': body }
  const root = await tempDir(files)
  const { context } = await open(root, Object.keys(files))
  await promisify(execFile)(binary, ['-d', 'out'], { cwd: root })
  const html = await readFile(join(root, 'out/article/index.html'), 'utf8')
  const anchors = [...html.matchAll(/<h\d id="([^"]+)"/g)].map((m) => m[1]!)
  expect(anchors).toHaveLength(7)
  const links = anchors.map((id) => `[go](#${encodeURIComponent(id)})`).join(' ')
  expect(await checkContent(body + '\n\n' + links, 0, context('content/article.md'))).toEqual([])
})

it('repairs static URLs without dropping titles, queries or fragments', async () => {
  const body = '![photo](images/photo.png?v=2#detail "Caption")'
  const files = {
    'hugo.toml': 'baseURL = "https://example.org/blog/"', 'layouts/single.html': LAYOUT,
    'content/post.md': body, 'static/images/photo.png': 'file',
  }
  const root = await tempDir(files)
  const { context } = await open(root, Object.keys(files))
  const problems = await checkContent(body, 0, context('content/post.md'))
  const repaired = applyFixes(body, problems.flatMap((problem) => problem.fix ?? []))
  await writeFile(join(root, 'content/post.md'), repaired)
  await promisify(execFile)(binary, ['-d', 'out'], { cwd: root })
  const html = await readFile(join(root, 'out/post/index.html'), 'utf8')
  expect(html).toContain('src="/blog/images/photo.png?v=2#detail"')
  expect(html).toContain('title="Caption"')
  await access(join(root, 'out/images/photo.png'))
})

it('matches Hugo translations across sections and localized bundle names', async () => {
  const files = {
    'hugo.toml': 'defaultContentLanguage = "en"\n[languages.en]\n[languages.fr]\n',
    'layouts/page.html': '{{ range .Translations }}{{ .RelPermalink }}{{ end }}',
    'content/travel/trip.md': '---\ntranslationKey: journey\n---\n',
    'content/notes/voyage/index.fr.md': '+++\ntranslationKey = "journey"\n+++\n',
  }
  const root = await tempDir(files)
  const { site, pages } = await open(root, Object.keys(files))
  await promisify(execFile)(binary, ['-d', 'out'], { cwd: root })
  const en = pages.get('content/travel/trip.md')!
  const fr = pages.get('content/notes/voyage/index.fr.md')!
  for (const [from, to] of [[en, fr], [fr, en]] as const) {
    const status = translationStatus(from, [...pages.values()], site)
    expect(status.existing[to.language]).toBe(to.path)
    const html = await readFile(join(root, 'out', new URL(from.permalink!, 'https://h.io').pathname, 'index.html'), 'utf8')
    expect(html.trim()).toBe(new URL(to.permalink!, 'https://h.io').pathname)
  }
})
