import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findSite, SitePaths } from '../../src/hugo/site-folder'
import type { HugoSite } from '../../src/types'
import { tempDir } from './helpers'

describe('findSite', () => {
  it('finds the vault itself, a site around it, and one inside it', async () => {
    const dir = await tempDir({ 'a/hugo.toml': '', 'a/content/posts/x.md': '', 'b/notes/x.md': '', 'b/web/blog/config/_default/hugo.yaml': '' })
    expect(await findSite(join(dir, 'a'), '')).toBe(join(dir, 'a'))
    expect(await findSite(join(dir, 'a/content'), '')).toBe(join(dir, 'a'))
    expect(await findSite(join(dir, 'b'), '')).toBe(join(dir, 'b/web/blog'))
  })
  it('does not take another tool\'s config file, or a theme\'s example, for a site', async () => {
    const dir = await tempDir({ 'config.json': '{}', 'stuff/themes/x/hugo.toml': '', 'old/config.toml': '', 'old/content/a.md': '' })
    expect(await findSite(dir, '')).toBe(join(dir, 'old'))
  })
  it('asks when there are several, none, or the setting is wrong', async () => {
    const dir = await tempDir({ 'a/hugo.toml': '', 'b/hugo.toml': '', 'c/x.md': '' })
    await expect(findSite(dir, '')).rejects.toThrow(/more than one Hugo site: a, b/)
    expect(await findSite(dir, 'b')).toBe(join(dir, 'b'))
    expect(await findSite(join(dir, 'c'), '../a')).toBe(join(dir, 'a'))
    await expect(findSite(dir, 'c')).rejects.toThrow(/no Hugo config file/)
    await expect(findSite(join(dir, 'c'), '')).rejects.toThrow(/No Hugo site/)
  })
})

describe('SitePaths', () => {
  const root = join('/', 'w')
  const at = (vault: string, site: string) => new SitePaths(join(root, vault), join(root, site))
  it.each([
    ['same', at('s', 's'), 'content/a.md'],
    ['site in vault', at('v', 'v/s'), 's/content/a.md'],
    ['vault is content', at('s/content', 's'), 'a.md'],
    ['vault around content', at('s/content/posts/..', 's'), 'a.md'],
  ])('round-trips when %s', (_name, paths, vaultPath) => {
    expect(paths.toVault('content/a.md')).toBe(vaultPath)
    expect(paths.toSite(vaultPath)).toBe('content/a.md')
  })
  it('knows what is outside, without being fooled by names that start with dots', () => {
    expect(at('s/content', 's').toVault('static/a.png')).toBeNull()
    expect(at('v', 'v/s').toSite('notes.md')).toBeNull()
    expect(at('s', 's').toVault('..a/b')).toBe('..a/b')
  })
  it('gives content folders as vault paths and drops languages outside', () => {
    const site: HugoSite = {
      baseUrl: '', contentDir: 'content', defaultLanguage: 'en',
      languages: ['en', 'zh'].map((key, weight) => ({ key, label: key, weight, contentDir: `content/${key}` })),
    }
    expect(at('s/content', 's').siteInVault(site)).toMatchObject({ contentDir: '', languages: [{ contentDir: 'en' }, { contentDir: 'zh' }] })
    expect(at('s/content/zh', 's').siteInVault(site)).toMatchObject({ contentDir: '', languages: [{ key: 'zh', contentDir: '' }] })
    expect(() => at('s/static', 's').siteInVault(site)).toThrow(/not in this vault/)
  })
})
