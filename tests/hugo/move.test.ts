import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { getField, parseFrontMatter, setFrontMatterList } from '../../src/core/frontmatter'
import { aliasesAfterMove, expectedUrl, planMove, renamed } from '../../src/core/move'
import { buildPage } from '../../src/core/pages'
import { findHugo, HugoCli } from '../../src/hugo/cli'
import { tempDir } from './helpers'

const LANGUAGES = 'defaultContentLanguage: en\nlanguages:\n  en: {weight: 1}\n  zh: {weight: 2}\n'

// Old and new addresses come from Hugo, so this holds for any address setting and any Hugo version.
it.each([
  ['two languages below a path', `baseURL: https://h.io/sub/\n${LANGUAGES}`],
  ['every language in a folder', `baseURL: https://h.io/\ndefaultContentLanguageInSubdir: true\n${LANGUAGES}`],
  ['ugly addresses', `baseURL: https://h.io/\nuglyURLs: true\n${LANGUAGES}`],
  ['addresses by section', `baseURL: https://h.io/\npermalinks: {posts: '/:section/:slug/', letter: '/l/:slug/'}\n${LANGUAGES}`],
  ['addresses by date', `baseURL: https://h.io/\npermalinks: {posts: '/:year/:slug/', letter: '/:year/:slug/'}\n${LANGUAGES}`],
])('old addresses lead to the moved post: %s', async (name, config) => {
  const text = (title: string) => `---\ntitle: ${title}\ndate: 2025-01-02\n---\nhi\n`
  const root = await tempDir({
    'hugo.yaml': config, 'layouts/_default/single.html': 'POST {{ .Title }}', 'layouts/_default/list.html': 'list', 'layouts/index.html': 'home',
    'content/posts/My Note/新 a.md': text('A'), 'content/posts/My Note/新 a.zh.md': text('甲'), 'content/posts/essay/t/index.md': text('T'), 'content/posts/essay/t/pic.txt': 'x',
  })
  const binary = await findHugo('') ?? ''
  const cli = new HugoCli(binary, root)
  const site = await cli.site()
  const seen = new Map<string, Set<string>>()
  let groups = [['content/posts/My Note/新 a.md', 'content/posts/My Note/新 a.zh.md'], ['content/posts/essay/t/index.md']]
  const listed = async () => new Map((await cli.list()).map((row) => [row.path.normalize('NFC'), row.permalink]))

  for (const folder of ['letter', 'posts/essay/deep', 'posts/My Note', 'letter']) {
    const before = await listed()
    groups = await Promise.all(groups.map(async (paths) => {
      const versions = paths.map((path) => buildPage(path, '', site))
      const renames = planMove(versions, folder, site)
      for (const { from, to } of renames) {
        await mkdir(dirname(join(root, to)), { recursive: true })
        await rename(join(root, from), join(root, to))
      }
      return paths.map((path) => renamed(path, renames))
    }).map((job, i) => job.then((next) => {
      next.forEach((path, j) => before.set(`new:${path}`, groups[i]![j]!))
      return next
    })))
    const after = await listed()
    for (const path of groups.flat()) {
      const oldPath = before.get(`new:${path}`)!
      const [oldUrl, newUrl] = [before.get(oldPath)!, after.get(path)!]
      expect(newUrl, path).toBeTruthy()
      if (/folder|below/.test(name)) {
        const { folder: from } = buildPage(oldPath, '', site)
        expect(expectedUrl(oldUrl, from, folder)).toBe(new URL(newUrl).origin + decodeURI(new URL(newUrl).pathname))
      }
      const source = await readFile(join(root, path), 'utf8')
      const aliases = (getField(parseFrontMatter(source).data, 'aliases') ?? []) as string[]
      await writeFile(join(root, path), setFrontMatterList(source, 'aliases', aliasesAfterMove(aliases, oldUrl, newUrl, true, site)))
      const id = path.slice(path.lastIndexOf('/'))
      const urls = seen.get(id) ?? new Set()
      seen.set(id, urls.add(oldUrl).add(newUrl))
    }

    await rm(join(root, 'public'), { recursive: true, force: true })
    await promisify(execFile)(binary, ['--destination', 'public'], { cwd: root })
    const finalUrls = await listed()
    for (const path of groups.flat()) {
      const now = finalUrls.get(path)!
      for (const url of seen.get(path.slice(path.lastIndexOf('/')))!) {
        const file = decodeURI(new URL(url).pathname).replace(new URL(site.baseUrl).pathname, '/').replace(/\/$/, '/index.html')
        const html = await readFile(join(root, 'public', file), 'utf8')
        if (url === now) expect(html, url).toMatch(/^POST/)
        else expect(html, url).toMatch(new RegExp(`url=["']?${now.replace(/[.%]/g, '\\$&')}`))
      }
    }
  }
}, 30000)

it('old addresses lead to the pages of a renamed collection, its own included', async () => {
  const text = (title: string, extra = '') => `---\ntitle: ${title}\ndate: 2025-01-02\n${extra}---\nhi\n`
  const root = await tempDir({
    'hugo.yaml': `baseURL: https://h.io/sub/\n${LANGUAGES}`, 'layouts/_default/single.html': 'PAGE', 'layouts/_default/list.html': 'PAGE', 'layouts/index.html': 'home',
    'content/posts/_index.md': text('Posts'), 'content/posts/trips/_index.md': text('Trips'), 'content/posts/trips/_index.zh.md': text('旅行'),
    'content/posts/trips/far/_index.md': text('Far'), 'content/posts/trips/far/a.md': text('A', 'aliases: ["../old/"]\n'), 'content/posts/trips/b/index.zh.md': text('B'),
  })
  const binary = await findHugo('') ?? ''
  const cli = new HugoCli(binary, root)
  const site = await cli.site()
  const listed = async () => new Map((await cli.list()).map((row) => [row.path.normalize('NFC'), row.permalink]))
  const before = await listed()
  const renames = [{ from: 'content/posts/trips', to: 'content/travel' }]
  await rename(join(root, renames[0]!.from), join(root, renames[0]!.to))
  const after = await listed()
  const moved = [...before.keys()].filter((path) => path.startsWith('content/posts/trips/'))
  expect(moved).toHaveLength(5)
  for (const path of moved) {
    const file = join(root, renamed(path, renames))
    const source = await readFile(file, 'utf8')
    const aliases = (getField(parseFrontMatter(source).data, 'aliases') ?? []) as string[]
    await writeFile(file, setFrontMatterList(source, 'aliases', aliasesAfterMove(aliases, before.get(path)!, after.get(renamed(path, renames))!, true, site)))
  }
  await promisify(execFile)(binary, ['--destination', 'public'], { cwd: root })
  const html = (url: string) => readFile(join(root, 'public', new URL(url).pathname.replace('/sub/', '/'), 'index.html'), 'utf8')
  for (const path of moved) {
    const now = after.get(renamed(path, renames))!
    expect(await html(now), now).toMatch(/^PAGE/)
    expect(await html(before.get(path)!), path).toContain(now)
  }
  expect(await html('https://h.io/sub/posts/trips/old/')).toContain(after.get('content/travel/far/a.md'))
}, 30000)
