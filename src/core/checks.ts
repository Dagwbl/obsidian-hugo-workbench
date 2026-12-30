import type { CheckResult, ParsedFrontMatter } from '../types'
import { getField } from './frontmatter'

export interface CheckOptions { requiredFields: string[]; titleMax: number; descriptionMax: number; ignoredPropertyFields?: string[] }

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u

/** Length in search results, where CJK characters take double width. */
const displayWidth = (text: string) => [...text.normalize('NFC')].reduce((sum, c) => sum + (WIDE.test(c) ? 2 : 1), 0)

const isMissing = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0)

export function checkPage(fm: ParsedFrontMatter, options: CheckOptions): CheckResult[] {
  if (fm.error) return [{ level: 'error', field: 'front matter', message: `Front matter cannot be read: ${fm.error}` }]

  const limits = new Map([['title', options.titleMax], ['description', options.descriptionMax]])
  const required = [...new Set(options.requiredFields.map((f) => f.trim()).filter(Boolean))]
  const others = required.filter((f) => !limits.has(f.toLowerCase()))

  const ignored = new Set(options.ignoredPropertyFields?.map((field) => field.trim().toLowerCase()))
  return [...limits.keys(), ...others].filter((field) => !ignored.has(field.toLowerCase())).map((field): CheckResult => {
    const value = getField(fm.data, field)
    if (isMissing(value)) {
      return required.some((f) => f.toLowerCase() === field.toLowerCase())
        ? { level: 'error', field, message: `Required field "${field}" is missing` }
        : { level: 'warn', field, message: `No ${field}` }
    }
    const max = limits.get(field)
    if (max === undefined) return { level: 'ok', field, message: `${field} is set` }
    const width = displayWidth(String(value).trim())
    return width > max
      ? { level: 'warn', field, message: `${field} is too long for search results: ${width} of ${max} characters`, used: width / max }
      : { level: 'ok', field, message: `${field}: ${width} of ${max} characters`, used: width / max }
  })
}

export function slugify(title: string): string {
  return title
    .normalize('NFD')
    // Only Latin loses its accents: in other scripts the marks change the letter (й, ガ).
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}
