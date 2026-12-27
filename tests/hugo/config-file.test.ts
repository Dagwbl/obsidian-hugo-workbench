import { describe, expect, it } from 'vitest'
import { readSite, siteFromConfig } from '../../src/hugo/config-file'

/** A vault from a list of files. Like Obsidian, it fails for a folder that is not there. */
function vault(files: Record<string, string>) {
  return {
    read: async (path: string) => files[path]!,
    list: async (folder: string) => {
      const inside = Object.keys(files).filter((path) => !folder || path.startsWith(`${folder}/`)).map((path) => path.slice(folder ? folder.length + 1 : 0))
      if (!inside.length) throw new Error('ENOENT')
      const full = (name: string) => (folder ? `${folder}/${name}` : name)
      return { files: inside.filter((p) => !p.includes('/')).map(full), folders: [...new Set(inside.filter((p) => p.includes('/')).map((p) => p.slice(0, p.indexOf('/'))))].map(full) }
    },
  }
}

const TOML = "baseURL = 'https://e.org/'\ndefaultContentLanguage = 'zh'\n[params]\nmainSections = ['posts']\n[languages.en]\nweight = 2\n[languages.zh]\nweight = 1\nlanguageName = '中文'\ncontentDir = 'content/zh'\n"

describe('siteFromConfig', () => {
  it('reads languages, folders and sections', () => {
    const site = { baseUrl: 'https://e.org/', contentDir: 'content/zh', defaultLanguage: 'zh', mainSections: ['posts'], languages: [{ key: 'zh', label: '中文', weight: 1, contentDir: 'content/zh' }, { key: 'en', label: 'en', weight: 2, contentDir: 'content' }] }
    expect(siteFromConfig({ 'hugo.toml': TOML })).toMatchObject(site)
  })

  it('reads split files, YAML and JSON', () => {
    expect(siteFromConfig({ 'hugo.yaml': 'contentDir: pages', 'languages.json': '{"en":{"weight":1},"fr":{"weight":2}}' }).languages.map((l) => [l.key, l.contentDir])).toEqual([['en', 'pages'], ['fr', 'pages']])
    expect(siteFromConfig({ 'hugo.yaml': '' })).toMatchObject({ contentDir: 'content', defaultLanguage: 'en' })
  })
})

describe('readSite', () => {
  it('finds the site at the top or in a folder, but not a theme example', async () => {
    expect(await readSite(vault({ 'hugo.toml': '', 'content/a.md': '' }))).toMatchObject({ contentDir: 'content' })
    expect(await readSite(vault({ 'my/blog/config.toml': TOML, 'my/blog/content/a.md': '', 'n.md': '' }))).toMatchObject({ contentDir: 'my/blog/content/zh' })
    expect(await readSite(vault({ 'config/_default/hugo.toml': '', 'config/_default/languages.toml': '[fr]', 'config/_default/taxonomies.toml': "series = 'series'", 'content/a.md': '' }))).toMatchObject({ languages: [{ key: 'fr' }], taxonomies: ['series'] })
    expect(await readSite(vault({ 'themes/x/hugo.toml': '', 'a/config.json': '{}', 'n.md': '' }))).toBeNull()
  })
})
