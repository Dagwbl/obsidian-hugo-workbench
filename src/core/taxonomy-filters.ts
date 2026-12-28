import type { PageFilter } from '../types'

const hierarchy = ['categories', 'series', 'tags']
const depth = (name: string) => hierarchy.indexOf(name.toLowerCase())

export const addsUp = (group: string) => depth(group) === 2
export const missingTermLabel = (group: string) => ['Uncategorized', 'Unassigned'][depth(group)]
export const termKey = (term: string) => term.normalize('NFC').toLowerCase()
export const termLabel = (group: string, term: string) => term || missingTermLabel(group) || term

export function compareTaxonomies(a: string, b: string) {
  const order = (name: string) => depth(name) === -1 ? hierarchy.length : depth(name)
  return order(a) - order(b)
}

/** Reset the selected level and everything below it. Other taxonomies keep their own filters. */
export function resetTaxonomies(terms: PageFilter['terms'], group: string) {
  const level = depth(group)
  return Object.fromEntries(Object.entries(terms).filter(([name]) =>
    name !== group && (level === -1 || depth(name) < level)))
}

/** Category and series counts include ancestors. Tag counts also include the currently picked tags. */
export function taxonomyScope(terms: PageFilter['terms'], group: string) {
  return addsUp(group) ? terms : resetTaxonomies(terms, group)
}

export function resetTaxonomyLabel(group: string) {
  const label = ['Reset categories, series and tags', 'Reset series and tags', 'Reset tags'][depth(group)]
  return label ?? `Reset ${group}`
}
