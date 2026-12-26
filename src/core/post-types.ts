import { slugify } from './checks'

/** A kind of post the user writes often, with where it goes and what it starts from. */
export interface PostType {
  /** Names its commands, so it never changes. */
  id: string
  name: string
  /** An emoji or other short text. */
  icon: string
  /** Below the content folder, without the ending: "diary/{{YYYY}}/{{YYYY-MM-DD}}" or "posts/{{title}}". */
  path: string
  /** Hugo archetype; empty lets Hugo choose by folder. */
  archetype: string
  /** Language key; empty is the site's default. */
  language: string
  /** Ask for a title first. Otherwise create or open the page at once. */
  askTitle: boolean
  /** Text to add for "Add to", such as "### {{HH:mm}} {{text}}". Empty turns that off. */
  entry: string
}

type FormatDate = (pattern: string) => string

const PLACEHOLDER = /\{\{\s*(.+?)\s*\}\}/g

/** Fills in {{title}}, {{text}} and dates such as {{YYYY-MM-DD}}. Inserted text is never expanded again. */
export function fill(pattern: string, formatDate: FormatDate, words: Record<string, string> = {}): string {
  return pattern.replace(PLACEHOLDER, (_all, name: string) => words[name] ?? formatDate(name))
}

export const usesTitle = (type: PostType) => /\{\{\s*title\s*\}\}/.test(type.path)

/** The folder and the filename, without language or ending. The name is empty while its title is. */
export function postPlace(type: PostType, title: string, formatDate: FormatDate): { folder: string; name: string } {
  const path = type.path.trim().replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '')
  const at = path.lastIndexOf('/')
  const slug = slugify(title)
  return {
    folder: fill(path.slice(0, Math.max(0, at)), formatDate),
    name: usesTitle(type) && !slug ? '' : fill(path.slice(at + 1), formatDate, { title: slug }),
  }
}

/** What is wrong with a post type, or null. */
export function postTypeProblem(type: PostType, formatDate: FormatDate): string | null {
  if (!type.name.trim()) return 'Give it a name.'
  if (!type.path.trim()) return 'Say where its files go.'
  const at = type.path.lastIndexOf('/')
  if (/\{\{\s*title\s*\}\}/.test(type.path.slice(0, Math.max(0, at)))) return 'Only the filename can contain {{title}}.'
  if (usesTitle(type) && !type.askTitle) return 'A filename with {{title}} needs "Ask for a title".'
  if (usesTitle(type) && type.entry.trim()) return 'Adding text needs a filename without {{title}}.'
  if (type.entry.trim() && !/\{\{\s*text\s*\}\}/.test(type.entry)) return 'The text to add must contain {{text}}.'
  const { folder, name } = postPlace(type, 'title', formatDate)
  const parts = [...folder.split('/').filter(Boolean), name]
  if (!name || parts.some((p) => /[\\:*?"<>|{}]/.test(p) || p.startsWith('.'))) return 'The file path has a character that cannot be used in a filename.'
  return null
}

export function newTypeId(name: string, taken: string[]): string {
  const base = slugify(name) || 'type'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

/** Adds text at the end of a page, one blank line below what is there. */
export function appendEntry(source: string, entry: string): string {
  const eol = /\r?\n/.exec(source)?.[0] ?? '\n'
  const before = source.trimEnd()
  return `${before}${before ? eol + eol : ''}${entry.trim().replace(/\r?\n/g, eol)}${eol}`
}
