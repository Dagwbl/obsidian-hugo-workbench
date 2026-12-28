import { expect, it } from 'vitest'
import { siteStats } from '../../src/core/site-stats'
import { buildPage } from '../../src/core/pages'

it('counts translations once in the summary and separately by language and state', () => {
  const site = { baseUrl: '/', contentDir: 'content', defaultLanguage: 'en', languages: ['en', 'fr', 'es'].map(key => ({ key, label: key, contentDir: 'content', weight: 1 })) }
  const page = (name: string) => buildPage('content/' + name + '.md', '', site)
  const stats = siteStats([page('first'), { ...page('first.fr'), draft: true }, { ...page('second'), publishAt: 100 }], [page('_index')], site, 50)
  expect(stats.posts).toBe(2)
  expect(stats.rows).toEqual([
    { label: 'Post files', values: [2, 1, 0] },
    { label: 'Published', values: [1, 0, 0] },
    { label: 'Drafts', values: [0, 1, 0] },
    { label: 'Scheduled', values: [1, 0, 0] },
    { label: 'Collection pages', values: [1, 0, 0] },
  ])
})
