import { parse as parseToml } from 'smol-toml'
import { parse as parseYaml } from 'yaml'
import type { HugoSite } from '../types'
import { parseHugoConfig } from './cli'

type Data = Record<string, unknown>

/** Hugo ignores the case of its settings. */
function lowerKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(lowerKeys)
  if (typeof value !== 'object' || value === null || value instanceof Date) return value
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key.toLowerCase(), lowerKeys(inner)]))
}

/**
 * The site as its config files describe it, for a phone, where Hugo cannot be asked. Settings that come from themes
 * or other environments are not known. `files` maps names such as hugo.toml or languages.yaml to their text.
 */
export function siteFromConfig(files: Record<string, string>): HugoSite {
  const config: Data = {}
  for (const [file, text] of Object.entries(files)) {
    const [name = '', type] = file.toLowerCase().split('.')
    const data = lowerKeys(type === 'toml' ? parseToml(text) : type === 'json' ? JSON.parse(text) : parseYaml(text)) as Data | null
    // In config/_default, a file such as languages.toml holds the settings of that name.
    Object.assign(config, name === 'hugo' || name === 'config' ? data : { [name]: data })
  }
  const params = config.params as { mainsections?: string[] } | undefined
  const site = parseHugoConfig(JSON.stringify({ ...config, mainsections: config.mainsections ?? params?.mainsections }))
  // Templates are not looked for, so assume that they are there rather than warn for nothing.
  return { ...site, renders: { ...site.renders, links: true, callouts: true } }
}

const CONFIG = /^(hugo|config)\.(toml|ya?ml|json)$/i
const PART = /^(hugo|config|languages|params|module|taxonomies)\.(toml|ya?ml|json)$/i

export interface Files {
  /** Paths of the files and folders directly in a folder; "" is the top. */
  list(folder: string): Promise<{ files: string[]; folders: string[] }>
  read(path: string): Promise<string>
}

/** Finds the site in the vault and reads its settings. Null when the vault holds no config file. Folders are as in the vault. */
export async function readSite(source: Files): Promise<HugoSite | null> {
  const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
  let level = ['']
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = []
    for (const folder of level) {
      const { files, folders } = await source.list(folder)
      const names = folders.map(nameOf)
      let found = files.filter((path) => CONFIG.test(nameOf(path)))
      // Many other tools have a file called config.*, so ask for more proof.
      if (!found.some((path) => /^hugo\./i.test(nameOf(path))) && !['content', 'archetypes', 'themes'].some((name) => names.includes(name))) found = []
      if (names.includes('config')) {
        const { files: parts } = await source.list(`${folder ? `${folder}/` : ''}config/_default`).catch(() => ({ files: [] }))
        if (parts.some((path) => CONFIG.test(nameOf(path)))) found.push(...parts.filter((path) => PART.test(nameOf(path))))
      }
      if (found.length) {
        const texts: Record<string, string> = {}
        for (const path of found) texts[nameOf(path)] = await source.read(path)
        const site = siteFromConfig(texts)
        const inVault = (dir: string) => (folder ? `${folder}/${dir}` : dir)
        return { ...site, contentDir: inVault(site.contentDir), languages: site.languages.map((l) => ({ ...l, contentDir: inVault(l.contentDir) })) }
      }
      // Themes bring example sites of their own.
      next.push(...folders.filter((path) => !/^(\..*|node_modules|themes|exampleSite)$/.test(nameOf(path))).sort())
    }
    level = next
  }
  return null
}
