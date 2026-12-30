import { expect, it } from 'vitest'
import { findHugo, HugoCli } from '../../src/hugo/cli'
import { mountedArchetypes, mountedFile, parseMounts } from '../../src/hugo/mounts'
import { tempDir } from './helpers'

it('resolves theme resources and nested project mounts with real Hugo', async () => {
  const root = await tempDir({
    'hugo.toml': 'theme = "plain"\n[[module.mounts]]\nsource = "photos"\ntarget = "static/images"',
    'photos/photo.png': 'photo',
    'themes/plain/static/icons/star.svg': '<svg/>',
    'themes/plain/assets/images/test.png': 'asset',
    'content/posts/trip/photo.jpg': 'bundle',
    'archetypes/default.md': '',
    'archetypes/essay.md': '',
    'archetypes/gallery/index.md': '',
    'themes/plain/archetypes/essay.md': '',
    'themes/plain/archetypes/letter.md': '',
  })
  const cli = new HugoCli((await findHugo(''))!, root)
  const mounts = parseMounts(await cli.mounts())
  expect(await mountedArchetypes(mounts)).toEqual(['essay', 'letter'])
  expect(await mountedFile(mounts, 'icons/star.svg', 'static')).toBe(true)
  expect(await mountedFile(mounts, 'images/photo.png', 'static')).toBe(true)
  expect(await mountedFile(mounts, 'photo.png', 'static')).toBe(false)
  expect(await mountedFile(mounts, 'images/test.png', 'assets')).toBe(true)
  expect(await mountedFile(mounts, 'images/test.png', 'published')).toBe(false)
  expect(await mountedFile(mounts, 'posts/trip/photo.jpg', 'published')).toBe(true)
  for (const invalid of ['images', 'icons', 'images/../hugo.toml', '../hugo.toml', '..\\hugo.toml', '/icons/star.svg']) {
    expect(await mountedFile(mounts, invalid, 'published')).toBe(false)
  }
})
