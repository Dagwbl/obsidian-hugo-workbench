import { getField, parseFrontMatter, setFrontMatterList, setFrontMatterValue } from './frontmatter'
import { taxonomiesOf } from './pages'
import type { HugoSite } from '../types'

export const EDITS = {
  draft: 'Change draft status',
  date: 'Set post date',
  publishDate: 'Set publication time',
  expiryDate: 'Set expiration time',
  slug: 'Edit slug',
}
export type Editable = keyof typeof EDITS

export function propertyAction(names: string[], site: HugoSite) {
  if (names.length !== 1) return
  const name = names[0]!.toLowerCase()
  const key = (Object.keys(EDITS) as Editable[]).find((k) => k.toLowerCase() === name)
  if (key) return { kind: 'edit', key, label: EDITS[key] } as const
  if (name === 'aliases') return { kind: 'check', label: 'Check site for duplicate output paths' } as const
  if (name === 'translationkey') return { kind: 'translations', label: 'Find posts by translation key' } as const
  const group = taxonomiesOf(site).find((term) => term.toLowerCase() === name)
  if (group) return { kind: 'terms', group, label: `Browse posts by ${group}` } as const
}

/** Read the exact value again before writing. Other edits, including to the body, are preserved. */
export function readProperty(text: string, key: Editable) {
  const { format, data, error } = parseFrontMatter(text)
  if (error) throw new Error(error)
  const value = getField(data, key)
  if (format !== 'yaml' || value === undefined) throw new Error(`This note no longer has a YAML ${key} property.`)
  if (value !== null && typeof value === 'object') throw new Error(`Cannot replace a list or group in ${key}.`)
  return { value, data }
}

export function updateProperty(text: string, key: Editable, original: unknown, value: string | boolean) {
  if (!Object.is(readProperty(text, key).value, original)) throw new Error(`${key} changed. Reopen the property menu to review the new value.`)
  return setFrontMatterValue(text, key, value)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** HTML datetime-local has no offset. Show an existing instant in the device's time zone. */
export function localTime(raw: string): string {
  if (/^\d{4}-\d\d-\d\d$/.test(raw)) return raw + 'T00:00:00'
  const d = new Date(raw)
  if (!Number.isFinite(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function timestamp(local: string): string {
  const d = new Date(local)
  const full = local.length === 16 ? local + ':00' : local
  if (!local || localTime(local) !== full) throw new Error('Choose a valid date and time in your time zone.')
  const offset = -d.getTimezoneOffset()
  return `${full}${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
}

/** Match the spelling already used on the site, without splitting names containing commas. */
export function termChoices(known: string[], selected: string[], input: string) {
  const key = (s: string) => s.trim().normalize().toLowerCase()
  const query = key(input)
  const used = new Set(selected.map(key))
  const matches = new Map<string, string>()
  for (const term of known) {
    const name = key(term)
    if (name && !used.has(name) && name.includes(query) && !matches.has(name)) matches.set(name, term)
  }
  const add = query && !used.has(query) ? matches.get(query) ?? input.trim() : undefined
  matches.delete(query)
  return { add, suggestions: [...matches.values()].slice(0, 6) }
}

export function updateTerms(text: string, group: string, original: unknown, values: string[]) {
  const { data, error, format } = parseFrontMatter(text)
  if (error) throw new Error(error)
  if (format === 'json') throw new Error('Edit JSON front matter in the note.')
  const current = getField(data, group)
  if (JSON.stringify(current) !== JSON.stringify(original)) throw new Error(`${group} changed. Cancel and reopen to review the new terms.`)
  const before = current == null ? [] : Array.isArray(current) ? current : [current]
  if (before.some((v) => typeof v !== 'string')) throw new Error('Edit non-text terms in the note.')
  if (JSON.stringify(before) === JSON.stringify(values)) return text
  return setFrontMatterList(text, group, values, true)
}
