import { parseFrontMatter } from './frontmatter'

export interface NewPage { title: string; name: string; date: string }

const NAME = String.raw`(?:\.Name|\.File\.(?:ContentBaseName|TranslationBaseName|BaseFileName))`
const TEXT = String.raw`(?:"[^"]*"|\x60[^\x60]*\x60)`
const WORDS = new RegExp(String.raw`^replace\s+\(?${NAME}\)?\s+${TEXT}\s+${TEXT}\s*\|\s*title$`)

/** What Hugo makes of a filename for a title. */
export const titleFromName = (name: string) => name.replace(/[-_]+/g, ' ').trim().replace(/(^|\s)\p{Ll}/gu, (start) => start.toUpperCase())

/** The usual expressions of an archetype. Null when it uses anything else, which only Hugo can work out. */
function fillArchetype(text: string, { title, name, date }: NewPage): string | null {
  let known = true
  const filled = text.replace(/\{\{-?\s*([\s\S]*?)\s*-?\}\}/g, (_all, expression: string) => {
    if (expression === '.Date') return date
    if (new RegExp(`^${NAME}$`).test(expression)) return name
    if (WORDS.test(expression)) return title.replace(/["\\]/g, '\\$&')
    known = false
    return ''
  })
  return known && !parseFrontMatter(filled).error ? filled : null
}

/** The text of a new page where there is no Hugo to make it: from the archetype if that is simple enough. */
export function newPageText(archetype: string | null, toml: boolean, page: NewPage): string {
  const filled = archetype === null ? null : fillArchetype(archetype, page)
  if (filled !== null) return filled
  const title = JSON.stringify(page.title)
  return toml ? `+++\ntitle = ${title}\ndate = ${page.date}\ndraft = true\n+++\n\n` : `---\ntitle: ${title}\ndate: ${page.date}\ndraft: true\n---\n\n`
}
