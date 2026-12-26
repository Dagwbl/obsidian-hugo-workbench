import { Platform } from 'obsidian'

/** Hugo and Git only run on a computer, so on a phone or tablet everything around them is left out. */
export const ON_COMPUTER = Platform.isDesktop

interface Node {
  childProcess: typeof import('node:child_process')
  fs: typeof import('node:fs')
  os: typeof import('node:os')
  path: typeof import('node:path')
  process: typeof import('node:process')
}

export type Env = Node['process']['env']

/** Node.js, once loadNode is done. Always empty on a phone, so only use it for what needs a computer. */
export const node = {} as Node

export async function loadNode() {
  if (Platform.isDesktop) {
    node.childProcess = await import('node:child_process')
    node.fs = await import('node:fs')
    node.os = await import('node:os')
    node.path = await import('node:path')
    node.process = await import('node:process')
  }
}
