import { Keymap, MarkdownView, Notice } from 'obsidian'
import type { App, TFile, UserEvent } from 'obsidian'
import { setFrontMatterValue, translationSkeleton } from '../core/frontmatter'
import { translationPath } from '../core/pages'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { messageOf } from './util'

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

/** Waits for Obsidian to notice a file that Hugo wrote. */
export async function waitForFile(app: App, path: string): Promise<TFile> {
  for (let i = 0; i < 100; i++) {
    const file = app.vault.getFileByPath(path)
    if (file) return file
    await sleep(100)
  }
  throw new Error(`Hugo created ${path}, but Obsidian has not picked it up. Look for it in the file explorer.`)
}
