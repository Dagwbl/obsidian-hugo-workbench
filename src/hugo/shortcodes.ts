import { readShortcode, shortcodeName } from '../core/shortcodes'
import type { Shortcode } from '../core/shortcodes'
import { node } from '../node'
import type { Files } from './config-file'

/** A folder with templates, and where Hugo mounts it. */
export interface TemplateFolder { folder: string; target: string; from: 'site' | 'theme'; module?: string }

/** For folders that may be outside the vault. */
export const diskFiles: Files = {
  async list(folder) {
    const entries = await node.fs.promises.readdir(folder, { withFileTypes: true })
    const paths = (keep: (path: string) => boolean) => entries.map((entry) => `${folder}/${entry.name}`).filter(keep)
    const folders = new Set<string>()
    // Follows links, which themes under development often are.
    for (const path of paths(() => true)) if (await node.fs.promises.stat(path).then((s) => s.isDirectory(), () => false)) folders.add(path)
    return { files: paths((path) => !folders.has(path)), folders: [...folders] }
  },
  read: (path) => node.fs.promises.readFile(path, 'utf8'),
}

/** Reads the output of "hugo config mounts": one JSON object after the other, the site first and then its themes. */
export function parseMounts(output: string): TemplateFolder[] {
  const modules = output.slice(output.search(/^\{/m)).split(/^\}\s*$/m).filter((part) => part.trim()).map((part) => JSON.parse(`${part}}`) as { path?: string; dir?: string; mounts?: { source?: string; target?: string }[] | null })
  return modules.flatMap(({ path, dir, mounts }, i) => (mounts ?? []).flatMap(({ source, target }) => {
    if (!dir || !source || !target || !/^layouts(?:\/|$)/.test(target.replaceAll('\\', '/'))) return []
    return [{ folder: node.path.resolve(dir, source).replaceAll('\\', '/'), target: target.replaceAll('\\', '/'), ...(i ? { from: 'theme' as const, module: path } : { from: 'site' as const }) }]
  }))
}

/** The shortcodes in these folders. The folder was called "shortcodes" until Hugo 0.146, which reads both. */
export async function findShortcodes(source: Files, folders: TemplateFolder[]): Promise<Shortcode[]> {
  const found: Shortcode[] = []
  const seen = new Set<string>()
  const add = async (folder: string, inside: string, { from, module }: TemplateFolder, depth = 0) => {
    const { files, folders: deeper } = await source.list(folder).catch(() => ({ files: [], folders: [] }))
    for (const path of files.sort()) {
      const name = shortcodeName(inside + path.slice(path.lastIndexOf('/') + 1))
      if (!name || seen.has(name)) continue
      seen.add(name)
      found.push({ ...readShortcode(name, from, await source.read(path).catch(() => '')), ...(module ? { module } : {}) })
    }
    if (depth < 4) for (const path of deeper) await add(path, `${inside}${path.slice(path.lastIndexOf('/') + 1)}/`, { folder, target: '', from, module }, depth + 1)
  }
  for (const place of folders) {
    const { folder, target } = place
    const below = /^layouts\/_?shortcodes(?:\/(.+))?$/.exec(target)
    if (below) await add(folder, below[1] ? `${below[1]}/` : '', place)
    else if (target === 'layouts') for (const name of ['_shortcodes', 'shortcodes']) await add(`${folder}/${name}`, '', place)
  }
  return found
}
