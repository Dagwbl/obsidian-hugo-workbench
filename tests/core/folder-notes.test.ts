import { describe, expect, it } from 'vitest'
import { folderNote, renamedFolder, renamedNote } from '../../src/core/folder-notes'
import type { HugoSite } from '../../src/types'

const lang = (key: string, weight: number, contentDir = 'content') => ({ key, label: key, weight, contentDir })
const site: HugoSite = { baseUrl: '', contentDir: 'content', defaultLanguage: 'en', languages: [lang('zh', 1), lang('en', 2), lang('fr', 3)] }
const note = (folder: string, ...names: string[]) => folderNote(folder, names.map((n) => `${folder}/${n}`), site)

describe('folderNote', () => {
  it('is the index file of a folder in the site', () => {
    expect(note('content/posts', 'a.md', '_index.md')).toBe('content/posts/_index.md')
    expect(note('content/posts/trip', 'photo.jpg', 'index.md')).toBe('content/posts/trip/index.md')
    expect(note('content', '_index.md')).toBe('content/_index.md')
    expect(note('content/posts', 'a.md')).toBeNull()
  })

  it('does not take a page named like its folder for the page of that folder', () => {
    expect(note('content/posts', 'posts.md')).toBeNull()
  })

  it('takes the default language, else the first language there is', () => {
    expect(note('content/p', '_index.fr.md', '_index.zh.md', '_index.md')).toBe('content/p/_index.md')
    expect(note('content/p', '_index.fr.md', '_index.zh.md', '_index.en.md')).toBe('content/p/_index.en.md')
    expect(note('content/p', '_index.fr.md', '_index.zh.md')).toBe('content/p/_index.zh.md')
  })

  it('follows a content folder per language', () => {
    const split = { ...site, contentDir: 'content/en', languages: [lang('en', 1, 'content/en'), lang('zh', 2, 'content/zh')] }
    expect(folderNote('content/zh/p', ['content/zh/p/_index.md'], split)).toBe('content/zh/p/_index.md')
  })

  it('prefers index over _index, as Hugo does', () => {
    expect(note('content/p', '_index.md', 'index.md')).toBe('content/p/index.md')
  })

  it('is the note named like the folder everywhere else', () => {
    expect(note('Notes/Ideas', 'Ideas.md', 'index.md')).toBe('Notes/Ideas/Ideas.md')
    expect(note('Notes/Ideas', 'index.md')).toBeNull()
    expect(note('contents', 'contents.md')).toBe('contents/contents.md')
  })

  it('covers a vault that is the content folder itself', () => {
    const bare = { ...site, contentDir: '', languages: [lang('en', 1, '')] }
    expect(folderNote('posts', ['posts/posts.md', 'posts/_index.md'], bare)).toBe('posts/_index.md')
  })
})

describe('renamedNote', () => {
  it('keeps a note named like its folder in step with it', () => {
    expect(renamedNote('Notes/Ideas', 'Notes/Plans', site)).toEqual({ from: 'Notes/Plans/Ideas.md', to: 'Notes/Plans/Plans.md' })
  })

  it('leaves moved folders and the site alone', () => {
    expect(renamedNote('Notes/Ideas', 'Old/Ideas', site)).toBeNull()
    expect(renamedNote('content/a', 'content/b', site)).toBeNull()
  })
})

describe('renamedFolder', () => {
  it('follows a note that was named like its folder', () => {
    expect(renamedFolder('Notes/Ideas/Ideas.md', 'Notes/Ideas/Plans.md', site)).toEqual({ from: 'Notes/Ideas', to: 'Notes/Plans' })
    expect(renamedFolder('Ideas/Ideas.md', 'Ideas/Plans.md', site)).toEqual({ from: 'Ideas', to: 'Plans' })
  })

  it('leaves other notes, moved notes and the site alone', () => {
    expect(renamedFolder('Notes/Ideas/a.md', 'Notes/Ideas/b.md', site)).toBeNull()
    expect(renamedFolder('Notes/Ideas/Ideas.md', 'Notes/Plans.md', site)).toBeNull()
    expect(renamedFolder('Notes/Plans/Ideas.md', 'Notes/Plans/Plans.md', site)).toBeNull()
    expect(renamedFolder('Notes/Ideas/Ideas.md', 'Notes/Ideas/Plans.canvas', site)).toBeNull()
    expect(renamedFolder('content/a/a.md', 'content/a/b.md', site)).toBeNull()
    expect(renamedFolder('a.md', 'b.md', site)).toBeNull()
  })
})
