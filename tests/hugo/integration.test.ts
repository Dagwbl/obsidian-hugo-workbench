import { readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { buildPage } from '../../src/core/pages'
import { autoSelect, toPublishPage } from '../../src/core/publish'
import { findHugo, HugoCli, previewUrl } from '../../src/hugo/cli'
import { HugoServer } from '../../src/hugo/server'
import { isAlive, tempDir, until, write } from './helpers'

const page = (title: string) => `---\ntitle: '${title}'\ndate: 2025-01-01\n---\nhi\n`
const SITE = {
  'hugo.yaml': `baseURL: https://example.org/blog
title: T
defaultContentLanguage: en
disableKinds: [taxonomy, term, rss, sitemap]
languages:
  zh: {label: Chinese, weight: 2, contentDir: content_zh}
  en: {label: English, weight: 1}
`,
  'layouts/_default/single.html': 'single {{ .Title }}',
  'layouts/_default/list.html': 'list',
  'layouts/index.html': 'home',
  'archetypes/default.md': '---\ntitle: "{{ .File.ContentBaseName }}"\ndraft: true\n---\n',
  'content/posts/a.md': page('A, "q"'),
  'content/posts/b.zh.md': page('B'),
  'content_zh/posts/a.md': page('甲'),
}

let binary: string
beforeAll(async () => { binary = await findHugo('') ?? '' })

describe('HugoCli', () => {
  it('reads version, config and list', async () => {
    const cli = new HugoCli(binary, await tempDir(SITE))
    expect(await cli.version()).toMatch(/^hugo v\d/)
    const site = await cli.site()
    expect(site).toEqual({
      renders: { links: true, images: true, callouts: false, highlights: false },
      baseUrl: 'https://example.org/blog',
      contentDir: 'content',
      defaultLanguage: 'en',
      languages: [
        { key: 'en', label: 'English', weight: 1, contentDir: 'content' },
        { key: 'zh', label: 'Chinese', weight: 2, contentDir: 'content_zh' },
      ],
    })
    const links = Object.fromEntries((await cli.list()).map((row) => [row.path, row.permalink]))
    expect(links).toEqual({
      'content/posts/a.md': 'https://example.org/blog/posts/a/',
      'content/posts/b.zh.md': 'https://example.org/blog/zh/posts/b/',
      'content_zh/posts/a.md': 'https://example.org/blog/zh/posts/a/',
    })
  })

  it('rejects with the reason when the config is broken', async () => {
    const cli = new HugoCli(binary, await tempDir({ 'hugo.yaml': 'a: [' }))
    await expect(cli.site()).rejects.toThrow(/^failed to load config/)
  })

  it('reports duplicate alias targets from an in-memory publication build', async () => {
    const root = await tempDir({
      'hugo.toml': 'baseURL = "https://example.org/"',
      'layouts/single.html': '{{ .Content }}',
      'content/first.md': '---\naliases: [/shared/]\n---\nFirst',
      'content/second.md': '---\naliases: [/shared/]\n---\nSecond',
    })
    const cli = new HugoCli(binary, root)
    expect((await cli.duplicatePaths()).join(' ')).toMatch(/shared[\\/]index.html/)
    await write(join(root, 'content/second.md'), page('Second'))
    expect(await cli.duplicatePaths()).toEqual([])
  })

  it('creates content from the archetype, in any content folder', async () => {
    const root = await tempDir(SITE)
    const cli = new HugoCli(binary, root)
    for (const path of ['content/posts/new.zh.md', 'content_zh/posts/新.md', 'content/content/-x.md']) {
      await cli.newContent(path)
      expect(await readFile(join(root, path), 'utf8')).toContain('draft: true')
    }
  })

  it('uses the archetype it is told to', async () => {
    const root = await tempDir({ ...SITE, 'archetypes/diary.md': '---\ntitle: "D {{ .File.ContentBaseName }}"\n---\n' })
    await new HugoCli(binary, root).newContent('content/posts/2026-01-02.zh.md', 'diary')
    expect(await readFile(join(root, 'content/posts/2026-01-02.zh.md'), 'utf8')).toContain('title: "D 2026-01-02"')
  })

  it('never overwrites, and refuses paths outside the content folders', async () => {
    const root = await tempDir(SITE)
    const cli = new HugoCli(binary, root)
    await expect(cli.newContent('content/posts/a.md')).rejects.toThrow(/already exists/)
    expect(await readFile(join(root, 'content/posts/a.md'), 'utf8')).toBe(SITE['content/posts/a.md'])
    for (const path of [join(root, 'content/x.md'), 'content/../x.md', 'content\\..\\x.md', 'C:\\x.md', 'posts/x.md', 'content', '']) {
      await expect(cli.newContent(path), path).rejects.toThrow(/content folder/)
    }
  })

  it('leaves nothing behind when the archetype is broken', async () => {
    const root = await tempDir({ ...SITE, 'archetypes/default.md': '{{ .Nope }}' })
    const cli = new HugoCli(binary, root)
    await expect(cli.newContent('content/posts/x.md')).rejects.toThrow(/archetype/)
    await expect(readFile(join(root, 'content/posts/x.md'))).rejects.toThrow(/ENOENT/)
  })
})

describe('HugoServer with Hugo', () => {
  it('serves on another port when 1313 is busy, reports and clears a template error, and stops', async () => {
    const blocker = createServer()
    onTestFinished(() => { blocker.close() })
    // Already in use is just as good.
    await new Promise<void>((resolve) => blocker.once('error', () => resolve()).listen(1313, '127.0.0.1', resolve))

    const root = await tempDir(SITE)
    const server = new HugoServer(binary, root, ['--renderToMemory'])
    onTestFinished(() => server.kill())
    await server.start()
    const { url } = server.status
    expect(url).toMatch(/^http:\/\/localhost:\d+\/blog\/$/)
    expect(url).not.toContain(':1313/')

    const target = previewUrl('https://example.org/blog/zh/posts/a/', 'https://example.org/blog', url!)
    expect(await (await fetch(target)).text()).toContain('single 甲')

    await write(join(root, 'layouts/_default/single.html'), '{{ .Nope }}')
    expect((await until(server, (s) => s.error !== null)).error).toMatch(/single\.html:1:3.*Nope/)
    expect(server.status.state).toBe('running')
    await write(join(root, 'layouts/_default/single.html'), 'fixed {{ .Title }}')
    await until(server, (s) => s.error === null)
    expect(await (await fetch(target)).text()).toContain('fixed 甲')

    const pid = server.pid!
    expect(isAlive(pid)).toBe(true)
    await server.stop()
    expect(isAlive(pid)).toBe(false)
    await expect(fetch(target)).rejects.toThrow()
  }, 20000)

  it('rejects with the template error when the first build fails', async () => {
    const server = new HugoServer(binary, await tempDir({ ...SITE, 'layouts/_default/single.html': '{{ .Nope }}' }), ['--renderToMemory'])
    await expect(server.start()).rejects.toThrow(/^error building site.*Nope/)
    expect(server.status.state).toBe('failed')
  })
})

describe('new content on a site with problems', () => {
  // Hugo leaves an unpublishable "Content Placeholder" page behind in these cases.
  it.each([
    ['another page has broken front matter', { 'content/posts/bad.md': '---\ntitle: [x\n---\n' }, 'content/posts/x.md'],
    ['a bundle already has that name', { 'content/posts/b/index.md': '---\ntitle: B\n---\n' }, 'content/posts/b.md'],
  ])('leaves no placeholder when %s', async (_name, extra, path) => {
    const root = await tempDir({ ...SITE, ...extra } as Record<string, string>)
    // Some older versions create a normal page here instead, which is fine too.
    const failed = await new HugoCli(binary, root).newContent(path).then(() => false, () => true)
    const text = await readFile(join(root, path), 'utf8').catch(() => null)
    if (failed) expect(text).toBeNull()
    else expect(text).toMatch(/^---\ntitle: "/)
    expect(text ?? '').not.toContain('Content Placeholder')
  })
})

it('test-builds without writing anything, and reports what would break the published site', async () => {
  const root = await tempDir(SITE)
  const cli = new HugoCli(binary, root)
  await cli.check()
  await expect(readFile(join(root, 'public/index.html'))).rejects.toThrow(/ENOENT/)
  await write(join(root, 'content/posts/bad.md'), 'text {{< nosuch >}}')
  await expect(cli.check()).rejects.toThrow(/nosuch/)
})

it('respects inherited drafts and explicit overrides in publication selection', async () => {
  const files = {
    'hugo.toml': 'title = "Journal"',
    'content/posts/_index.md': '---\ncascade:\n  draft: true\n---\n',
    'content/posts/private.md': page('Private'),
    'content/posts/public.md': '---\ndraft: false\n---\n',
  }
  const cli = new HugoCli(binary, await tempDir(files))
  const site = await cli.site()
  const rows = await cli.list()
  for (const path of ['content/posts/private.md', 'content/posts/public.md'] as const) {
    const row = rows.find((r) => r.path === path)
    const post = buildPage(path, files[path], site, row)
    expect(row?.draft).toBe(path.includes('private'))
    expect(autoSelect(toPublishPage('new', post, site, true))).toBe(path.includes('public'))
  }
})
