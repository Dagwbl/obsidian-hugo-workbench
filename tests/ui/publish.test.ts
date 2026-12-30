import { expect, it, vi } from 'vitest'
import type HugoWorkbenchPlugin from '../../src/main'
import { PublishModal } from '../../src/ui/publish'
import { publishUrl } from '../../src/core/publish'
import { Git } from '../../src/publish/git'
import { checkSite } from '../../src/ui/site-check'

const { actions, element, boxes, links } = vi.hoisted(() => {
  const actions = new Map<string, () => void>()
  const links = new Map<string, string>()
  const boxes: Element[] = []
  class Element {
    checked = false
    change?: () => void
    text: string
    constructor(options?: { text?: string }) { this.text = options?.text ?? '' }
    set onclick(run: () => void) { actions.set(this.text, run) }
    addEventListener(event: string, run: () => void) { if (event === 'click') this.onclick = run
      if (event === 'change') this.change = run }
    setText(text: string) {
      const action = actions.get(this.text)
      if (action) actions.set(text, action)
      this.text = text
    }
    createEl(tag: string, options?: { text?: string; href?: string }) {
      const element = new Element(options)
      if (tag === 'input') boxes.push(element)
      if (tag === 'a') links.set(element.text, options!.href!)
      return element
    }
    createSpan(options?: { text?: string }) { return new Element(options) }
    createDiv(options?: { text?: string }) { return new Element(options) }
    empty() {}
    querySelectorAll() { return [] }
    focus() {}
    addClass() {}
    toggleClass() {}
    toggle() {}
    hide() {}
  }
  return { actions, boxes, links, element: () => new Element() }
})

vi.mock('obsidian', () => ({
  Modal: class {
    contentEl = element()
    modalEl = element()
    constructor(public app: unknown) {}
    setTitle() {}
  },
  Setting: class {
    setName() { return this }
    addText() {}
  },
  setIcon: vi.fn(),
}))
vi.mock('../../src/ui/content', () => ({}))
vi.mock('../../src/ui/actions', () => ({}))
vi.mock('../../src/ui/util', () => ({ messageOf: String }))
vi.mock('../../src/ui/site-check', () => ({ checkSite: vi.fn() }))

it.each([true, false])('reviews earlier commits without pushing until confirmation (build failed: %s)', async (failed) => {
  actions.clear()
  links.clear()
  const publish = vi.fn()
  const git = {
    status: async () => ({ changes: [], branch: 'main', upstream: 'origin/main', unpushed: ['Earlier post'] }),
    reviewState: async () => ({ branch: 'main', files: new Map() }),
    publish,
  }
  using open = vi.spyOn(Git, 'open').mockResolvedValue(git as unknown as Git)
  const modal = new PublishModal({
    app: { workspace: { getLeavesOfType: () => [] } },
    store: { ready: true, paths: { siteRoot: 'site' }, cli: {} },
    settings: { publishUrls: { testing: 'https://example.github.io/blog/', public: 'https://example.com/' } },
  } as unknown as HugoWorkbenchPlugin)
  vi.mocked(checkSite).mockResolvedValue({
    pages: 3, built: true, generated: failed ? undefined : 5,
    findings: failed ? [{ level: 'error', source: 'Hugo', message: 'Template error' }] : [],
  })
  modal.onOpen()
  const confirm = failed ? 'Publish anyway' : 'Publish to origin/main'
  await vi.waitFor(() => expect(actions.has(confirm)).toBe(true))
  expect(open).toHaveBeenCalledWith('site')
  expect(publish).not.toHaveBeenCalled()
  actions.get(confirm)!()
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce())
  expect(publish.mock.calls[0]![0]).toEqual([])
  expect([...links]).toEqual([
    ['Open testing site', 'https://example.github.io/blog/'], ['Open public site', 'https://example.com/'],
  ])
  modal.onClose()
})

it('accepts blank or web URLs for Publish but rejects executable links', () => {
  expect(publishUrl(' https://example.github.io/blog/ ')).toBe('https://example.github.io/blog/')
  expect(publishUrl('')).toBe('')
  expect(publishUrl('javascript:alert(1)')).toBeNull()
})

it('keeps drafts and unknown pages unticked, cancels stale checks and publishes only the new selection', async () => {
  actions.clear()
  boxes.length = 0
  const paths = ['article.md', 'draft.md', 'unknown.md']
  const publish = vi.fn()
  const git = {
    status: async () => ({ changes: paths.map((path) => ({ path, kind: 'changed' })), branch: 'main', upstream: 'origin/main', unpushed: [] }),
    reviewState: async () => ({ branch: 'main', files: new Map() }),
    publish,
  }
  using open = vi.spyOn(Git, 'open').mockResolvedValue(git as unknown as Git)
  const store = {
    ready: true, paths: { siteRoot: 'site' }, cli: {}, site: {}, refreshList: vi.fn(),
    toVault: (path: string) => path, isContent: () => true, hasDraftStatus: (path: string) => path !== 'unknown.md',
    build: (path: string) => ({ path, title: path, draft: path === 'draft.md', publishAt: null, expireAt: null }),
  }
  const app = { workspace: { getLeavesOfType: () => [] }, vault: { adapter: { read: async () => 'post' } } }
  const modal = new PublishModal({ app, store, settings: { publishUrls: { testing: '', public: '' } } } as unknown as HugoWorkbenchPlugin)
  const scan = vi.mocked(checkSite).mockClear()
  scan.mockImplementationOnce(async (_plugin, signal) => {
    await new Promise((resolve) => signal.addEventListener('abort', resolve))
    throw new Error('Cancelled')
  }).mockResolvedValue({ pages: 1, built: true, generated: 4, findings: [] })
  modal.onOpen()
  await vi.waitFor(() => expect(scan).toHaveBeenCalledOnce())
  expect(open).toHaveBeenCalledOnce()
  expect(store.refreshList).toHaveBeenCalledOnce()
  expect(boxes.slice(1).map((box) => box.checked)).toEqual([true, false, false])
  const toggle = (index: number) => {
    const box = boxes[index]!
    box.checked = !box.checked
    box.change!()
  }
  toggle(1)
  expect(scan.mock.calls[0]![1].aborted).toBe(true)
  toggle(3)
  await vi.waitFor(() => expect(actions.has('Publish anyway')).toBe(true))
  expect(scan.mock.calls[1]![3]).toEqual(new Set(['unknown.md']))
  expect(publish).not.toHaveBeenCalled()
  actions.get('Publish anyway')!()
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce())
  expect(publish.mock.calls[0]![0]).toEqual(['unknown.md'])
  modal.onClose()
})
