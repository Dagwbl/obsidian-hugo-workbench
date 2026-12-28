import { describe, expect, it } from 'vitest'
import { findSyntax } from '../../src/core/syntax'

const kinds = (text: string) => findSyntax(text).map((f) => f.kind)
const first = (text: string) => findSyntax(text)[0]

describe('findSyntax', () => {
  it('finds each kind, with its line and offsets', () => {
    const text = 'a [[b]]\n\n![[c d.png|300]]\n%% e\nf %%\n==g==\n> [!note] h\n[i](j.md) ![k](l.png)\n'
    const found = findSyntax(text)
    expect(found.map((f) => [f.kind, f.line, text.slice(f.start, f.end)])).toEqual([
      ['wikilink', 1, '[[b]]'], ['embed', 3, '![[c d.png|300]]'], ['comment', 4, '%% e\nf %%'], ['highlight', 6, '==g=='],
      ['callout', 7, '> [!note]'], ['link', 8, 'j.md'], ['image', 8, 'l.png'],
    ])
    expect(found[2]!.snippet).toBe('%% e f %%')
  })

  it('takes links apart', () => {
    expect(first('[[a/b#c|d]]')).toMatchObject({ target: 'a/b', heading: 'c', alias: 'd' })
    expect(first('| [[a\\|b]] |')).toMatchObject({ target: 'a', alias: 'b' })
    expect(first('[[#c]]')).toMatchObject({ target: '', heading: 'c' })
    expect(first('[x](my%20note.md#c "title")')).toMatchObject({ target: 'my note.md', heading: 'c' })
    expect(first('[x](<my note.md>)')).toMatchObject({ target: 'my note.md' })
    expect(first('![x](a_(1).png?w=1)')).toMatchObject({ target: 'a_(1).png' })
  })

  it('tells an image inside a link from the link', () => {
    expect(findSyntax('[![a](b.png)](c.md)').map((f) => [f.kind, f.target])).toEqual([['image', 'b.png'], ['link', 'c.md']])
    expect(kinds('![a [b] c](d.png)')).toEqual(['image'])
  })

  it.each([
    ['a fence', '```\n[[a]] %% b %%\n```\n'], ['a fence of tildes', '~~~md\n```\n==a==\n~~~\n'], ['a fence in a list', '- ```\n  [[a]]\n  ```\n'],
    ['code', 'x `[[a]]` y ``==b` c==``'], ['an indented block', 'x\n\n    [[a]]\n    ==b==\n'], ['an HTML comment', '<!-- [[a]] -->'],
    ['a shortcode', '{{< fig src="a.png" t="==b==" >}} [x]({{< ref "b.md" >}})'], ['math', '$a==b==c$ and $$\n[[a]]\n$$'],
    ['web addresses', '[a](https://h.io/x.md) <https://h.io/?a==b&c==d> [b](//h.io) [e](mailto:x@h.io)'],
    ['comparisons', 'a == b == c\n\nTitle\n=====\n'], ['a matrix', '[[1,2],[3,4]]'], ['a percentage', '100%% sure'],
  ])('ignores %s', (_name, text) => expect(kinds(text)).toEqual([]))

  it('reads on after code, and in nested list items', () => {
    expect(kinds('```\nx\n```\n[[a]]')).toEqual(['wikilink'])
    expect(kinds('- a\n\n    - [[b]]\n')).toEqual(['wikilink'])
    expect(kinds('a ` b [[c]]')).toEqual(['wikilink'])
    expect(kinds('It cost $5 and ==this== $6')).toEqual(['highlight'])
  })

  it('reports a comment once, and one that is never closed', () => {
    expect(kinds('%% [[a]] ==b== %%')).toEqual(['comment'])
    const text = 'a\n%%\nb [[c]]\n'
    expect(findSyntax(text).map((f) => text.slice(f.start, f.end))).toEqual(['%%\nb [[c]]\n'])
  })

  it('skips the front matter and keeps line numbers', () => {
    const text = '---\ntitle: "[[x]]"\n---\n[[a]]\n'
    expect(findSyntax(text, 23)).toMatchObject([{ line: 4, start: 23 }])
  })

  it('copes with long lines of brackets', () => {
    const start = performance.now()
    for (const text of ['['.repeat(50_000), '[](('.repeat(20_000), '%'.repeat(50_001), '=='.repeat(30_000), '`'.repeat(3) + ' `'.repeat(20_000), '$a '.repeat(20_000)]) findSyntax(text)
    expect(performance.now() - start).toBeLessThan(5000)
  })
})

it('reads full, collapsed and shortcut references, with the line of the use', () => {
  const text = '[Read][My   Note]\n![Cover][]\n[Caption]\n\n[my note]: <posts/a b.md#intro> "Title"\n[cover]: cover.png?v=3\n[caption]: file.pdf\n[unused]: missing.md'
  const findings = findSyntax(text)
  expect(findings.map((f) => [f.kind, f.line, f.target, f.form])).toEqual([
    ['link', 1, 'posts/a b.md', 'reference'], ['image', 2, 'cover.png', 'reference'], ['link', 3, 'file.pdf', 'reference'],
  ])
  expect(findings[0]!.heading).toBe('intro')
  expect(findings[1]!.suffix).toBe('?v=3')
})

it('reads local HTML attributes without confusing data attributes, code and other protocols', () => {
  const text = `<a title="x > y" href='post.md#ID'>go</a>
<IMG data-src="wrong.png" src=good.png>
<img src="https://external.test/a.png"> <a href="mailto:a@test">x</a>
<img src="{{< image >}}"> <!-- <a href="no.md"> -->
\`<img src="inline.png">\`
~~~
<img src="code.png">
~~~`
  expect(findSyntax(text).map((f) => [f.kind, f.target, f.form])).toEqual([['link', 'post.md', 'html'], ['image', 'good.png', 'html']])
})
