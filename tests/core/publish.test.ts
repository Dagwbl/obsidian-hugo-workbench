import { expect, it } from 'vitest'
import { defaultMessage, isMedia, mentions, summarize } from '../../src/core/publish'
import type { PublishPage } from '../../src/core/publish'

const page = (over: Partial<PublishPage> = {}): PublishPage => ({ path: 'content/a.md', kind: 'new', title: 'A', draft: false, state: over.draft ? 'draft' : 'live', ...over })

it('writes a commit message', () => {
  expect(defaultMessage([page()], 3)).toBe('Publish: A')
  expect(defaultMessage([page({ kind: 'changed' })], 0)).toBe('Update: A')
  expect(defaultMessage([page({ draft: true })], 0)).toBe('Save draft: A')
  expect(defaultMessage([page({ kind: 'deleted' })], 0)).toBe('Remove: A')
  expect(defaultMessage([page(), page()], 0)).toBe('Publish 2 pages')
  expect(defaultMessage([page(), page({ kind: 'changed' })], 0)).toBe('Update 2 pages')
  expect(defaultMessage([], 1)).toBe('Update 1 file')
})
it('says what readers will notice', () => {
  expect(summarize([page(), page({ draft: true }), page({ kind: 'deleted' })], 2)).toBe('1 page goes live, 1 page is removed, 1 draft stays off the site, 2 other files')
  expect(summarize([page({ state: 'scheduled' }), page({ state: 'expired' })], 0)).toBe('1 page waits for its date, 1 page has expired')
  expect(defaultMessage([page({ state: 'scheduled' })], 0)).toBe('Schedule: A')
  expect(summarize([], 0)).toBe('')
})
it('tells images from the rest and finds the ones a page uses', () => {
  expect(isMedia('static/images/a.png', ['content'])).toBe(true)
  expect(isMedia('content/posts/x/a.png', ['content'])).toBe(true)
  expect(isMedia('layouts/a.html', ['content'])).toBe(false)
  expect(isMedia('content/en/.obsidian/app.json', ['content/en'])).toBe(false)
  expect(mentions('![](/images/my%20cat.png)', 'static/images/my cat.png')).toBe(true)
  expect(mentions('![](/images/dog.png)', 'static/images/my cat.png')).toBe(false)
})
