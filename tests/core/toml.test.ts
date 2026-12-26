import { parse } from 'smol-toml'
import { describe, expect, it } from 'vitest'
import { parseFrontMatter, setFrontMatterValue, translationSkeleton } from '../../src/core/frontmatter'

const doc = (toml: string, body = 'body\n') => `+++\n${toml}+++\n${body}`
const edit = (toml: string, key: string, value: string | boolean) => setFrontMatterValue(doc(toml), key, value)

describe('TOML edits', () => {
  it.each([
    ['keeps comments and spacing', 'title  =  "A" # t\ndraft = true   # wip\n', 'draft', false, 'title  =  "A" # t\ndraft = false   # wip\n'],
    ['keeps the quote style', "slug = 'a'\n", 'slug', 'b', "slug = 'b'\n"],
    ['escapes when the old style cannot hold it', "title = 'a'\n", 'title', 'it\'s "x"', 'title = "it\'s \\"x\\""\n'],
    ['matches keys as Hugo does', 'Draft = true\n', 'draft', false, 'Draft = false\n'],
    ['handles quoted keys', '"draft" = true\n', 'draft', false, '"draft" = false\n'],
    ['adds above the first table', 'title = "A"\n\n[params]\ndraft = true\n', 'draft', false, 'title = "A"\ndraft = false\n\n[params]\ndraft = true\n'],
    ['adds before a lone table', '[params]\nx = 1\n', 'draft', true, 'draft = true\n[params]\nx = 1\n'],
    ['is not fooled by strings and lists', 'a = """\ndraft = true\n"""\nb = [\n  "]", # draft = true\n  "x",\n]\ndraft = true\n', 'draft', false,
      'a = """\ndraft = true\n"""\nb = [\n  "]", # draft = true\n  "x",\n]\ndraft = false\n'],
    ['replaces a multi-line string', 'title = """\nA\nB"""\nx = 1\n', 'title', 'C', 'title = "C"\nx = 1\n'],
    ['skips dotted keys', 'a.draft = true\ndraft = true\n', 'draft', false, 'a.draft = true\ndraft = false\n'],
  ] as const)('%s', (_name, before, key, value, after) => {
    expect(edit(before, key, value)).toBe(doc(after))
  })
  it('keeps CRLF', () => {
    expect(setFrontMatterValue('+++\r\ntitle = "A"\r\n+++\r\nx', 'draft', true)).toBe('+++\r\ntitle = "A"\r\ndraft = true\r\n+++\r\nx')
  })
  it('refuses lists, tables and broken TOML', () => {
    expect(() => edit('slug = ["a"]\n', 'slug', 'b')).toThrow(/list/)
    expect(() => edit('[slug]\na = 1\n', 'slug', 'b')).toThrow(/group/)
    expect(() => edit('title = \n', 'draft', true)).toThrow()
  })
  it('makes a translation', () => {
    expect(translationSkeleton(doc('title = "A"\ndraft = false\n'))).toBe('+++\ntitle = "A"\ndraft = true\n+++\n\n')
  })
  it('only ever changes the one value, over many combinations', () => {
    const parts = ['title = "A # not a comment"', "slug = 'x'", 'date = 2024-05-01T10:00:00+08:00', 'tags = ["a", "b]"]', 'cover = { image = "x}", alt = \'#\' }', '# draft = true', '', 'weight = 3', 'draft = true # c', '"odd key" = 1']
    const tables = ['', '[params]\ndraft = "no"\n', '[[menu]]\nname = "x"\n\n[params]\n']
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 2000; i++) {
      const toml = `${parts.filter(() => random(2)).sort(() => random(3) - 1).join('\n')}\n${tables[random(3)]}`
      const [key, value] = ([['draft', true], ['draft', false], ['slug', 'é "q" \\ \'s\''], ['title', '新']] as const)[random(4)]!
      const text = edit(toml, key, value)
      const { [key]: now, ...rest } = parseFrontMatter(text).data
      const { [key]: _old, ...before } = parse(toml)
      expect(now).toBe(value)
      expect(JSON.stringify(rest)).toBe(JSON.stringify(before))
      const kept = text.split('\n').filter((line) => !new RegExp(`^${key} = `).test(line))
      expect(kept).toEqual(doc(toml).split('\n').filter((line) => !new RegExp(`^${key} = `).test(line)))
    }
  })
})
