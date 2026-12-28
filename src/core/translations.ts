import type { HugoSite, PageEntry } from '../types'
import { setFrontMatterValue, translationSkeleton } from './frontmatter'
import { buildPage, translationGroup, translationPath, translationStatus } from './pages'

export function translationDraft(source: string, title: string, copyBody: boolean) {
  const draft = copyBody ? setFrontMatterValue(source, 'draft', true) : translationSkeleton(source)
  return title.trim() ? setFrontMatterValue(draft, 'title', title.trim()) : draft
}

export function canLocalizeName(page: PageEntry) {
  return !!page.translationKey && page.kind === 'page' && !page.bundle
}

/** The key identifies related pages, never a filesystem location. */
export function translationTarget(source: PageEntry, language: string, site: HugoSite, pages: PageEntry[], filename = '') {
  if (source.error) throw new Error(source.error)
  if (language === source.language || !site.languages.some((l) => l.key === language)) throw new Error('Choose a different site language.')
  const status = translationStatus(source, pages, site)
  if (status.conflicts.length) throw new Error(`Multiple files claim one language. Check ${status.conflicts.join(' and ')}.`)
  const existing = status.existing[language]
  if (existing) return { path: existing, existing: true }

  let page = source
  const name = filename.trim()
  if (name) {
    if (!canLocalizeName(source)) throw new Error('A localized filename needs a translation key on a standalone post.')
    if (/^[.]|[. ]$|[\\/:*?"<>|\p{Cc}]|^_?index$|\.md$/iu.test(name)) throw new Error('Enter a filename without folders, a language suffix or .md.')
    if (site.languages.some((l) => name.toLowerCase().endsWith('.' + l.key.toLowerCase()))) throw new Error('Leave off the language suffix.')
    page = { ...source, pathKey: source.pathKey.slice(0, source.pathKey.lastIndexOf('/') + 1) + name }
  }
  const path = translationPath(page, language, site)
  if (path.split('/').some((part) => !part || part.startsWith('.') || /[\\:]/.test(part))) throw new Error('The destination must stay inside the vault.')
  const target = buildPage(path, '', site)
  if (target.language !== language || target.kind !== page.kind || target.pathKey !== page.pathKey) throw new Error('This filename does not match the selected Hugo language or page type.')
  const twin = pages.find((p) => p.path === path || (p.pathKey === target.pathKey && p.language === language))
  if (twin) throw new Error(`${twin.path} already uses this name. Check its translation key.`)
  const parent = pages.find((p) => p.bundle && path.startsWith(p.bundle + '/') && target.bundle !== p.bundle)
  if (parent) throw new Error(`This destination belongs to ${parent.path}.`)
  if (target.bundle && !pages.some((p) => p.bundle === target.bundle)) {
    const child = pages.find((p) => p.path.startsWith(target.bundle + '/') && p.bundle !== target.bundle)
    if (child) throw new Error(`Creating a bundle here would hide ${child.path}.`)
  }
  return { path, existing: false }
}

export function verifyTranslation(source: PageEntry, target: PageEntry, language: string) {
  if (target.error || target.language !== language || translationGroup(target) !== translationGroup(source)) {
    throw new Error('The translation changed. Reopen the language picker.')
  }
}
