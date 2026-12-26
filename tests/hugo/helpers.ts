import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { onTestFinished } from 'vitest'
import type { HugoServer } from '../../src/hugo/server'
import type { ServerStatus } from '../../src/types'

/** A folder removed when the current test ends. */
export async function tempDir(files: Record<string, string> = {}): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hugo-workbench-')))
  onTestFinished(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  for (const [path, text] of Object.entries(files)) await write(join(dir, path), text)
  return dir
}

export async function write(path: string, text: string, mode = 0o644): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text, { mode })
}

/** An executable Node script standing in for Hugo. */
export async function fakeHugo(script: string): Promise<string> {
  const path = join(await tempDir(), 'hugo')
  await write(path, `#!${process.execPath}\n${script}`, 0o755)
  return path
}

export function until(server: HugoServer, test: (status: ServerStatus) => boolean, ms = 8000): Promise<ServerStatus> {
  if (test(server.status)) return Promise.resolve(server.status)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off()
      reject(new Error(`Timed out, last status: ${JSON.stringify(server.status)}`))
    }, ms)
    const off = server.onChange((status) => {
      if (!test(status)) return
      clearTimeout(timer)
      off()
      resolve(status)
    })
  })
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
