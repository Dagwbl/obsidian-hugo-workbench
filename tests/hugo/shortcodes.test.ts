import { join } from 'node:path'
import { expect, it } from 'vitest'
import { HUGO_SHORTCODES, writeShortcode } from '../../src/core/shortcodes'
import { findHugo, HugoCli, isOldHugo } from '../../src/hugo/cli'
import { diskFiles, findShortcodes, parseMounts } from '../../src/hugo/shortcodes'
import { tempDir, write } from './helpers'

it('finds the shortcodes of a site and its theme, and writes them so that Hugo builds', async () => {
  const root = await tempDir()
  const files = {
    'hugo.toml': "theme = 'plain'\ndisableKinds = ['taxonomy', 'term', 'rss', 'sitemap', 'home', 'section']",
    'layouts/shortcodes/note.html': '{{ .Get "title" }}{{ .Inner }}',
    'themes/plain/layouts/shortcodes/note.html': '{{ .Get 0 }}',
    'themes/plain/layouts/shortcodes/docs/tip.html': '{{ .Get 0 }}',
    'themes/plain/layouts/_default/single.html': '{{ .Content }}',
  }
  for (const [path, text] of Object.entries(files)) await write(join(root, path), text)
  const cli = new HugoCli((await findHugo(''))!, root)
  const found = await findShortcodes(diskFiles, parseMounts(await cli.mounts()))
  expect(found.map(({ name, from, module, params, positional, inner }) => [name, from, module, params, positional, inner])).toEqual([['note', 'site', undefined, ['title'], 0, true], ['docs/tip', 'theme', 'plain', [], 1, false]])
  // The others ask the internet or need a real page or file.
  const version = await cli.version()
  const local = HUGO_SHORTCODES.filter(({ name, since }) => ['details', 'figure', 'highlight', 'qr'].includes(name) && !(since && isOldHugo(version, since)))
  const body = [...found, ...local].map((s) => writeShortcode(s, { selection: 'text' }).text).join('\n\n')
  await write(join(root, 'content/a.md'), `---\ntitle: A\n---\n${body}\n`)
  await cli.check()
})
