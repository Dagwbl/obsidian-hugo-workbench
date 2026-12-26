import type { HugoListRow, HugoSite } from '../types'
/** Configured path if set, else the first hugo found on PATH or in the usual install folders. Null if none. */
export async function findHugo(_configured: string): Promise<string | null> { throw new Error('todo') }
export class HugoCli {
  constructor(readonly binary: string, readonly siteRoot: string) {}
  async version(): Promise<string> { throw new Error('todo') }
  async site(): Promise<HugoSite> { throw new Error('todo') }
  async list(): Promise<HugoListRow[]> { throw new Error('todo') }
  /** `path` is vault-relative and includes the content dir. Rejects with Hugo's own message; never overwrites. */
  async newContent(_path: string): Promise<void> { throw new Error('todo') }
}
export function parseHugoList(_csv: string): HugoListRow[] { throw new Error('todo') }
export function parseHugoConfig(_json: string): HugoSite { throw new Error('todo') }
/** Moves a permalink from the site's base URL to the running server's. */
export function previewUrl(_permalink: string, _baseUrl: string, _serverUrl: string): string { throw new Error('todo') }
