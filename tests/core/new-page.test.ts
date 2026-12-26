import { describe, expect, it } from 'vitest'
import { parseFrontMatter } from '../../src/core/frontmatter'
import { newPageText, titleFromName } from '../../src/core/new-page'

const page = { title: 'My "Trip"', name: 'my-trip', date: '2026-01-02T03:04:05-05:00' }

describe('newPageText', () => {
  it('writes a draft in the format of the site', () => {
    expect(newPageText(null, false, page)).toBe('---\ntitle: "My \\"Trip\\""\ndate: 2026-01-02T03:04:05-05:00\ndraft: true\n---\n\n')
    expect(parseFrontMatter(newPageText(null, true, page))).toMatchObject({ format: 'toml', data: { title: 'My "Trip"', draft: true } })
  })

  it('fills in the usual archetypes', () => {
    const yaml = '---\ntitle: "{{ replace .Name "-" " " | title }}"\nslug: {{ .File.ContentBaseName }}\ndate: {{ .Date }}\ntags: [a]\n---\nHi\n'
    expect(newPageText(yaml, false, page)).toBe('---\ntitle: "My \\"Trip\\""\nslug: my-trip\ndate: 2026-01-02T03:04:05-05:00\ntags: [a]\n---\nHi\n')
    expect(newPageText("+++\ndate = '{{ .Date }}'\ntitle = '{{ replace .File.ContentBaseName `-` ` ` | title }}'\n+++\n", true, { ...page, title: 'Trip' })).toContain("title = 'Trip'")
  })

  it('does not guess at archetypes only Hugo can work out', () => {
    expect(newPageText('---\nid: {{ now.Unix }}\n---\n', false, page)).not.toContain('id')
    expect(newPageText('---\ntitle: [\n---\n', false, page)).toContain('draft: true')
  })

  it('makes a title of a filename', () => { expect(titleFromName('my-first_trip')).toBe('My First Trip') })
})
