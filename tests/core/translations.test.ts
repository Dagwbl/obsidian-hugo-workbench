import { expect, it } from 'vitest'
import { parseFrontMatter } from '../../src/core/frontmatter'
import { buildPage } from '../../src/core/pages'
import { translationDraft, translationTarget, verifyTranslation } from '../../src/core/translations'

const site = { baseUrl: '/', contentDir: 'content', defaultLanguage: 'en',
  languages: ['en', 'fr', 'es'].map((key) => ({ key, label: key, weight: 1, contentDir: 'content' })) }
const source = '---\r\ntitle: Source\r\ndraft: false\r\ntranslationKey: trip\r\ntags: [summer]\r\n---\r\n\r\n## Walk\r\n'
const page = buildPage('content/travel/trip.md', source, site)
const other = buildPage('content/carnets/voyage.fr.md', source, site)

it('creates an independent draft with a translated title, original key and optional exact source body', () => {
  const copy = translationDraft(source, ' Le voyage ', true)
  expect(copy).toBe(source.replace('Source', 'Le voyage').replace('false', 'true'))
  expect(translationDraft(source, '', false)).toBe(source.replace('false', 'true').split('##')[0])
  expect(parseFrontMatter(translationDraft('+++\ntranslationKey = "abc"\n+++\nText', 'Titre', true)).data).toEqual({ translationKey: 'abc', draft: true, title: 'Titre' })
  expect(translationDraft('Body only', '', true)).toBe('---\ndraft: true\n---\nBody only')
  expect(() => translationDraft('---\ninvalid: [\n---', '', false)).toThrow()
  expect(() => translationDraft('{"title": "JSON"}\nBody', '', true)).toThrow()
})

it('previews localized filenames only for keyed standalone posts, and respects configured content roots', () => {
  expect(translationTarget(page, 'fr', site, [page], 'été')).toEqual({ path: 'content/travel/été.fr.md', existing: false })
  const separate = { ...site, languages: site.languages.map((l) => ({ ...l, contentDir: 'content/' + l.key })) }
  const en = buildPage('content/en/posts/trip.md', source, separate)
  expect(translationTarget(en, 'fr', separate, [en], 'voyage').path).toBe('content/fr/posts/voyage.md')
  for (const name of ['../lost', '.hidden', 'trip.fr', 'index', '_index', 'x.md', 'a/b']) {
    expect(() => translationTarget(page, 'fr', site, [], name)).toThrow()
  }
  expect(() => translationTarget({ ...page, translationKey: '' }, 'fr', site, [], 'renamed')).toThrow()
  const bundle = buildPage('content/trip/index.md', source, site)
  expect(translationTarget(bundle, 'fr', site, [bundle]).path).toBe('content/trip/index.fr.md')
  expect(() => translationTarget(bundle, 'fr', site, [bundle], 'name')).toThrow()
})

it('opens existing translations and rejects collisions and ambiguous groups', () => {
  expect(translationTarget(page, 'fr', site, [page, other])).toEqual({ path: other.path, existing: true })
  expect(() => translationTarget(page, 'fr', site, [other, { ...other, path: 'content/b.fr.md' }])).toThrow(/Multiple/)
  expect(() => translationTarget(page, 'fr', site, [buildPage('content/travel/trip.fr.md', '', site)])).toThrow(/already/)
  expect(() => translationTarget(page, 'en', site, [page])).toThrow()
  expect(() => verifyTranslation(page, { ...other, translationKey: 'else' }, 'fr')).toThrow()
  expect(() => verifyTranslation(page, other, 'fr')).not.toThrow()
})
