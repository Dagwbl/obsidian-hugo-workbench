import type { ServerStatus } from '../types'
export class HugoServer {
  constructor(readonly binary: string, readonly siteRoot: string, readonly extraArgs: string[]) {}
  get status(): ServerStatus { throw new Error('todo') }
  /** Returns an unsubscribe function. */
  onChange(_listener: (status: ServerStatus) => void): () => void { throw new Error('todo') }
  /** Resolves when serving; rejects with Hugo's message if it exits first. Repeated calls share one process. */
  start(): Promise<void> { throw new Error('todo') }
  stop(): Promise<void> { throw new Error('todo') }
  /** Synchronous kill for plugin unload and app quit. */
  kill(): void { throw new Error('todo') }
}
