import type { HugoSite, PageEntry } from '../types'
import { contentRelative } from './pages'

export interface Rename { from: string; to: string }

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** What to rename to bring every version of a page into `folder`. A page with a folder of its own moves with that folder. */
export function planMove(versions: PageEntry[], folder: string, site: HugoSite): Rename[] {
  const renames = new Map<string, string>()
  for (const { path, bundle } of versions) {
    const from = bundle ?? path
    const relative = contentRelative(path, site)
    const contentDir = path.slice(0, path.length - relative.length)
    const to = `${contentDir}${folder ? `${folder}/` : ''}${nameOf(from)}`
    if (from !== to) renames.set(from, to)
  }
  return [...renames].map(([from, to]) => ({ from, to }))
}

/** What to rename to give a page a folder of its own: a.fr.md becomes a/index.fr.md. */
export function planBundle(versions: PageEntry[]): Rename[] {
  return versions.filter((p) => p.bundle === null).map(({ path, pathKey }) => {
    const name = nameOf(pathKey)
    const folder = parentOf(path)
    return { from: path, to: `${folder ? `${folder}/` : ''}${name}/index${nameOf(path).slice(name.length)}` }
  })
}

/** Why the page cannot get a folder, or null. Other pages already in that folder would stop being pages. */
export function bundleProblem(versions: PageEntry[], all: PageEntry[]): string | null {
  const renames = planBundle(versions)
  if (!renames.length) return 'It already has a folder of its own.'
  const inside = all.find((p) => renames.some(({ to }) => p.path.startsWith(`${parentOf(to)}/`)))
  return inside ? `${parentOf(inside.path)} already holds other pages, such as ${inside.path}.` : null
}

/** Where a path ends up once the renames are done. */
export function renamed(path: string, renames: Rename[]): string {
  const hit = renames.find(({ from }) => path === from || path.startsWith(`${from}/`))
  return hit ? hit.to + path.slice(hit.from.length) : path
}

/** Names a page by its place, whatever its language and whether or not it has a folder of its own. */
const placeOf = (page: PageEntry, folder: string) => [folder, nameOf(page.bundle ?? page.pathKey)].filter(Boolean).join('/')

/** Why the page cannot go to `folder`, or null. `all` is every page of the site. */
export function moveProblem(versions: PageEntry[], folder: string, all: PageEntry[]): string | null {
  const own = new Set(versions.map((p) => p.path))
  const others = all.filter((p) => !own.has(p.path) && p.kind === 'page')
  const shared = others.find((p) => p.bundle && versions.some((v) => v.bundle === p.bundle))
  if (shared) return `${shared.path} shares this bundle but belongs to another translation group. Check its translation key first.`
  const post = [...others, ...versions].find((p) => p.bundle !== null && `${folder}/`.startsWith(`${placeOf(p, p.folder)}/`))
  if (post) return `${folder} belongs to the post "${post.title}", so it cannot hold other posts.`
  const places = new Set(versions.map((p) => placeOf(p, folder)))
  const twin = others.find((p) => places.has(placeOf(p, p.folder)))
  return twin ? `${twin.path} already uses this name there.` : null
}

function pathOf(url: string): string {
  const { pathname } = new URL(url, 'http://localhost')
  return pathname.split('/').map((part) => { try { return decodeURIComponent(part) } catch { return part } }).join('/')
}

const same = (a: string, b: string) => a.replace(/\/(index\.html)?$/, '') === b.replace(/\/(index\.html)?$/, '')

/** Hugo resolves relative aliases from the folder above the page. */
const baseOf = (path: string) => parentOf(path.replace(/\/$/, '')).split('/').filter(Boolean)

function resolveFrom(base: string[], alias: string): string {
  const parts = [...base]
  for (const part of alias.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return `/${parts.join('/')}${alias.endsWith('/') ? '/' : ''}`
}

function relativeTo(base: string[], path: string): string {
  const parts = path.split('/').filter(Boolean)
  let shared = 0
  while (shared < base.length && shared < parts.length - 1 && base[shared] === parts[shared]) shared++
  return '../'.repeat(base.length - shared) + parts.slice(shared).join('/') + (path.endsWith('/') ? '/' : '')
}

/**
 * The aliases a page needs after its address changed. They are relative, because Hugo 0.155 changed what "/x" means
 * on sites with several languages. Relative ones already there are adjusted, and any that name the new address are
 * dropped: they would replace the page with a redirect to itself.
 */
export function aliasesAfterMove(aliases: string[], oldUrl: string, newUrl: string, redirect: boolean, site: HugoSite): string[] {
  const from = pathOf(oldUrl)
  const to = pathOf(newUrl)
  if (same(from, to)) return aliases
  const [oldBase, newBase] = [baseOf(from), baseOf(to)]
  const root = pathOf(site.baseUrl || '/').replace(/\/$/, '')
  const roots = [root, '', ...site.languages.map((l) => `${root}/${l.key}`)]

  const kept = aliases.flatMap((alias) => {
    if (/^[a-z][a-z\d+.-]*:/i.test(alias)) return [alias]
    if (alias.startsWith('/')) return roots.some((r) => same(r + alias, to)) ? [] : [alias]
    const target = resolveFrom(oldBase, alias)
    return same(target, to) ? [] : [relativeTo(newBase, target)]
  })
  return [...new Set(redirect ? [...kept, relativeTo(newBase, from)] : kept)]
}

const urlPath = (folder: string) => folder.toLowerCase().replace(/\s+/g, '-')

/** Best guess at the address after a move, to show beforehand. Null when the address does not seem to follow the folder. */
export function expectedUrl(url: string, oldFolder: string, newFolder: string): string | null {
  const path = pathOf(url)
  const tail = /[^/]+\/?$/.exec(path)?.[0]
  if (!tail) return null
  const head = path.slice(0, path.length - tail.length)
  const swap = (from: string, to: string) => {
    const end = from ? `/${from}/` : '/'
    return head.toLowerCase().endsWith(end) ? `${head.slice(0, head.length - end.length)}/${to ? `${to}/` : ''}${tail}` : null
  }
  const [oldTop = '', newTop = ''] = [oldFolder, newFolder].map((f) => urlPath(f).split('/')[0])
  const next = swap(urlPath(oldFolder), urlPath(newFolder)) ?? (oldTop ? swap(oldTop, newTop) : null)
  if (next === null || next === path) return null
  return /^https?:/i.test(url) ? new URL(url).origin + next : next
}
