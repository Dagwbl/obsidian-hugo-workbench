import { basePath, encode, FILE, IMAGE } from './content'
import { parseFrontMatter } from './frontmatter'
import type { HugoSite } from '../types'

export type ResourceKind = 'page' | 'static' | 'vault'

export function resourceKind(path: string, bundle: string | null, staticDir: string | null): ResourceKind | null {
  if (/(^|\/)\./.test(path) || (!IMAGE.test(path) && !FILE.test(path))) return null
  if (bundle && path.startsWith(bundle + '/')) return 'page'
  if (staticDir && path.startsWith(staticDir + '/')) return 'static'
  return 'vault'
}

export function resourceAddress(path: string, bundle: string | null, staticDir: string | null, site: HugoSite) {
  const kind = resourceKind(path, bundle, staticDir)
  if (kind === 'page' && bundle) return encode(path.slice(bundle.length + 1))
  if (kind === 'static' && staticDir) return basePath(site) + '/' + encode(path.slice(staticDir.length + 1))
  throw new Error('Choose a file in the page folder or the site’s static folder.')
}

export async function availablePath(folder: string, name: string, exists: (path: string) => Promise<boolean>) {
  if (!folder || /^[.]/.test(name) || /[\\/\p{Cc}:]/u.test(name) || (!IMAGE.test(name) && !FILE.test(name))) throw new Error('Choose an image or supported attachment with a valid filename.')
  const dot = name.lastIndexOf('.')
  for (let n = 1; ; n++) {
    const path = folder + '/' + (n === 1 ? name : name.slice(0, dot) + '-' + n + name.slice(dot))
    if (!await exists(path)) return path
  }
}

export function resourceMarkdown(address: string, label: string, image: boolean) {
  const text = label.trim().replace(/[\r\n]+/g, ' ').replace(/[\\[\]`*_{}<>]/g, '\\$&')
  return `${image ? '!' : ''}[${text}](${address})`
}

export function checkInsertion(body: string, start: number) {
  const fm = parseFrontMatter(body)
  if (fm.error || start < fm.bodyStart) throw new Error('Place the cursor in the post body, below valid front matter.')
}
