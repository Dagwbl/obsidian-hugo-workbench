import type { HugoSite, PageEntry } from '../types'
import { inFolder } from './pages'

export interface Collection {
  /** Below the content folder, e.g. "posts/note". */
  folder: string
  title: string
  /** Its _index file in the wanted language, else in the default one, else any. */
  page: PageEntry | null
  /** Pages in it, including those deeper down. */
  count: number
  /** Hugo gives it no page of its own, although its neighbours have one. */
  missingPage: boolean
  children: Collection[]
}

/** Separates posts from the pages of their folders. Markdown files beside an index file are part of that post, not posts. */
export function splitContent(all: PageEntry[]): { pages: PageEntry[]; collections: PageEntry[] } {
  const bundles = new Set(all.flatMap((p) => p.bundle ?? []))
  const isPart = (page: PageEntry) => {
    let dir = page.bundle ?? page.path
    while (dir.includes('/')) {
      dir = dir.slice(0, dir.lastIndexOf('/'))
      if (bundles.has(dir)) return true
    }
    return false
  }
  const own = bundles.size ? all.filter((p) => !isPart(p)) : all
  return { pages: own.filter((p) => p.kind === 'page'), collections: own.filter((p) => p.kind === 'collection') }
}

/** The page that stands for a folder: in `language` if there is one, else in the default language. */
export function collectionPage(versions: PageEntry[], language: string, site: HugoSite): PageEntry | null {
  return [language, site.defaultLanguage].flatMap((key) => versions.find((p) => p.language === key) ?? [])[0] ?? versions[0] ?? null
}

/** Folders as a tree, in Hugo's own order: by weight, then by title. */
export function buildCollections(pages: PageEntry[], collections: PageEntry[], language: string, site: HugoSite): Collection[] {
  const versions = new Map<string, PageEntry[]>()
  for (const page of collections) versions.set(page.folder, [...versions.get(page.folder) ?? [], page])
  const counts = new Map<string, number>()
  const add = (folder: string, count: number) => {
    for (let at = folder; at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) counts.set(at, (counts.get(at) ?? 0) + count)
  }
  for (const { folder } of pages) add(folder, 1)
  for (const { folder } of collections) add(folder, 0)

  const nodes = new Map<string, Collection>()
  for (const [folder, count] of counts) {
    const page = collectionPage(versions.get(folder) ?? [], language, site)
    nodes.set(folder, { folder, title: page?.title ?? folder.slice(folder.lastIndexOf('/') + 1), page, count, missingPage: false, children: [] })
  }
  const roots: Collection[] = []
  for (const node of nodes.values()) {
    const parent = nodes.get(node.folder.slice(0, Math.max(0, node.folder.lastIndexOf('/'))))
    ;(parent?.children ?? roots).push(node)
  }

  const collator = new Intl.Collator(undefined, { numeric: true })
  // Infinity - Infinity is NaN, which also falls through to the title.
  const compare = (a: Collection, b: Collection) =>
    (a.page?.weight || Infinity) - (b.page?.weight || Infinity) || collator.compare(a.title, b.title)
  const isMain = (node: Collection) => !!site.mainSections?.some((s) => inFolder(node, s))
  for (const { children } of nodes.values()) {
    children.sort(compare)
    // When none of them has a page, such as folders per month, that is most likely on purpose.
    const some = children.some((c) => c.page)
    for (const child of children) child.missingPage = !child.page && (some || isMain(child))
  }
  // Hugo gives folders at the top a page by itself.
  return roots.sort(compare)
}

/** The tree in display order, for a plain list. */
export function flatten(tree: Collection[], depth = 0): { collection: Collection; depth: number }[] {
  return tree.flatMap((collection) => [{ collection, depth }, ...flatten(collection.children, depth + 1)])
}

/** The part of the tree that leads to what matches `text`, by title or folder name, and the folders to open to see it. */
export function findCollections(tree: Collection[], text: string): { tree: Collection[]; open: string[] } {
  const wanted = text.trim().toLowerCase()
  const open: string[] = []
  const search = (nodes: Collection[]): Collection[] => nodes.flatMap((node) => {
    const below = search(node.children)
    if (below.length) {
      open.push(node.folder)
      return [{ ...node, children: below }]
    }
    // Something found by its own name keeps what is in it.
    const name = node.folder.slice(node.folder.lastIndexOf('/') + 1)
    return [node.title, name].some((value) => value.toLowerCase().includes(wanted)) ? [node] : []
  })
  return { tree: search(tree), open }
}

export interface Weighed {
  folder: string
  /** The weight in every language it has a page in; 0 is none. */
  weights: number[]
}

/**
 * The weights to write so that `moved` comes right before `before`, or last when that is null. `siblings` are in the order
 * they have now. Changes as few as it can: only the moved one if there is room, and never those behind it that have none.
 */
export function planOrder(siblings: Weighed[], moved: string, before: string | null): { folder: string; weight: number }[] {
  const item = siblings.find((s) => s.folder === moved)
  if (!item || before === moved) return []
  const order = siblings.filter((s) => s !== item)
  const found = order.findIndex((s) => s.folder === before)
  const at = found < 0 ? order.length : found
  order.splice(at, 0, item)
  if (order.every((s, i) => s === siblings[i])) return []

  // Languages that disagree have no common order to fit into.
  const weights = order.map((s) => (new Set(s.weights).size === 1 ? s.weights[0]! : NaN))
  const [above, below] = [weights.slice(0, at), weights.slice(at + 1)]
  if (above.every(Boolean) && !below.some(Number.isNaN)) {
    const low = above.at(-1) ?? -Infinity
    const high = below[0] || Infinity
    // Below zero only where the others are too.
    const from = low > -Infinity ? low : high > 0 ? 0 : high - 20
    const weight = high === Infinity ? from + 10 : Math.floor((from + high) / 2)
    if (weight !== 0 && weight > low && weight < high) return [{ folder: moved, weight }]
  }
  const last = Math.max(at, weights.findLastIndex((w) => w !== 0))
  return order.slice(0, last + 1).map(({ folder }, i) => ({ folder, weight: (i + 1) * 10 }))
    .filter(({ weight }, i) => weights[i] !== weight)
}
