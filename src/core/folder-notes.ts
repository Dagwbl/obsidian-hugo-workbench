import type { HugoSite } from '../types'
import { buildPage, inContent } from './pages'
import type { Rename } from './move'

export interface NoteRules {
  /** What a note is called, without its ending. {{folder_name}} is the name of its folder. */
  name: string
  /** Notes are beside their folder instead of in it. */
  beside: boolean
  /** Folders that have no note, with everything below them. "*" is any text. */
  excluded: string[]
}

export const DEFAULT_NOTE_NAME = '{{folder_name}}'
/** In order of preference. */
export const NOTE_TYPES = ['md', 'canvas', 'base'] as const
export type NoteType = typeof NOTE_TYPES[number]

const PLACEHOLDER = /\{\{\s*folder_name\s*\}\}/
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name)
const withoutType = (path: string) => NOTE_TYPES.flatMap((type) => (path.endsWith(`.${type}`) ? [path.slice(0, -type.length - 1)] : []))[0] ?? null

const template = (rules: NoteRules) => rules.name.trim().replace(/\.md$/i, '') || DEFAULT_NOTE_NAME
/** One fixed name can only be told apart when every note is in its own folder. */
const isBeside = (rules: NoteRules) => rules.beside && PLACEHOLDER.test(template(rules))

/** Why notes cannot have this name, or null. */
export function noteNameProblem(name: string): string | null {
  return /[\\/:*?"<>|]/.test(name) ? 'A filename cannot contain \\ / : * ? " < > or |.' : null
}

/** Whether notes with this name cannot be told apart unless each is in its own folder. */
export const needsFolderName = (name: string) => !PLACEHOLDER.test(name.trim() || DEFAULT_NOTE_NAME)

/** Where the note of a folder goes, without its ending. */
export function notePath(folder: string, rules: NoteRules): string {
  const name = template(rules).replace(PLACEHOLDER, () => nameOf(folder))
  return join(isBeside(rules) ? parentOf(folder) : folder, name)
}

/** The name of the folder a note with this name belongs to, or null. */
function folderNameFor(note: string, rules: NoteRules): string | null {
  const [before = '', after] = template(rules).split(PLACEHOLDER)
  if (after === undefined || !note.startsWith(before) || !note.endsWith(after)) return null
  return note.slice(before.length, note.length - after.length) || null
}

/** A pattern in which "*" is any text, as the source of a regular expression. */
export const wildcard = (pattern: string) => pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')

export function isExcluded(folder: string, rules: NoteRules): boolean {
  return rules.excluded.some((pattern) => new RegExp(`^${wildcard(pattern)}(/|$)`).test(folder))
}

/**
 * The note that stands for a folder, or null. In the site that is first Hugo's own index file, in the default
 * language if there is one. Otherwise it is the note with the name the user chose.
 * `files` are the paths directly in the folder.
 */
export function folderNote(folder: string, files: string[], exists: (path: string) => boolean, site: HugoSite, rules: NoteRules): string | null {
  if (isExcluded(folder, rules)) return null
  const index = inContent(`${folder}/_index.md`, site) ? indexFile(files, site) : null
  if (index) return index
  const path = notePath(folder, rules)
  return NOTE_TYPES.map((type) => `${path}.${type}`).find(exists) ?? null
}

function indexFile(files: string[], site: HugoSite): string | null {
  const order = [site.defaultLanguage, ...site.languages.map((l) => l.key)]
  const notes = files.filter((path) => /^_?index(\.[^/]+)?\.md$/i.test(nameOf(path))).flatMap((path) => {
    const { language, translationKey } = buildPage(path, '', site)
    const name = nameOf(translationKey)
    return name === 'index' || name === '_index' ? [{ path, name, rank: order.indexOf(language) }] : []
  })
  // With both files in one folder, Hugo makes it a post.
  notes.sort((a, b) => Number(a.name === '_index') - Number(b.name === '_index') || a.rank - b.rank)
  return notes[0]?.path ?? null
}

/** How a note follows after its folder was renamed or moved, without its ending. Null when nothing needs to change. */
export function renamedNote(oldFolder: string, folder: string, rules: NoteRules): Rename | null {
  if (isExcluded(folder, rules)) return null
  const old = notePath(oldFolder, rules)
  // A note in the folder has moved along with it.
  const from = isBeside(rules) ? old : join(folder, nameOf(old))
  const to = notePath(folder, rules)
  return from === to ? null : { from, to }
}

/** The other way around: how a folder follows when its note got a new name. Not in the site, where folders are addresses. */
export function renamedFolder(oldPath: string, path: string, site: HugoSite, rules: NoteRules): Rename | null {
  const [old, now] = [withoutType(oldPath), withoutType(path)]
  if (old === null || now === null || parentOf(old) !== parentOf(now) || inContent(`${now}.md`, site)) return null
  const [oldName, name] = [folderNameFor(nameOf(old), rules), folderNameFor(nameOf(now), rules)]
  if (!oldName || !name || oldName === name) return null
  const from = isBeside(rules) ? join(parentOf(old), oldName) : parentOf(old)
  if (!from || isExcluded(from, rules) || notePath(from, rules) !== old) return null
  return { from, to: join(parentOf(from), name) }
}

/** Fills in {{title}}, {{date}} and {{time}} as Obsidian's own templates do, with an optional format as in {{date:YYYY}}. */
export function fillTemplate(text: string, title: string, format: (pattern: string) => string): string {
  return text.replace(/\{\{\s*(title|date|time)\s*(?::([^}]*))?\}\}/gi, (_all, word: string, pattern?: string) => {
    const kind = word.toLowerCase()
    return kind === 'title' ? title : format(pattern?.trim() || (kind === 'date' ? 'YYYY-MM-DD' : 'HH:mm'))
  })
}
