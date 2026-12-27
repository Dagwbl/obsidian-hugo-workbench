import { describe, expect, it } from 'vitest'
import { combineShortcodes, describeShortcode, HUGO_SHORTCODES, readShortcode, shortcodeName, shortcodeTyping, writeShortcode } from '../../src/core/shortcodes'

const hugo = (name: string) => HUGO_SHORTCODES.find((s) => s.name === name)!
const read = (template: string) => readShortcode('a', 'site', template)

describe('readShortcode', () => {
  it('finds parameters and whether there is text inside', () => {
    expect(read('{{ $a := .Get "src" }}{{ with $.Get `alt` }}{{ . }}{{ end }}{{ .Get "src" }}')).toMatchObject({ params: ['src', 'alt'], positional: 0, inner: false })
    expect(read('{{- .Get 0 }} {{ .Get 1 -}} {{ .Inner | markdownify }}')).toMatchObject({ params: [], positional: 2, inner: true })
    expect(read('{{ if .IsNamedParams }}{{ .Get "id" }}{{ else }}{{ .Get 0 }}{{ end }}')).toMatchObject({ params: ['id'], positional: 0 })
    expect(read('{{ .Params.color }}{{ index .Params "size" }}{{ .Page.Params.cover }}{{ .Site.Params.x }}')).toMatchObject({ params: ['color', 'size'] })
    expect(read('{{/* Use .Get "old" and .Inner */}}<p>.Inner .Get "text"</p>')).toMatchObject({ params: [], inner: false })
  })
})

it('names templates as they are written in a post', () => {
  expect(['note.html', 'docs/tip.html', 'a.en.html', 'x.rss.xml', '.DS_Store', 'plain'].map(shortcodeName)).toEqual(['note', 'docs/tip', 'a', 'x', null, null])
})

it('lets the site replace what the theme and Hugo bring', () => {
  const list = combineShortcodes([readShortcode('figure', 'site', '')], [readShortcode('note', 'theme', '')], HUGO_SHORTCODES)
  expect(list.filter((s) => s.name === 'figure').map((s) => s.from)).toEqual(['site'])
  expect(list.slice(0, 3).map((s) => s.name)).toEqual(['figure', 'note', 'details'])
})

it('says what a shortcode takes', () => {
  expect(['figure', 'details', 'youtube', 'highlight', 'qr'].map((name) => describeShortcode(hugo(name)))).toEqual(['src, alt, caption, …', 'summary + text', 'video ID', 'language + text', 'text'])
})

describe('writeShortcode', () => {
  /** With "|" for the cursor. */
  const write = (...args: Parameters<typeof writeShortcode>) => { const { text, cursor } = writeShortcode(...args); return `${text.slice(0, cursor)}|${text.slice(cursor)}` }

  it('puts the cursor where typing goes on', () => {
    expect(write(hugo('figure'))).toBe('{{< figure src="|" alt="" caption="" >}}')
    expect(write(hugo('youtube'))).toBe('{{< youtube "|" >}}')
    expect(write(hugo('details'))).toBe('{{< details summary="|" >}}\n\n{{< /details >}}')
    expect(write(hugo('qr'), { ownLine: false })).toBe('{{< qr >}}|{{< /qr >}}')
    expect(write(read('x'), { percent: true })).toBe('{{% a %}}|')
  })

  it('uses the selection', () => {
    expect(write(hugo('details'), { selection: 'one\ntwo' })).toBe('{{< details summary="|" >}}\none\ntwo\n{{< /details >}}')
    expect(write(hugo('qr'), { selection: 'word', ownLine: false })).toBe('{{< qr >}}word{{< /qr >}}|')
    expect(write(hugo('youtube'), { selection: 'abc' })).toBe('{{< youtube "abc" >}}|')
    expect(write(hugo('figure'), { selection: 'a.png' })).toBe('{{< figure src="a.png" alt="|" caption="" >}}')
    expect(write(hugo('youtube'), { selection: 'say ""' })).toBe('say "" {{< youtube "|" >}}')
    expect(write(read('x'), { selection: 'kept' })).toBe('kept {{< a >}}|')
  })
})

describe('shortcodeTyping', () => {
  it('knows the name being typed', () => {
    expect(shortcodeTyping('a {{<')).toEqual({ start: 5, query: '', percent: false })
    expect(shortcodeTyping('{{% no')).toEqual({ start: 4, query: 'no', percent: true })
    expect(shortcodeTyping('{{< a >}} {{< docs/t')).toMatchObject({ query: 'docs/t' })
    for (const line of ['', '{{ x', '{{< a >}}', '{{< a >}} b', '{{< /no', '{{< a. ']) expect(shortcodeTyping(line)).toBeNull()
  })

  it('knows the parameter being typed', () => {
    expect(shortcodeTyping('{{< figure ')).toMatchObject({ query: '', inside: { name: 'figure', used: [] } })
    expect(shortcodeTyping('{{< figure src="a b.png" alt=`x` width=3 ti')).toMatchObject({ query: 'ti', inside: { used: ['src', 'alt', 'width'] } })
    for (const line of ['{{< figure src="a b', '{{< figure src=', '{{< figure src="a"']) expect(shortcodeTyping(line)).toBeNull()
    expect(shortcodeTyping(`{{< a ${'b=1 '.repeat(5000)}c="`)).toBeNull()
  })
})
