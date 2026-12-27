import { mkdir } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalError, findHugo, toolEnv, hugoErrors, isOldHugo, parseHugoConfig, parseHugoList, previewUrl, shortVersion } from '../../src/hugo/cli'
import { tempDir, write } from './helpers'

const HEADER = 'path,slug,title,date,expiryDate,publishDate,draft,permalink,kind,section'

describe('parseHugoList', () => {
  it('reads quoted commas, doubled quotes and newlines', () => {
    const csv = `${HEADER}\n` +
      'content/a.md,,"A, ""q""\nsecond line",2025-01-01T00:00:00Z,2027-01-01T00:00:00Z,2026-01-01T00:00:00Z,false,https://h.io/a/,page,posts\n' +
      'content/_index.md,,,,,,true,https://h.io/,home,\n'
    expect(parseHugoList(csv)).toEqual([
      { path: 'content/a.md', permalink: 'https://h.io/a/', kind: 'page', section: 'posts', publishDate: '2026-01-01T00:00:00Z', expiryDate: '2027-01-01T00:00:00Z' },
      { path: 'content/_index.md', permalink: 'https://h.io/', kind: 'home', section: '', publishDate: '', expiryDate: '' },
    ])
  })

  it('finds columns by name, whatever their order', () => {
    expect(parseHugoList('kind,permalink,extra,path,section\r\npage,/a/,x,content/a.md,s\r\n'))
      .toEqual([{ path: 'content/a.md', permalink: '/a/', kind: 'page', section: 's', publishDate: '', expiryDate: '' }])
  })

  it('uses forward slashes', () => {
    expect(parseHugoList('path,permalink,kind,section\ncontent\\posts\\a.md,/a/,page,posts')[0]?.path)
      .toBe('content/posts/a.md')
  })

  it('skips log lines before the header and accepts an empty site', () => {
    expect(parseHugoList(`WARN  something, odd\n${HEADER}\n`)).toEqual([])
  })

  it('throws when there is no list', () => {
    expect(() => parseHugoList('nonsense')).toThrow(/list/)
  })
})

describe('parseHugoConfig', () => {
  it('knows what the site renders, however this version says it', () => {
    const read = (link: object, extras: unknown = null) => parseHugoConfig(JSON.stringify({ markup: { goldmark: { renderhooks: { link }, extensions: { extras } } } })).renders
    expect([{ useembedded: 'fallback' }, { useembedded: 'always' }, { enabledefault: true }].map((l) => read(l)?.links)).toEqual([true, true, true])
    expect([{ useembedded: 'auto' }, { useembedded: 'never' }, {}].map((l) => read(l)?.links)).toEqual([false, false, false])
    expect(read({}, { mark: { enable: true } })?.highlights).toBe(true)
    expect(parseHugoConfig('{"publishdir":"./docs/"}').publishDir).toBe('docs')
    expect(parseHugoConfig('{"publishdir":"public"}').publishDir).toBeUndefined()
    expect(parseHugoConfig('{"buildfuture":true,"buildexpired":true}')).toMatchObject({ buildFuture: true, buildExpired: true })
  })

  it('names the taxonomies only when they are not the usual ones', () => {
    const read = (config: object) => parseHugoConfig(JSON.stringify(config)).taxonomies
    expect([{}, { taxonomies: { tag: 'tags', category: 'categories' } }].map(read)).toEqual([undefined, undefined])
    expect(read({ taxonomies: { series: 'series', tag: 'tags' } })).toEqual(['series', 'tags'])
    expect(read({ taxonomies: {} })).toEqual([])
    expect(read({ taxonomies: { tag: 'tags', category: 'categories' }, languages: { en: { taxonomies: { tag: 'tags', series: 'series' } } } })).toEqual(['tags', 'categories', 'series'])
  })

  it('sorts languages as Hugo does and gives each its content folder', () => {
    // Shape printed by Hugo 0.173: per-language contentDir only shows up as a mount.
    const site = parseHugoConfig(JSON.stringify({
      baseurl: 'https://h.io/',
      contentdir: 'c_zh',
      defaultcontentlanguage: 'zh',
      languages: {
        aa: {}, en: { label: 'English' }, de: { weight: 1, disabled: true }, fr: { weight: 1 },
        zh: { label: 'Chinese', weight: 2 },
      },
      module: {
        mounts: [
          { source: 'content', target: 'content' },
          { source: 'c_zh', target: 'content', sites: { matrix: { languages: ['zh'] } } },
          { source: './c_en/', target: 'content', sites: { matrix: { languages: ['en'] } } },
          { source: 'data', target: 'data' },
        ],
      },
    }))
    expect(site).toEqual({
      renders: { links: false, highlights: false },
      baseUrl: 'https://h.io/',
      contentDir: 'c_zh',
      defaultLanguage: 'zh',
      languages: [
        { key: 'fr', label: 'fr', weight: 1, contentDir: 'content' },
        { key: 'zh', label: 'Chinese', weight: 2, contentDir: 'c_zh' },
        { key: 'aa', label: 'aa', weight: 0, contentDir: 'content' },
        { key: 'en', label: 'English', weight: 0, contentDir: 'c_en' },
      ],
    })
  })

  it('reads the older languagename, contentdir and mount lang keys', () => {
    const { languages } = parseHugoConfig(JSON.stringify({
      baseurl: '', contentdir: 'content', defaultcontentlanguage: 'en',
      languages: {
        en: { languagename: 'English', weight: 1, contentdir: 'content/en' },
        zh: { languagename: 'Chinese', weight: 2 },
      },
      module: { mounts: [{ source: 'content/zh', target: 'content', lang: 'zh' }] },
    }))
    expect(languages.map((l) => [l.label, l.contentDir])).toEqual([['English', 'content/en'], ['Chinese', 'content/zh']])
  })

  it('gives one entry for the default language when none are configured', () => {
    expect(parseHugoConfig('{"baseurl":"/","contentdir":"content","defaultcontentlanguage":"en"}').languages)
      .toEqual([{ key: 'en', label: 'en', weight: 0, contentDir: 'content' }])
  })

  it('throws on output that is not a config', () => {
    expect(() => parseHugoConfig('ERROR nope')).toThrow(/config/)
  })
})

describe('previewUrl', () => {
  it.each([
    ['https://h.io/sub/en/a/', 'https://h.io/sub/', 'http://localhost:1313/sub/', 'http://localhost:1313/sub/en/a/'],
    ['https://h.io/sub/en/a/', 'https://h.io/sub', 'http://localhost:1313/sub', 'http://localhost:1313/sub/en/a/'],
    ['https://h.io/sub', 'https://h.io/sub/', 'http://localhost:1313/sub/', 'http://localhost:1313/sub/'],
    ['https://h.io/%E4%BD%A0/', 'https://h.io', 'http://localhost:1/', 'http://localhost:1/%E4%BD%A0/'],
    ['/posts/a/', '/', 'http://localhost:1313/', 'http://localhost:1313/posts/a/'],
    ['/posts/a/', '', 'http://localhost:1313/', 'http://localhost:1313/posts/a/'],
    // Not below the base URL, e.g. a site with one domain per language.
    ['https://zh.h.io/a/?x=1', 'https://h.io/', 'http://localhost:1313/', 'http://localhost:1313/a/?x=1'],
    ['https://h.io/subway/', 'https://h.io/sub/', 'http://localhost:1313/sub/', 'http://localhost:1313/subway/'],
  ])('%s with base %s', (permalink, base, server, expected) => {
    expect(previewUrl(permalink, base, server)).toBe(expected)
  })
})

describe('hugoErrors', () => {
  it('keeps continuation lines, drops warnings and the closing count', () => {
    expect(hugoErrors('WARN  careful\n  more\nERROR bad config\n>  1 | a: [\n          ^\nERROR logged 1 error(s)\n'))
      .toBe('bad config\n>  1 | a: [\n          ^')
  })
  it('is empty without errors', () => expect(hugoErrors('WARN  careful\n')).toBe(''))
})

describe.skipIf(process.platform === 'win32')('findHugo', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('uses a configured path only when it is an executable file', async () => {
    const dir = await tempDir({ 'plain': '' })
    await write(join(dir, 'hugo'), '', 0o755)
    expect(await findHugo(` ${join(dir, 'hugo')} `)).toBe(join(dir, 'hugo'))
    expect(await findHugo(join(dir, 'plain'))).toBeNull()
    expect(await findHugo(join(dir, 'missing'))).toBeNull()
    expect(await findHugo(dir)).toBeNull()
  })

  it('expands ~ in a configured path', async () => {
    const home = await tempDir()
    await write(join(home, 'tools/hugo'), '', 0o755)
    vi.stubEnv('HOME', home)
    expect(await findHugo('~/tools/hugo')).toBe(join(home, 'tools/hugo'))
  })

  it('takes the first match on PATH, skipping folders named hugo', async () => {
    const dir = await tempDir()
    await mkdir(join(dir, 'a/hugo'), { recursive: true })
    await write(join(dir, 'b/hugo'), '', 0o755)
    vi.stubEnv('PATH', [join(dir, 'a'), '', join(dir, 'b')].join(delimiter))
    expect(await findHugo('')).toBe(join(dir, 'b/hugo'))
  })

  // Build machines keep Hugo in a folder of their own.
  it.skipIf(process.env.CI)('finds an installed Hugo with the PATH of an app launched from the Dock', async () => {
    vi.stubEnv('PATH', '/usr/bin:/bin:/usr/sbin:/sbin')
    expect(await findHugo('')).toMatch(/hugo$/)
  })
})

it.skipIf(process.platform === 'win32')('toolEnv lets Hugo find sass, git and go when PATH is bare', () => {
  vi.stubEnv('PATH', '/usr/bin')
  const path = toolEnv('/custom/hugo').PATH?.split(delimiter)
  vi.unstubAllEnvs()
  expect(path?.[0]).toBe('/usr/bin')
  expect(path).toContain('/custom')
  expect(path).toContain('/opt/homebrew/bin')
})

it('reads the main sections, when the site has any', () => {
  const base = { baseurl: '/', contentdir: 'content', defaultcontentlanguage: 'en' }
  expect(parseHugoConfig(JSON.stringify({ ...base, mainsections: ['posts', 'letter'] })).mainSections).toEqual(['posts', 'letter'])
  expect(parseHugoConfig(JSON.stringify({ ...base, mainsections: null })).mainSections).toBeUndefined()
})

it.each([['hugo v0.139.4-abc+extended darwin/arm64', true], ['hugo v0.140.0', false], ['hugo v1.2.0', false], ['hugo dev', false]])('judges the age of %s', (version, old) => {
  expect(isOldHugo(version)).toBe(old)
})

it('finds the reason older versions print on standard output', () => {
  expect(finalError('Start building\n\nTotal in 5 ms\nError: error building site: x\n  more\n')).toBe('error building site: x\n  more')
  expect(finalError('fine')).toBe('')
})

it('shortens a Hugo version for display', () => {
  expect(shortVersion('hugo v0.172.1-77f0acdc+withdeploy linux/amd64 BuildDate=2026-12-11T15:33:54Z')).toBe('0.172.1')
  expect(shortVersion('my own build')).toBe('my own build')
})
