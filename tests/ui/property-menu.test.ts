import { expect, it, vi } from 'vitest'
import type HugoWorkbenchPlugin from '../../src/main'
import { addPropertyMenu } from '../../src/ui/property-menu'

const { opened, notice, save } = vi.hoisted(() => ({ opened: vi.fn(), notice: vi.fn(), save: vi.fn() }))
vi.mock('obsidian', () => ({
  MarkdownView: class {},
  Modal: class {},
  Notice: class { constructor(text: string) { notice(text) } },
  SuggestModal: class {
    setPlaceholder() {}
    open() { opened(this) }
  },
}))
vi.mock('../../src/ui/actions', () => ({ saveOpenEditors: save }))
vi.mock('../../src/ui/util', () => ({ messageOf: (error: Error) => error.message }))

function setup() {
  const file = { path: 'posts/note.md' }
  const view = { file }
  const getActiveViewOfType = vi.fn(() => view)
  const on = vi.fn()
  const page = { path: file.path, title: 'Note', translationKey: 'journey' }
  const store = { ready: true, get: (path: string) => path === file.path ? page : undefined, all: [page], site: {} }
  addPropertyMenu({
    registerEvent: vi.fn(), store,
    app: {
      workspace: { on, getActiveViewOfType },
      vault: { getFileByPath: () => file },
      metadataCache: { getFileCache: () => ({ frontmatter: { Draft: false } }) },
    },
  } as unknown as HugoWorkbenchPlugin)
  expect(on).toHaveBeenCalledWith('property-menu', expect.any(Function))
  const item = { setTitle: vi.fn().mockReturnThis(), setIcon: vi.fn().mockReturnThis(), onClick: vi.fn() }
  const menu = { addItem: vi.fn((build) => build(item)) }
  const show = (source: string, fields = ['draft']) => on.mock.calls[0]![1](menu, fields, source)
  return { show, view, menu, store, getActiveViewOfType, click: () => item.onClick.mock.calls[0]![0]() }
}

it('does not offer a note action on unrelated files, multiple fields or unknown sources', () => {
  const { show, menu, view } = setup()
  show('property-editor', ['draft', 'date'])
  show('other')
  show('property-editor', ['aliases'])
  view.file = { path: 'outside.md' }
  show('property-editor')
  expect(menu.addItem).not.toHaveBeenCalled()
})

it('rejects an edit after focus shifts to a different note', async () => {
  const { show, view, click } = setup()
  show('property-editor')
  view.file = { path: 'unrelated.md' }
  await click()
  expect(notice).toHaveBeenCalledWith(expect.stringContaining('intended note'))
  expect(save).not.toHaveBeenCalled()
})

it.each(['bases-table-header', 'bases-edit-property'])('asks for a target from %s without assuming the active note', async (source) => {
  const { show, click, getActiveViewOfType } = setup()
  show(source)
  await click()
  expect(getActiveViewOfType).not.toHaveBeenCalled()
  const picker = opened.mock.lastCall![0]
  expect(picker.getSuggestions('false')).toMatchObject([{ page: { path: 'posts/note.md' } }])
  expect(picker.getSuggestions('other')).toEqual([])
})

it('finds translations by indexed key even without Obsidian YAML metadata in Bases', async () => {
  const { show, click, store } = setup()
  store.all.push({ path: 'voyage.fr.md', title: 'Voyage', translationKey: 'journey' })
  show('bases-table-header', ['translationKey'])
  await click()
  expect(opened.mock.lastCall![0].getSuggestions('journey').map((r: { page: { path: string } }) => r.page.path))
    .toEqual(['posts/note.md', 'voyage.fr.md'])
})
