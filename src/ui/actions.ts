import { Keymap, MarkdownView, Notice } from 'obsidian'
import type { App, TFile, UserEvent } from 'obsidian'
import { getField, parseFrontMatter, setFrontMatterValue, translationSkeleton } from '../core/frontmatter'
import { newPageText, titleFromName } from '../core/new-page'
import { contentRelative, translationPath } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import type { PageEntry } from '../types'
import { formatDay, messageOf } from './util'

/** Opens a page, reusing its tab when it already has one. */
export async function openPage(app: App, path: string, evt?: UserEvent) {
  const file = app.vault.getFileByPath(path)
  if (!file) {
    new Notice(`${path} no longer exists.`)
    return
  }
  const { workspace } = app
  const pane = Keymap.isModEvent(evt)
  const open = pane ? undefined : workspace.getLeavesOfType('markdown').find((leaf) => leaf.getViewState().state?.file === path)
  if (open) {
    workspace.setActiveLeaf(open, { focus: true })
    await workspace.revealLeaf(open)
  } else {
    await workspace.getLeaf(pane || 'tab').openFile(file)
  }
}

/** Text typed in the last two seconds may not be on disk yet. */
export async function saveOpenEditors(app: App, file: TFile) {
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    if (leaf.view instanceof MarkdownView && leaf.view.file === file) await leaf.view.save()
  }
}

/** Changes one front matter value. Returns false, after telling the user, when it could not. */
export async function editValue(app: App, path: string, key: string, value: string | boolean): Promise<boolean> {
  try {
    const file = app.vault.getFileByPath(path)
    if (!file) throw new Error(`${path} no longer exists.`)
    await saveOpenEditors(app, file)
    await app.vault.process(file, (text) => setFrontMatterValue(text, key, value))
    return true
  } catch (e) {
    new Notice(messageOf(e))
    return false
  }
}

export async function createParent(app: App, path: string) {
  const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  if (parent && !app.vault.getFolderByPath(parent)) await app.vault.createFolder(parent)
}

export async function createTranslation(plugin: HugoWorkbenchPlugin, page: PageEntry, language: string) {
  const { app, store } = plugin
  const { vault } = app
  try {
    const existing = store.statusOf(page).existing[language]
    if (existing) return await openPage(app, existing)
    const path = translationPath(page, language, store.site)
    if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw new Error(`${path} already exists.`)
    const source = vault.getFileByPath(page.path)
    if (!source) throw new Error(`${page.path} no longer exists.`)
    await saveOpenEditors(app, source)
    const text = translationSkeleton(await vault.read(source))
    await createParent(app, path)
    await vault.create(path, text)
    await openPage(app, path)
  } catch (e) {
    new Notice(`The translation was not created. ${messageOf(e)}`)
  }
}

/** Whether the site writes its front matter in TOML, going by one of its pages. */
export async function usesToml({ app, store }: HugoWorkbenchPlugin): Promise<boolean> {
  const { collections, pages } = store.content
  const example = app.vault.getFileByPath((collections[0] ?? pages[0])?.path ?? '')
  return !!example && parseFrontMatter(await app.vault.cachedRead(example)).format === 'toml'
}

/** The archetype Hugo would take, if the vault has it. */
async function readArchetype({ app, store }: HugoWorkbenchPlugin, path: string, archetype: string): Promise<string | null> {
  const relative = contentRelative(path, store.site)
  const kind = archetype || (relative.includes('/') ? relative.slice(0, relative.indexOf('/')) : '')
  // The site is the folder above its content folder, which may be split by language.
  const folders = path.slice(0, path.length - relative.length).split('/').filter(Boolean)
  while (folders.length) {
    folders.pop()
    for (const name of [kind, 'default'].filter(Boolean)) {
      const file = app.vault.getFileByPath([...folders, 'archetypes', `${name}.md`].join('/'))
      if (file) return app.vault.cachedRead(file)
    }
  }
  return null
}

async function createWithoutHugo(plugin: HugoWorkbenchPlugin, path: string, archetype: string, title: string): Promise<TFile> {
  const { app } = plugin
  if (await app.vault.adapter.exists(path)) throw new Error(`${path} already exists.`)
  const { translationKey } = plugin.store.build(path, '')
  const name = translationKey.replace(/\/index$/, '').split('/').pop() ?? ''
  const date = formatDay(undefined, 'YYYY-MM-DDTHH:mm:ssZ')
  const text = newPageText(await readArchetype(plugin, path, archetype), await usesToml(plugin), { title: title || titleFromName(name), name, date })
  await createParent(app, path)
  return app.vault.create(path, text)
}

/** Creates a page from its archetype and gives it a title. Rejects when Hugo could not create it. */
export async function createPage(plugin: HugoWorkbenchPlugin, path: string, archetype: string, title = ''): Promise<TFile> {
  const { app, store } = plugin
  let file: TFile
  if (ON_COMPUTER) {
    if (!store.cli) throw new Error(store.problem ?? 'Still looking for Hugo. Try again in a moment.')
    await store.cli.newContent(store.toSite(path) ?? path, archetype)
    file = await waitForFile(app, path)
  } else file = await createWithoutHugo(plugin, path, archetype, title)
  if (title) {
    const { data, format } = parseFrontMatter(await app.vault.read(file))
    if (getField(data, 'title') !== title) {
      if (format === 'json') new Notice('The post was created. Set its title by hand: JSON front matter cannot be edited here.')
      else await editValue(app, path, 'title', title)
    }
  }
  return file
}

/** Waits for Obsidian to notice a file that Hugo wrote. */
export async function waitForFile(app: App, path: string): Promise<TFile> {
  for (let i = 0; i < 100; i++) {
    const file = app.vault.getFileByPath(path)
    if (file) return file
    await sleep(100)
  }
  throw new Error(`Hugo created ${path}, but Obsidian has not picked it up. Look for it in the file explorer.`)
}
