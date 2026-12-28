import { expect, it } from 'vitest'
import { availablePath, checkInsertion, resourceAddress, resourceKind, resourceMarkdown } from '../../src/core/resources'
import { mentions } from '../../src/core/publish'

const site = { contentDir: 'content', defaultLanguage: 'en', languages: [], baseUrl: 'https://example.org/field notes/' }
const bundle = 'content/posts/trip'

it('keeps nested bundle assets local and distinguishes other posts and hidden files', () => {
  expect(resourceKind(bundle + '/map.PDF', bundle, 'static')).toBe('page')
  expect(resourceKind(bundle + 's/map.pdf', bundle, 'static')).toBe('vault')
  expect(resourceKind('static/photo.jpg', null, 'static')).toBe('static')
  expect(resourceKind('other/static/photo.jpg', null, 'static')).toBe('vault')
  for (const path of ['.obsidian/logo.png', 'content/.private/file.jpg', 'content/index.md', 'file.js']) {
    expect(resourceKind(path, bundle, 'static')).toBeNull()
  }
})

it('encodes resource paths once and makes the file discoverable by publish', () => {
  const path = bundle + '/images/夜 (1)#?.png'
  const address = resourceAddress(path, bundle, 'static', site)
  expect(address).toBe('images/%E5%A4%9C%20%281%29%23%3F.png')
  const image = resourceMarkdown(address, 'A [walk]\nby *night*', true)
  expect(image).toBe('![A \\[walk\\] by \\*night\\*](' + address + ')')
  expect(mentions(image, path)).toBe(true)
  expect(resourceMarkdown('book.pdf', 'Guide', false)).toBe('[Guide](book.pdf)')
  expect(resourceAddress('site/static/a b.png', null, 'site/static', site)).toBe('/field%20notes/a%20b.png')
  expect(() => resourceAddress('incoming/file.jpg', bundle, null, site)).toThrow()
})

it('numbers copies without overwriting and rejects unsafe filenames', async () => {
  const exists = async (p: string) => ['post/a.b.jpg', 'post/a.b-2.jpg'].includes(p)
  expect(await availablePath('post', 'a.b.jpg', exists)).toBe('post/a.b-3.jpg')
  for (const name of ['../image.jpg', 'a\\b.jpg', '.hidden.png', 'file.md', 'a:photo.png']) {
    await expect(availablePath('post', name, exists)).rejects.toThrow()
  }
})

it('keeps resource insertions out of front matter', () => {
  const text = '---\ndraft: true\n---\nBody'
  expect(() => checkInsertion(text, 5)).toThrow()
  expect(() => checkInsertion(text, text.indexOf('Body'))).not.toThrow()
  expect(() => checkInsertion('+++\nbad', 6)).toThrow()
  expect(() => checkInsertion('', 0)).not.toThrow()
})
