import { expect, it } from 'vitest'
import { localTime, propertyAction, readProperty, timestamp, termChoices, updateTerms, updateProperty } from '../../src/core/properties'
import type { HugoSite } from '../../src/types'

const site: HugoSite = { baseUrl: '/', contentDir: 'content', defaultLanguage: 'en', languages: [] }

it('recognizes one Hugo property at a time and respects configured taxonomies', () => {
  expect(propertyAction(['PUBLISHDATE'], site)).toMatchObject({ kind: 'edit', key: 'publishDate' })
  expect(propertyAction(['aliases'], site)?.kind).toBe('check')
  expect(propertyAction(['translationKey'], site)?.kind).toBe('translations')
  expect(propertyAction(['Tags'], site)).toMatchObject({ kind: 'terms', group: 'tags' })
  expect(propertyAction(['series'], { ...site, taxonomies: ['Series'] })).toMatchObject({ kind: 'terms', group: 'Series' })
  expect(propertyAction(['tags'], { ...site, taxonomies: [] })).toBeUndefined()
  expect(propertyAction(['draft', 'slug'], site)).toBeUndefined()
  expect(propertyAction(['unrelated'], site)).toBeUndefined()
})

it('edits only the confirmed value and preserves casing, comments and newer body edits', () => {
  const text = '---\nDraft: true # review\nslug: test\n---\n'
  const { value } = readProperty(text, 'draft')
  expect(updateProperty(text + 'New body', 'draft', value, false)).toBe(text.replace('true', 'false') + 'New body')
  expect(() => updateProperty(text.replace('true', 'false'), 'draft', value, false)).toThrow(/changed/)
  expect(() => updateProperty(text, 'publishDate', undefined, 'today')).toThrow(/no longer/)
  expect(() => readProperty('---\nslug: [a, b]\n---', 'slug')).toThrow(/list/)
  expect(() => readProperty('+++\ndraft = true\n+++', 'draft')).toThrow(/YAML/)
})

it('round trips an absolute time through the local picker and writes an explicit offset', () => {
  const original = '2027-01-12T08:30:27+05:30'
  const next = timestamp(localTime(original))
  expect(next).toMatch(/T\d\d:\d\d:27[+-]\d\d:\d\d$/)
  expect(Date.parse(next)).toBe(Date.parse(original))
  expect(localTime('2027-04-07')).toBe('2027-04-07T00:00:00')
  expect(timestamp('2027-04-07T12:30')).toMatch(/^2027-04-07T12:30:00/)
  expect(() => timestamp('')).toThrow()
  expect(() => timestamp('2027-02-30T09:30')).toThrow()
  const changed = updateProperty('---\npublishDate: null\ndraft: true\n---', 'publishDate', null, next)
  expect(readProperty(changed, 'publishDate').value).toBe(next)
  expect(readProperty(changed, 'draft').value).toBe(true)
})

it('offers existing spelling, excludes selected terms and keeps multi-word names intact', () => {
  const known = ['New York', 'New Jersey', 'Café', 'CAFÉ']
  expect(termChoices(known, ['NEW YORK'], ' new ')).toEqual({ add: 'new', suggestions: ['New Jersey'] })
  expect(termChoices(known, [], 'cafe\u0301')).toEqual({ add: 'Café', suggestions: [] })
  expect(termChoices(known, ['Café'], 'CAFÉ').add).toBeUndefined()
  expect(termChoices([], [], ' Arts, crafts ' ).add).toBe('Arts, crafts')
})

it('adds, removes and clears terms without rewriting unrelated fields or body edits', () => {
  const text = '---\nTags: [canal] # topic\ndraft: true\n---\nNew body'
  const result = updateTerms(text, 'tags', ['canal'], ['night, sky', '日本'])
  expect(result).toBe(text.replace('[canal]', '["night, sky", "日本"]'))
  expect(updateTerms(result, 'tags', ['night, sky', '日本'], [])).toBe(text.replace('[canal]', '[]'))
  expect(updateTerms('\uFEFFBody\r\n', 'series', undefined, ['A'])).toBe('\uFEFF---\r\nseries: ["A"]\r\n---\r\nBody\r\n')
  const toml = '+++\ncategories = "Walks" # keep\n[params]\nx = 1\n+++\nBody'
  expect(updateTerms(toml, 'categories', 'Walks', ['Walks', 'History'])).toBe(toml.replace('"Walks"', '["Walks", "History"]'))
  expect(updateTerms(toml, 'categories', 'Walks', ['Walks'])).toBe(toml)
})

it('refuses stale edits, structured data and internal list comments', () => {
  expect(() => updateTerms('---\ntags: [new]\n---', 'tags', ['old'], [])).toThrow(/changed/)
  expect(() => updateTerms('---\ntags: [1]\n---', 'tags', [1], [])).toThrow(/non-text/)
  expect(() => updateTerms('{"tags": []}', 'tags', [], ['a'])).toThrow(/JSON/)
  for (const text of ['---\ntags:\n  - x # keep\n  - y\n---', '+++\ntags = ["x",# keep\n"y"]\n+++']) {
    expect(() => updateTerms(text, 'tags', ['x', 'y'], [])).toThrow(/commented/)
  }
})
