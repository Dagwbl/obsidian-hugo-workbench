import { node } from '../node'

/** A site or theme directory and its place in Hugo's virtual filesystem. */
export interface Mount { folder: string; target: string; from: 'site' | 'theme'; module?: string }

/** Hugo emits one JSON object per module, with the project first. */
export function parseMounts(output: string): Mount[] {
  const modules = output.slice(output.search(/^\{/m)).split(/^\}\s*$/m).filter((part) => part.trim()).map((part) => JSON.parse(`${part}}`) as { path?: string; dir?: string; mounts?: { source?: string; target?: string }[] | null })
  return modules.flatMap(({ path, dir, mounts }, i) => (mounts ?? []).flatMap(({ source, target }) => {
    if (!dir || !source || !target) return []
    const name = target.replaceAll('\\', '/').replace(/\/+$/, '')
    if (!/^(?:layouts|static|assets|content)(?:\/|$)/.test(name)) return []
    return [{ folder: node.path.resolve(dir, source).replaceAll('\\', '/'), target: name, ...(i ? { from: 'theme' as const, module: path } : { from: 'site' as const }) }]
  }))
}

/** Only look up files below the mounted prefix. An address is decoded before it reaches here. */
export async function mountedFile(mounts: Mount[], address: string, tree: 'assets' | 'static' | 'published'): Promise<boolean> {
  if (!address || /[\\\0:]/.test(address) || address.split('/').some((part) => !part || part === '..' || part === '.')) return false
  for (const { folder, target } of mounts) {
    const [root, ...parts] = target.split('/')
    if (tree === 'published' ? root !== 'static' && root !== 'content' : root !== tree) continue
    const prefix = parts.join('/')
    if (prefix && address !== prefix && !address.startsWith(prefix + '/')) continue
    const relative = prefix ? address.slice(prefix.length + 1) : address
    if (await node.fs.promises.stat(node.path.join(folder, relative)).then((stat) => stat.isFile(), () => false)) return true
  }
  return false
}
