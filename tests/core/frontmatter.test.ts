import { describe, expect, it } from 'vitest'
import { getField, parseFrontMatter, setFrontMatterValue, translationSkeleton, setFrontMatterList } from '../../src/core/frontmatter'

const BOM = '\uFEFF'
const block = (inner: string, body = 'body\n') => `---\n${inner}\n---\n${body}`

describe('parseFrontMatter', () => {
  it('reads YAML and finds the body', () => {
    const text = block('title: "A"\ndraft: true # wip\ntags: [a, b]', 'x\n---\ny: 1\n---\n')
    const fm = parseFrontMatter(text)
    expect(fm).toMatchObject({ format: 'yaml', data: { title: 'A', draft: true, tags: ['a', 'b'] } })
    expect(fm.error).toBeUndefined()
    expect(text.slice(fm.bodyStart)).toBe('x\n---\ny: 1\n---\n')
  })

  it('handles BOM, CRLF, leading blank lines and a fence at the end of the file', () => {
    const crlf = `${BOM}---\r\ntitle: A\r\n---\r\nbody`
    expect(parseFrontMatter(crlf).data).toEqual({ title: 'A' })
    expect(crlf.slice(parseFrontMatter(crlf).bodyStart)).toBe('body')
    expect(parseFrontMatter('\n\n---\ntitle: A\n---').data).toEqual({ title: 'A' })
    expect(parseFrontMatter('---\n---\nb')).toEqual({ format: 'yaml', data: {}, bodyStart: 8 })
  })

  it('reads TOML', () => {
    const text = '+++\ntitle = "A"\ndate = 2025-01-02T23:30:00-08:00\n+++\nbody'
    const fm = parseFrontMatter(text)
    expect(fm.format).toBe('toml')
    expect(fm.data.title).toBe('A')
    expect(fm.data.date).toBeInstanceOf(Date)
    expect(text.slice(fm.bodyStart)).toBe('body')
  })

  it('reads JSON with braces inside strings', () => {
    const text = '{\n "title": "a } \\" {", "p": {"x": 1}\n}\nbody {}'
    const fm = parseFrontMatter(text)
    expect(fm).toMatchObject({ format: 'json', data: { title: 'a } " {', p: { x: 1 } } })
    expect(text.slice(fm.bodyStart)).toBe('body {}')
  })

  it.each(['', 'hello', '--- a\nb: 1\n---\n', '- item', '{{< audio >}}\ntext', '----\nx'])('sees no front matter in %j', (text) => {
    expect(parseFrontMatter(text)).toEqual({ format: 'none', data: {}, bodyStart: 0 })
  })

  it.each([
    ['yaml', '---\na: [1\n---\n'], ['yaml', '---\ntitle: x\n'], ['yaml', '---\n- a\n---\n'],
    ['yaml', '---\na: *nope\n---\n'], ['yaml', '---\na: 1\na: 2\n---\n'],
    ['toml', '+++\na = \n+++\n'], ['toml', '+++\na = 1\n'], ['json', '{"a": }\n'], ['json', '{"a": 1'],
  ])('reports broken %s without throwing: %j', (format, text) => {
    const fm = parseFrontMatter(text)
    expect(fm.format).toBe(format)
    expect(fm.error).toBeTruthy()
    expect(fm.data).toEqual({})
  })

  it('looks fields up the way Hugo does, ignoring case', () => {
    expect(getField({ Title: 'A' }, 'title')).toBe('A')
    expect(getField({ Title: 'A', title: 'B' }, 'title')).toBe('B')
    expect(getField({}, 'constructor')).toBeUndefined()
  })
})

describe('setFrontMatterValue', () => {
  const set = (inner: string, key: string, value: string | boolean) => {
    const out = setFrontMatterValue(block(inner), key, value)
    expect(out.startsWith('---\n') && out.endsWith('\n---\nbody\n')).toBe(true)
    return out.slice(4, -10)
  }

  it.each<[string, string, string | boolean, string]>([
    ['draft: true # wip', 'draft', false, 'draft: false # wip'],
    ['params:\n  draft: true\ndraft: true', 'draft', false, 'params:\n  draft: true\ndraft: false'],
    ['params:\n  draft: true', 'draft', false, 'params:\n  draft: true\ndraft: false'],
    ['title: a\n# end', 'draft', true, 'title: a\n# end\ndraft: true'],
    ['  title: a', 'draft', true, '  title: a\n  draft: true'],
    ['Draft: true', 'draft', false, 'Draft: false'],
    ['slug:', 'slug', 'a', 'slug: a'],
    ['slug:   # todo\nx: 1', 'slug', 'a', 'slug: a   # todo\nx: 1'],
    ['slug: ""', 'slug', 'a', 'slug: "a"'],
    ['slug: ~', 'slug', 'a', 'slug: a'],
    ["title: 'a'", 'title', "it's", "title: 'it''s'"],
    ['title: "a"', 'title', 'say "x"', 'title: "say \\"x\\""'],
    ['title: |\n  a\n  b\n\nx: 1', 'title', 'c', 'title: c\n\nx: 1'],
    ['title: > # note\n  a\nx: 1', 'title', 'c', 'title: c # note\nx: 1'],
    ['title: a\n  b\nx: 1', 'title', 'c', 'title: c\nx: 1'],
    ['title:\n  a\nx: 1', 'title', 'c', 'title:\n  c\nx: 1'],
    ['title : a', 'title', 'c', 'title : c'],
    ['"title": a', 'title', 'c', '"title": c'],
    ['{title: a, x: 1}', 'title', 'b, c', '{title: "b, c", x: 1}'],
    ['title: a', 'title', 'b, c', 'title: b, c'],
    ['date: 2025-01-01', 'date', '2025-02-03', 'date: 2025-02-03'],
    ['draft: "true"', 'draft', false, 'draft: false'],
    ['# only a comment', 'draft', true, '# only a comment\ndraft: true'],
    ['title: "\\u0061"', 'title', 'a', 'title: "\\u0061"'],
  ])('%j set %s to %j', (inner, key, value, expected) => {
    expect(set(inner, key, value)).toBe(expected)
  })

  it.each(['yes', 'No', 'on', 'y', 'null', '~', 'true', '2025', '1e3', '0x1f', '2025-01-01', '12:30', 'a: b', 'a #b', 'a:', '', ' a', 'a ',
    '- a', '# a', '&a', '*a', '!a', '%a', '@a', '`a', '[a]', '{a}', '"a"', "'a'", '|', '>', '?', 'a\nb', 'a\tb', '\u2028', '\\'])('keeps %j a string by quoting it', (value) => {
    for (const inner of ['title: x', 'other: 1']) {
      const out = set(inner, 'title', value)
      expect(out).toMatch(/title: "/)
      expect(parseFrontMatter(block(out)).data.title).toBe(value)
    }
  })

  it('keeps CRLF, BOM and quoted neighbours byte-identical', () => {
    const make = (draft: string) => `${BOM}---\r\ntitle: 'A'\r\ndate: "2025-01-01T12:00:00+08:00"\r\ndraft: ${draft}\r\ntags: [ a,b ]\r\n---\r\nx\n---\r\ndraft: true\r\n`
    expect(setFrontMatterValue(make('true'), 'draft', false)).toBe(make('false'))
    expect(setFrontMatterValue(`${BOM}---\r\na: 1\r\n---\r\n`, 'draft', true)).toBe(`${BOM}---\r\na: 1\r\ndraft: true\r\n---\r\n`)
  })

  it('creates a block when there is none, and fills an empty one', () => {
    expect(setFrontMatterValue('hello\n', 'draft', true)).toBe('---\ndraft: true\n---\nhello\n')
    expect(setFrontMatterValue('', 'draft', true)).toBe('---\ndraft: true\n---\n')
    expect(setFrontMatterValue(`${BOM}a\r\nb`, 'draft', true)).toBe(`${BOM}---\r\ndraft: true\r\n---\r\na\r\nb`)
    expect(setFrontMatterValue('---\n---\nb', 'draft', true)).toBe('---\ndraft: true\n---\nb')
  })

  it.each([
    ['JSON', '{"draft": true}\n'], ['invalid YAML', block('draft: true\na: [1')],
    ['an unclosed block', '---\ndraft: true\n'], ['a list', block('draft: [a]')], ['a block list', block('draft:\n  - a')],
    ['a map', block('draft:\n  a: 1')], ['an alias', block('a: &x true\ndraft: *x')],
    ['an anchor other values depend on', block('draft: &x true\na: *x')], ['a new key in a flow map', block('{a: 1}')],
  ])('throws on %s', (_name, text) => {
    expect(() => setFrontMatterValue(text, 'draft', false)).toThrow()
  })

  it('changes only the target value over generated inputs', () => {
    let seed = 20251225
    const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const pick = <T>(list: T[]): T => list[rand(list.length)]!
    const neighbours = ['title: "A: b"', "t2: 'it''s'", 'date: 2025-01-01T12:00:00+08:00', 'tags: [ a,  "b" ]', 'cats:\n  - x\n  -   y # c',
      'cover:\n    image: "a.png"\n    draft: true', '# draft: true', '', 'desc: |\n  draft: true\n\n  more', 'fold: >-\n  a\n  b', 'n:   1.50',
      'empty:', '标题: 你好 😀', 'long: a\n  b', 'math: false   # why', 'sp: x  ', '"q k": 1', 'draft2: true', 'keep: |+\n  z\n\n']
    const bodies = ['', 'text', '\n# H\n\n---\n\ndraft: true\n---\n', '```yaml\n---\ndraft: false\n---\n```\n', '+++\n', '\n\n  trailing  \n\n']
    const olds = ['true', 'false', '"true"', "'x'", '~', 'plain text', '"esc \\" # no"', '']
    const values: [string | boolean, RegExp][] = [[true, /^true$/], [false, /^false$/], ['new value', /^(["']?)new value\1$/], ['a: b # c', /^(["'])a: b # c\1$/], ['你好', /^(["']?)你好\1$/]]
    for (let i = 0; i < 4000; i++) {
      const eol = pick(['\n', '\r\n'])
      const nl = (s: string) => s.replace(/\n/g, eol)
      // Drawn without replacement: duplicate keys are invalid YAML.
      const pool = [...neighbours]
      const lines = () => Array.from({ length: rand(5) }, () => pool.splice(rand(pool.length), 1)[0]! + '\n').join('')
      const old = pick(olds)
      const present = rand(4) > 0
      const head = pick(['', BOM]) + nl('---\n' + lines())
      const comment = pick(['', '  # note', ' '])
      const [value, shape] = pick(values)
      const tail = nl(lines() + '---' + pick(['', ' ']) + '\n' + pick(bodies))
      const [before, after, text] = present
        ? [`${head}draft:${old && ' '}`, comment + eol + tail, `${head}draft:${old && ' '}${old}${comment}${eol}${tail}`]
        : ['', '', head + tail]
      const out = setFrontMatterValue(text, 'draft', value)
      if (present) {
        expect(out.startsWith(before), text).toBe(true)
        expect(out.endsWith(after), text).toBe(true)
        expect(out.slice(before.length, out.length - after.length).trimStart()).toMatch(shape)
      } else {
        const fence = head.length + tail.search(/^---/m)
        expect(out.slice(0, fence)).toBe(text.slice(0, fence))
        expect(out.endsWith(text.slice(fence))).toBe(true)
        const added = out.slice(fence, out.length - (text.length - fence))
        expect(added.startsWith('draft: ') && added.endsWith(eol)).toBe(true)
        expect(added.slice(7, -eol.length)).toMatch(shape)
      }
      const { draft: _a, ...restBefore } = parseFrontMatter(text).data
      const { draft, ...restAfter } = parseFrontMatter(out).data
      expect(draft).toBe(value)
      expect(restAfter).toEqual(restBefore)
    }
  })
})

describe('translationSkeleton', () => {
  it('keeps the block, sets draft and drops the body', () => {
    expect(translationSkeleton(block('title: "A" # t\ndraft: false', 'long body'))).toBe('---\ntitle: "A" # t\ndraft: true\n---\n\n')
    expect(translationSkeleton('---\r\ntitle: A\r\n---')).toBe('---\r\ntitle: A\r\ndraft: true\r\n---\r\n\r\n')
    expect(translationSkeleton('just text')).toBe('---\ndraft: true\n---\n\n')
  })
  it('refuses JSON', () => expect(() => translationSkeleton('{"a": 1}\n')).toThrow())
})

describe('setFrontMatterList', () => {
  it.each([
    ['---\na: 1\n---\nb', '---\na: 1\naliases: ["x", "新/"]\n---\nb'],
    ['---\naliases:\na: 1 # c\n---\n', '---\naliases: ["x", "新/"]\na: 1 # c\n---\n'],
    ['---\naliases: [old] # c\na: 1\n---\n', '---\naliases: ["x", "新/"] # c\na: 1\n---\n'],
    ['---\naliases: old\n---\n', '---\naliases: ["x", "新/"]\n---\n'],
    ['---\nAliases:\n  - old\n  - "b"\n\n# c\na: 1\n---\n', '---\nAliases:\n  - "x"\n  - "新/"\n\n# c\na: 1\n---\n'],
    ['---\r\naliases:\r\n- old\r\na: 1\r\n---\r\n', '---\r\naliases:\r\n- "x"\r\n- "新/"\r\na: 1\r\n---\r\n'],
    ['+++\na = 1\n[t]\nb = 2\n+++\n', '+++\na = 1\naliases = ["x", "新/"]\n[t]\nb = 2\n+++\n'],
    ['+++\naliases = [\n  "old", # c\n]\na = 1\n+++\n', '+++\naliases = ["x", "新/"]\na = 1\n+++\n'],
    ['body', '---\naliases: ["x", "新/"]\n---\nbody'],
  ])('%j', (text, expected) => expect(setFrontMatterList(text, 'aliases', ['x', '新/'])).toBe(expected))

  it('empties a list, and refuses what it cannot edit', () => {
    expect(setFrontMatterList('---\naliases:\n  - a\n---\n', 'aliases', [])).toBe('---\naliases:\n  []\n---\n')
    for (const text of ['{"a": 1}\n', '---\naliases: {a: 1}\n---\n', '---\n{a: 1}\n---\n', '+++\n[aliases]\na = 1\n+++\n']) {
      expect(() => setFrontMatterList(text, 'aliases', ['x']), text).toThrow(/Cannot/)
    }
  })
})

it('writes numbers as numbers', () => {
  expect(setFrontMatterValue('---\ntitle: A\nweight: 5 # low\n---\nx', 'weight', 20)).toBe('---\ntitle: A\nweight: 20 # low\n---\nx')
  expect(setFrontMatterValue('---\nweight: "5"\n---\n', 'weight', -3)).toBe('---\nweight: -3\n---\n')
  expect(setFrontMatterValue('+++\ntitle = "A"\n[params]\nx = 1\n+++\n', 'weight', 20)).toBe('+++\ntitle = "A"\nweight = 20\n[params]\nx = 1\n+++\n')
})
