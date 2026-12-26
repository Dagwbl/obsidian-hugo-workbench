import { describe, expect, it } from 'vitest'
import { fillTemplate, folderNote, isExcluded, noteNameProblem, notePath, renamedFolder, renamedNote } from '../../src/core/folder-notes'
import type { HugoSite } from '../../src/types'

const lang = (key: string, weight: number, contentDir = 'content') => ({ key, label: key, weight, contentDir })
const site: HugoSite = { baseUrl: '', contentDir: 'content', defaultLanguage: 'en', languages: [lang('zh', 1), lang('en', 2), lang('fr', 3)] }
const plain = { name: '{{folder_name}}', beside: false, excluded: [] as string[] }
const find = (folder: string, files: string[], s = site, rules = plain) => folderNote(folder, files.filter((f) => f.slice(0, f.lastIndexOf('/')) === folder), (p) => files.includes(p), s, rules)
const note = (folder: string, ...names: string[]) => find(folder, names.map((n) => `${folder}/${n}`))

describe('folderNote', () => {
  it('is the index file of a folder in the site', () => {
    expect(note('content/posts', 'a.md', '_index.md')).toBe('content/posts/_index.md')
    expect(note('content/posts/trip', 'photo.jpg', 'index.md')).toBe('content/posts/trip/index.md')
    expect(note('content', '_index.md')).toBe('content/_index.md')
    expect(note('content/posts', 'a.md')).toBeNull()
  })

  it('is the named note in the site when there is no index file', () => {
    expect(note('content/posts', 'posts.md')).toBe('content/posts/posts.md')
    expect(note('content/posts', 'posts.md', '_index.md')).toBe('content/posts/_index.md')
  })

  it('can have another name, place or type', () => {
    const files = ['N/Ideas/README.md', 'N/Ideas/+Ideas.md', 'N/Ideas.md', 'N/Plans/Plans.canvas', 'N/Plans/Plans.base']
    expect(find('N/Ideas', files, site, { ...plain, name: 'README' })).toBe('N/Ideas/README.md')
    expect(find('N/Ideas', files, site, { ...plain, name: '+{{folder_name}}' })).toBe('N/Ideas/+Ideas.md')
    expect(find('N/Ideas', files, site, { ...plain, beside: true })).toBe('N/Ideas.md')
    expect(find('N/Ideas', files, site, { ...plain, name: 'README', beside: true })).toBe('N/Ideas/README.md')
    expect(find('N/Plans', files)).toBe('N/Plans/Plans.canvas')
    expect(notePath('Ideas', { ...plain, beside: true })).toBe('Ideas')
    expect(notePath('A$&', { ...plain, name: '' })).toBe('A$&/A$&')
  })

  it('skips excluded folders', () => {
    expect(find('N/Ideas', ['N/Ideas/Ideas.md'], site, { ...plain, excluded: ['N'] })).toBeNull()
  })

  it('takes the default language, else the first language there is', () => {
    expect(note('content/p', '_index.fr.md', '_index.zh.md', '_index.md')).toBe('content/p/_index.md')
    expect(note('content/p', '_index.fr.md', '_index.zh.md', '_index.en.md')).toBe('content/p/_index.en.md')
    expect(note('content/p', '_index.fr.md', '_index.zh.md')).toBe('content/p/_index.zh.md')
  })

  it('follows a content folder per language', () => {
    const split = { ...site, contentDir: 'content/en', languages: [lang('en', 1, 'content/en'), lang('zh', 2, 'content/zh')] }
    expect(find('content/zh/p', ['content/zh/p/_index.md'], split)).toBe('content/zh/p/_index.md')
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
    expect(find('posts', ['posts/posts.md', 'posts/_index.md'], bare)).toBe('posts/_index.md')
  })
})

describe('renamedNote', () => {
  it('keeps a note in step with its folder', () => {
    expect(renamedNote('N/Ideas', 'N/Plans', plain)).toEqual({ from: 'N/Plans/Ideas', to: 'N/Plans/Plans' })
    expect(renamedNote('N/Ideas', 'N/Plans', { ...plain, beside: true })).toEqual({ from: 'N/Ideas', to: 'N/Plans' })
    expect(renamedNote('N/Ideas', 'Old/Ideas', { ...plain, beside: true })).toEqual({ from: 'N/Ideas', to: 'Old/Ideas' })
  })

  it('has nothing to do for a moved folder, a fixed name or an excluded folder', () => {
    expect(renamedNote('N/Ideas', 'Old/Ideas', plain)).toBeNull()
    expect(renamedNote('N/Ideas', 'N/Plans', { ...plain, name: 'README' })).toBeNull()
    expect(renamedNote('N/Ideas', 'N/Plans', { ...plain, excluded: ['N'] })).toBeNull()
  })
})

describe('renamedFolder', () => {
  const at = (from: string, to: string, rules = plain) => renamedFolder(from, to, site, rules)

  it('follows its note', () => {
    expect(at('N/Ideas/Ideas.md', 'N/Ideas/Plans.md')).toEqual({ from: 'N/Ideas', to: 'N/Plans' })
    expect(at('Ideas/Ideas.canvas', 'Ideas/Plans.canvas')).toEqual({ from: 'Ideas', to: 'Plans' })
    expect(at('N/Ideas/+Ideas.md', 'N/Ideas/+Plans.md', { ...plain, name: '+{{folder_name}}' })).toEqual({ from: 'N/Ideas', to: 'N/Plans' })
    expect(at('N/Ideas.md', 'N/Plans.md', { ...plain, beside: true })).toEqual({ from: 'N/Ideas', to: 'N/Plans' })
    expect(at('Ideas.md', 'Plans.md', { ...plain, beside: true })).toEqual({ from: 'Ideas', to: 'Plans' })
  })

  it('leaves other notes, moved notes and the site alone', () => {
    expect(at('N/Ideas/a.md', 'N/Ideas/b.md')).toBeNull()
    expect(at('N/Ideas/Ideas.md', 'N/Plans.md')).toBeNull()
    expect(at('N/Plans/Ideas.md', 'N/Plans/Plans.md')).toBeNull()
    expect(at('N/Ideas/Ideas.md', 'N/Ideas/Plans.txt')).toBeNull()
    expect(at('N/Ideas/README.md', 'N/Ideas/b.md', { ...plain, name: 'README' })).toBeNull()
    expect(at('N/Ideas/+Ideas.md', 'N/Ideas/Plans.md', { ...plain, name: '+{{folder_name}}' })).toBeNull()
    expect(at('content/a/a.md', 'content/a/b.md')).toBeNull()
    expect(at('a.md', 'b.md')).toBeNull()
  })
})

describe('isExcluded', () => {
  it('covers what is below a folder, and wildcards', () => {
    const is = (folder: string, ...excluded: string[]) => isExcluded(folder, { ...plain, excluded })
    expect([is('A', 'A'), is('A/b', 'A'), is('Ab', 'A'), is('x/A', 'A')]).toEqual([true, true, false, false])
    expect([is('x/y/files', '*/files'), is('files', '*/files'), is('a.b', 'a?b'), is('A', )]).toEqual([true, false, false, false])
  })
})

describe('names and templates', () => {
  it('refuses names that are not filenames', () => {
    expect(noteNameProblem('a/b')).toMatch('filename')
    expect(noteNameProblem('{{folder_name}} note')).toBeNull()
  })

  it('fills in a template as Obsidian does', () => {
    expect(fillTemplate('# {{title}} {{date}} {{ time }} {{date:YYYY}} {{other}}', 'A$&', (p) => `<${p}>`)).toBe('# A$& <YYYY-MM-DD> <HH:mm> <YYYY> {{other}}')
  })
})
