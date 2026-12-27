import { TFolder } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import { ON_COMPUTER } from '../node'
import { EXPLORER_MENU } from './hidden-files'
import { MoveCollectionModal } from './move-collection'
import { NewPostModal } from './new-post'
import { cleanDir } from './util'

/** Adds what a folder of the site can do to its menu in the file explorer. Call once the workspace is ready. */
export function addExplorerMenu(plugin: HugoWorkbenchPlugin) {
  const { app, store } = plugin
  plugin.registerEvent(app.workspace.on('file-menu', (menu, file, source) => {
    if (source !== EXPLORER_MENU || !(file instanceof TFolder) || !store.ready) return
    const place = collectionOf(plugin, file.path)
    if (!place) return
    const { folder, language } = place
    menu.addItem((item) => item.setTitle('New post here').setIcon('square-pen').setSection('action-primary').onClick(() => new NewPostModal(plugin, { folder, language }).open()))
    // Obsidian's own rename leaves the old addresses dead. Redirects need Hugo.
    if (ON_COMPUTER) menu.addItem((item) => item.setTitle('Rename or move with redirects…').setIcon('folder-input').setSection('action').onClick(() => new MoveCollectionModal(plugin, folder).open()))
  }))
}

/** The collection a vault folder stands for, or null. The folder of a post is not one, and neither is the content folder itself. */
function collectionOf({ store }: HugoWorkbenchPlugin, path: string): { folder: string; language: string } | null {
  const { site, content } = store
  // The innermost one, because the content folder of a language can be inside another.
  const dirs = [...new Set([site.contentDir, ...site.languages.map((l) => l.contentDir)].map(cleanDir))].sort((a, b) => b.length - a.length)
  if (dirs.includes(path)) return null
  const dir = dirs.find((d) => !d || path.startsWith(`${d}/`))
  if (dir === undefined || content.pages.some(({ bundle }) => bundle !== null && (path === bundle || path.startsWith(`${bundle}/`)))) return null
  const owners = site.languages.filter((l) => cleanDir(l.contentDir) === dir)
  return { folder: dir ? path.slice(dir.length + 1) : path, language: dirs.length > 1 && owners.length === 1 ? owners[0]!.key : '' }
}
