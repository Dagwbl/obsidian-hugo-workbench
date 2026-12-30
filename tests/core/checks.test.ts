import { describe, expect, it } from 'vitest'
import { checkPage, slugify } from '../../src/core/checks'
import type { ParsedFrontMatter } from '../../src/types'

const options = { requiredFields: ['title', 'date'], titleMax: 60, descriptionMax: 160 }
const levels = (data: Record<string, unknown>, o = options) =>
  Object.fromEntries(checkPage({ format: 'yaml', data, bodyStart: 0 }, o).map((r) => [r.field, r.level]))

describe('checkPage', () => {
  it('ignores date and description without hiding title or parse errors', () => {
    const ignored = { ...options, ignoredPropertyFields: ['Date', 'description'] }
    for (const data of [{}, { description: 'x'.repeat(200) }]) {
      expect(checkPage({ format: 'yaml', data, bodyStart: 0 }, ignored)).toEqual([
        { level: 'error', field: 'title', message: 'Required field "title" is missing' },
      ])
    }
    expect(checkPage({ format: 'yaml', data: {}, bodyStart: 0, error: 'bad' }, ignored)[0]?.field).toBe('front matter')
  })
  it('reports ok results too', () => {
    expect(levels({ title: 'A', date: '2025-01-01', description: 'B' })).toEqual({ title: 'ok', description: 'ok', date: 'ok' })
  })
  it('separates missing required fields from a missing description', () => {
    expect(levels({ title: ' ', date: null })).toEqual({ title: 'error', date: 'error', description: 'warn' })
    expect(levels({ title: 'A', tags: [] }, { ...options, requiredFields: ['tags', 'description', 'draft'] })).toEqual({ title: 'ok', description: 'error', tags: 'error', draft: 'error' })
  })
  it('counts false and zero as present and ignores key case', () => {
    expect(levels({ Title: 'A', draft: false, weight: 0, description: 'd' }, { ...options, requiredFields: ['Draft', 'weight', 'title', 'title'] })).toEqual({ title: 'ok', description: 'ok', Draft: 'ok', weight: 'ok' })
  })
  it('counts CJK as two', () => {
    const base = { date: '2025-01-01', description: 'd' }
    expect(levels({ ...base, title: 'a'.repeat(60) }).title).toBe('ok')
    expect(levels({ ...base, title: 'a'.repeat(61) }).title).toBe('warn')
    expect(levels({ ...base, title: '字'.repeat(30) }).title).toBe('ok')
    expect(levels({ ...base, title: '字'.repeat(29) + '，a' }).title).toBe('warn')
    expect(levels({ ...base, title: 'A', description: '字'.repeat(81) }).description).toBe('warn')
  })
  it('says how much of a limit is used', () => {
    const used = checkPage({ format: 'yaml', data: { title: 'a'.repeat(30), description: 'a'.repeat(320), date: '2025-01-01' }, bodyStart: 0 }, options).map((r) => r.used)
    expect(used).toEqual([0.5, 2, undefined])
  })
  it('reports only the parse error when front matter is broken', () => {
    const fm: ParsedFrontMatter = { format: 'yaml', data: {}, bodyStart: 0, error: 'bad' }
    expect(checkPage(fm, options)).toEqual([{ level: 'error', field: 'front matter', message: expect.stringContaining('bad') }])
  })
})

it.each([
  ['Héllo, World!', 'hello-world'], ['AI 时代', 'ai-时代'], ["Don't  stop -- now", 'dont-stop-now'], ['  ', ''], ['ガイド', 'ガイド'], ['한국어 글', '한국어-글'],
  ['Мой ёж', 'мой-ёж'], ['v1.2_final', 'v1-2-final'], ['İstanbul', 'istanbul'],
])('slugify(%j) is %j', (title, slug) => expect(slugify(title)).toBe(slug))
