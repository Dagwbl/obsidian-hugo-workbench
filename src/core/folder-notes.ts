import type { HugoSite } from '../types'
import { buildPage, inContent } from './pages'
import type { Rename } from './move'

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/**
 * The note that stands for a folder, or null. In the site that is Hugo's own index file, in the default
 * language if there is one. Elsewhere it is the note named like the folder.
 * `files` are the paths directly in the folder.
 */
export function folderNote(folder: string, files: string[], site: HugoSite): string | null {
  if (!inContent(`${folder}/_index.md`, site)) {
    const path = `${folder}/${nameOf(folder)}.md`
    return files.includes(path) ? path : null
  }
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

/** How to keep a note named like its folder in step after that folder was renamed. Null when nothing needs to change. */
export function renamedNote(oldFolder: string, folder: string, site: HugoSite): Rename | null {
  if (nameOf(oldFolder) === nameOf(folder) || inContent(`${folder}/_index.md`, site)) return null
  return { from: `${folder}/${nameOf(oldFolder)}.md`, to: `${folder}/${nameOf(folder)}.md` }
}
