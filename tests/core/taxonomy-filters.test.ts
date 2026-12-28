import { expect, it } from 'vitest'
import { buildPage, filterPages } from '../../src/core/pages'
import { resetTaxonomies, taxonomyScope } from '../../src/core/taxonomy-filters'

it('keeps ancestors and custom filters while resetting descendants', () => {
  const terms = { categories: ['Essay'], series: [''], tags: ['rain'], topics: ['Walks'] }
  expect(resetTaxonomies(terms, 'categories')).toEqual({ topics: ['Walks'] })
  expect(resetTaxonomies(terms, 'series')).toEqual({ categories: ['Essay'], topics: ['Walks'] })
  expect(resetTaxonomies(terms, 'tags')).toEqual({ categories: ['Essay'], series: [''], topics: ['Walks'] })
  expect(taxonomyScope(terms, 'series')).toEqual({ categories: ['Essay'], topics: ['Walks'] })
  expect(taxonomyScope(terms, 'tags')).toEqual(terms)
})

it('combines missing categories and series with a selected tag', () => {
  const site = { baseUrl: '/', contentDir: 'content', defaultLanguage: 'en', languages: [], taxonomies: ['categories', 'series', 'tags'] }
  const note = (name: string, terms: string) => buildPage(`content/${name}.md`, `---\n${terms}\n---\n`, site)
  const pages = [
    note('missing', 'categories: []\nseries: ""\ntags: [rain]'),
    note('categorised', 'categories: [Essay]\ntags: [rain]'),
    note('series', 'series: [Walks]\ntags: [rain]'),
    note('other', 'tags: [clouds]'),
  ]
  const filter = { folder: '', language: '', text: '', draft: 'all' as const, from: '', to: '', missingLanguage: '', terms: { categories: [''], series: [''], tags: ['rain'] } }
  expect(filterPages(pages, filter, site)).toEqual([pages[0]])
})
