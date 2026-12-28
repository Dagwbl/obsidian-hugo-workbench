import { join } from 'node:path'
import { expect, it } from 'vitest'
import { diagnostics, editorColumn, generatedPages } from '../../src/hugo/diagnostics'
import { SitePaths } from '../../src/hugo/site-folder'
import { findHugo, HugoCli } from '../../src/hugo/cli'
import { tempDir } from './helpers'

it('retains warnings, error context and Windows filenames without duplicate summaries', () => {
  const log = [
    'WARN  issue at "C:\\Web Site\\content\\note.md:12:5"',
    'WARN  issue at "C:\\Web Site\\content\\note.md:12:5"',
    'INFO  metadata',
    'ERROR could not parse content/page.md:2:3: invalid',
    '> 2 | bad: [',
    'ERROR error building site: logged 1 error(s)',
  ].join('\r\n')
  expect(diagnostics(log, 'exit 1')).toMatchObject([
    { level: 'warn', file: 'C:\\Web Site\\content\\note.md', line: 12, column: 5 },
    { level: 'error', file: 'content/page.md', line: 2, column: 3, message: 'could not parse content/page.md:2:3: invalid\n> 2 | bad: [' },
  ])
})

it('never turns a failed process into a clean build', () => {
  expect(diagnostics('', 'Missing binary')).toEqual([{ level: 'error', message: 'Missing binary' }])
  expect(diagnostics('WARN  no layout', 'Stopped')).toMatchObject([{ level: 'warn' }, { level: 'error', message: 'Stopped' }])
  expect(diagnostics('bad config', 'exit 1')[0]?.message).toBe('bad config')
  expect(diagnostics('INFO  fine')).toEqual([])
})

it('limits diagnostic links to the intersection of vault and site', () => {
  const root = process.cwd()
  const content = join(root, 'content')
  const paths = new SitePaths(content, root)
  expect(paths.diagnosticPath(join(content, 'note.md'))).toBe('note.md')
  expect(paths.diagnosticPath('content/a/b.md')).toBe('a/b.md')
  expect(paths.diagnosticPath('layouts/theme.md')).toBeNull()
  expect(new SitePaths(root, content).diagnosticPath('../other.md')).toBeNull()
})

it('translates UTF-8 source columns to UTF-16 cursor positions', () => {
  expect(editorColumn('中🚀 [link]', 9)).toBe(4)
  expect(editorColumn('中🚀 [link]', 1)).toBe(0)
  expect(editorColumn('中🚀 [link]', 5)).toBe(1)
  expect(editorColumn('abc', 99)).toBe(3)
})

it('reads real link and image hook positions alongside a failed reference', async () => {
  const root = await tempDir({
    'hugo.toml': 'disableKinds = ["home", "section", "taxonomy", "term"]',
    'layouts/single.html': '{{ .Content }}',
    'layouts/_markup/render-link.html': '{{ warnf "link %s at %s" .Destination .Position }}',
    'layouts/_markup/render-image.html': '{{ warnf "image %s at %s" .Destination .Position }}',
    'content/a note.md': '---\ntitle: Test\n---\n中🚀 [link](missing.md)\n\n![alt](missing.png)\n\n{{< ref "unknown.md" >}}',
  })
  const cli = new HugoCli((await findHugo(''))!, root)
  const { findings: report } = await cli.diagnose()
  expect(report).toEqual(expect.arrayContaining([
    expect.objectContaining({ level: 'warn', message: expect.stringContaining('link missing.md'), line: 4, column: 9 }),
    expect.objectContaining({ level: 'warn', message: expect.stringContaining('image missing.png'), line: 6, column: 1 }),
    expect.objectContaining({ level: 'error', message: expect.stringContaining('unknown.md'), line: 8 }),
  ]))
  expect(report.filter((item) => item.file).map((item) => new SitePaths(root, root).diagnosticPath(item.file!))).toEqual(Array(3).fill('content/a note.md'))
})

it('sums the Hugo Pages row across languages without counting paginators', () => {
  expect(generatedPages('  Pages   │  12 │ 4 \r\n Paginator pages  │ 1 │ 0')).toBe(16)
  expect(generatedPages('No table')).toBeUndefined()
})

it('reads page counts from an actual build', async () => {
  const root = await tempDir({ 'hugo.toml': 'baseURL = "https://example.org/"', 'content/post.md': 'Published', 'layouts/single.html': '{{ .Content }}' })
  const cli = new HugoCli((await findHugo(''))!, root)
  expect((await cli.diagnose()).generated).toBeGreaterThan(0)
})
