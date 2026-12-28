import { node } from '../node'
import type { HugoSite } from '../types'

/** Translates between paths in the vault and paths in the site, which may sit inside or around each other. */
export class SitePaths {
  constructor(readonly vaultRoot: string, readonly siteRoot: string) {}

  /** Log messages may use either absolute or site-relative filenames. */
  diagnosticPath(file: string): string | null {
    const absolute = node.path.resolve(this.siteRoot, file)
    if (within(this.siteRoot, absolute) === null) return null
    return within(this.vaultRoot, absolute)?.normalize('NFC') ?? null
  }

  /** Null when the file is not in the vault. The vault itself is "". */
  toVault(sitePath: string): string | null { return within(this.vaultRoot, node.path.join(this.siteRoot, sitePath)) }

  /** Null when the file is not in the site. */
  toSite(vaultPath: string): string | null { return within(this.siteRoot, node.path.join(this.vaultRoot, vaultPath)) }

  /** The site with its content folders given as vault paths. Languages kept outside the vault are left out. */
  siteInVault(site: HugoSite): HugoSite {
    const languages = site.languages.flatMap((language) => {
      const contentDir = this.toVault(language.contentDir)
      return contentDir === null ? [] : [{ ...language, contentDir }]
    })
    const [first] = languages
    if (!first) throw new Error(`The site's content folder, ${node.path.join(this.siteRoot, site.contentDir)}, is not in this vault. Open that folder, or one above it, as the vault.`)
    return { ...site, contentDir: this.toVault(site.contentDir) ?? first.contentDir, languages }
  }
}

function within(root: string, path: string): string | null {
  const rel = node.path.relative(root, path)
  if (rel === '..' || rel.startsWith(`..${node.path.sep}`) || node.path.isAbsolute(rel)) return null
  return rel.split(node.path.sep).join('/')
}

const EXTENSIONS = ['toml', 'yaml', 'yml', 'json']
const exists = (path: string) => node.fs.promises.access(path).then(() => true, () => false)
const isFolder = (path: string) => node.fs.promises.stat(path).then((s) => s.isDirectory(), () => false)
const any = async (checks: Promise<boolean>[]) => (await Promise.all(checks)).includes(true)

async function isSite(folder: string): Promise<boolean> {
  if (await any(EXTENSIONS.map((ext) => exists(node.path.join(folder, `hugo.${ext}`))))) return true
  if (await any(EXTENSIONS.flatMap((ext) => ['hugo', 'config'].map((name) => exists(node.path.join(folder, 'config/_default', `${name}.${ext}`)))))) return true
  // Many other tools have a file called config.*, so ask for more proof.
  return await any(EXTENSIONS.map((ext) => exists(node.path.join(folder, `config.${ext}`))))
    && await any(['content', 'archetypes', 'themes'].map((name) => isFolder(node.path.join(folder, name))))
}

async function subfolders(folder: string): Promise<string[]> {
  const entries = await node.fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [])
  // Themes bring example sites of their own.
  return entries.filter((e) => e.isDirectory() && !/^(\..*|node_modules|themes|exampleSite)$/.test(e.name)).map((e) => node.path.join(folder, e.name)).sort()
}

/** The configured folder, else the vault, a folder around it, or one up to two levels inside it. Rejects with advice. */
export async function findSite(vaultRoot: string, configured: string): Promise<string> {
  const wanted = configured.trim().replace(/^~(?=$|[\\/])/, () => node.os.homedir())
  if (wanted) {
    const folder = node.path.resolve(vaultRoot, wanted)
    if (await isSite(folder)) return folder
    throw new Error(`There is no Hugo config file in ${folder}. Correct the site folder in the settings, or clear it to search automatically.`)
  }
  for (let folder = node.path.resolve(vaultRoot); ; folder = node.path.dirname(folder)) {
    if (await isSite(folder)) return folder
    if (folder === node.os.homedir() || folder === node.path.dirname(folder)) break
  }
  let level = [node.path.resolve(vaultRoot)]
  for (let depth = 0; depth < 2; depth++) {
    level = (await Promise.all(level.map(subfolders))).flat()
    const sites: string[] = []
    for (const folder of level) if (await isSite(folder)) sites.push(folder)
    if (sites.length === 1) return sites[0]!
    if (sites.length) throw new Error(`This vault has more than one Hugo site: ${sites.map((s) => within(vaultRoot, s)).join(', ')}. Choose one as the site folder in the settings.`)
  }
  throw new Error('No Hugo site was found in or around this vault. Set the site folder in the settings.')
}
