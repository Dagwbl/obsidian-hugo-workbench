import { describe, expect, it } from 'vitest'
import { hiddenBy, hugoFiles, withHidden, withRenamed } from '../../src/core/hidden-files'
import type { HugoSite } from '../../src/types'

const siteAt = (...dirs: string[]): HugoSite => ({
  baseUrl: '', contentDir: dirs[0]!, defaultLanguage: 'en',
  languages: dirs.map((contentDir, i) => ({ key: `l${i}`, label: '', weight: i, contentDir })),
})
const same = (path: string) => path

describe('hugoFiles', () => {
  it('lists what Hugo keeps beside the content, but not content or static', () => {
    const files = hugoFiles(siteAt('content'), same)
    expect(files).toEqual(expect.arrayContaining(['themes', 'layouts', 'public', 'hugo.toml']))
    expect(files).not.toContain('content')
    expect(files).not.toContain('static')
  })

  it('follows the site folder and the folder it is built to', () => {
    const files = hugoFiles({ ...siteAt('blog/content'), publishDir: 'docs' }, (path) => `blog/${path}`)
    expect(files).toEqual(expect.arrayContaining(['blog/themes', 'blog/docs']))
    expect(files).not.toContain('themes')
  })

  it('leaves out folders that hold content, or are content', () => {
    expect(hugoFiles(siteAt('content', 'data/zh'), same)).not.toContain('data')
    expect(hugoFiles(siteAt(''), same)).toEqual([])
    expect(hugoFiles(siteAt('content'), () => null)).toEqual([])
  })
})

describe('hiddenBy', () => {
  it('matches whole paths, with * for any text', () => {
    const hidden = hiddenBy(['Notes/Old', '*.pdf', '*/attachments'])
    expect(['Notes/Old', 'a.pdf', 'x/y.pdf', 'a/b/attachments'].every(hidden)).toBe(true)
    expect(['Notes/Older', 'x/Notes/Old', 'apdf', 'attachments'].some(hidden)).toBe(false)
  })

  it('lets the last pattern that fits decide', () => {
    const hidden = hiddenBy(['*.pdf', '!keep*', 'keep-not.pdf'])
    expect(['a.pdf', 'keep.pdf', 'keep-not.pdf'].map(hidden)).toEqual([true, false, true])
  })
})

describe('withHidden', () => {
  it('adds and removes one path', () => {
    expect(withHidden('a', true, ['b'], [])).toEqual(['b', 'a'])
    expect(withHidden('a', false, ['b', 'a'], [])).toEqual(['b'])
  })

  it('makes an exception only when another pattern hides it, and takes it back', () => {
    expect(withHidden('layouts', false, [], ['layouts'])).toEqual(['!layouts'])
    expect(withHidden('layouts', true, ['!layouts'], ['layouts'])).toEqual([])
    expect(withHidden('a.pdf', true, ['*.pdf'], [])).toEqual(['*.pdf'])
  })

  it('copes with names that mean something in the list', () => {
    for (const path of ['a, b.md', '!important', 'x (1)/[y].md']) {
      const patterns = withHidden(path, true, [], [])
      expect(patterns.join()).not.toMatch(/^!|,/)
      expect(hiddenBy(patterns)(path)).toBe(true)
      expect(withHidden(path, false, patterns, [])).toEqual([])
    }
  })
})

describe('withRenamed', () => {
  it('follows a path and what is below it', () => {
    expect(withRenamed('N/Old', 'Archive', ['N/Old', '!N/Old/x.md', 'N/Older', '*.pdf'])).toEqual(['Archive', '!Archive/x.md', 'N/Older', '*.pdf'])
  })

  it('returns the same list when nothing changed', () => {
    const patterns = ['a']
    expect(withRenamed('b', 'c', patterns)).toBe(patterns)
  })
})
