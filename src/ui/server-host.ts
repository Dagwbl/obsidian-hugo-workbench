import { Notice } from 'obsidian'
import { HugoServer } from '../hugo/server'
import type HugoWorkbenchPlugin from '../main'
import type { ServerStatus } from '../types'
import { DEFAULT_SERVER_ARGS } from './settings'
import { messageOf, splitArgs } from './util'

const STOPPED: ServerStatus = { state: 'stopped', url: null, error: null }

/** Owns the one Hugo server, replacing it when the settings have changed. */
export class ServerHost {
  private server: HugoServer | null = null
  private unsubscribe: (() => void) | null = null
  private readonly listeners = new Set<() => void>()
  private closed = false
  /** A failure before Hugo could be run at all. */
  private failure: string | null = null

  constructor(private readonly plugin: HugoWorkbenchPlugin) {}

  get status(): ServerStatus {
    if (this.failure) return { state: 'failed', url: null, error: this.failure }
    return this.server?.status ?? STOPPED
  }

  get active(): boolean { return this.status.state === 'starting' || this.status.state === 'running' }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async start() {
    if (this.closed || this.active) return
    this.failure = null
    try {
      await this.prepare().start()
    } catch (e) {
      // Stopping a server that is still starting also rejects, but is not a failure.
      if (!this.closed && this.status.state === 'failed') new Notice(`The Hugo server could not start. ${messageOf(e)}`)
    }
  }

  async stop() {
    await this.server?.stop()
  }

  toggle() { return this.active ? this.stop() : this.start() }

  kill() { this.server?.kill() }

  close() {
    this.closed = true
    this.unsubscribe?.()
    this.listeners.clear()
    this.kill()
  }

  private prepare(): HugoServer {
    const { store, settings } = this.plugin
    if (!store.cli) {
      this.failure = store.problem ?? 'Still looking for Hugo. Try again in a moment.'
      this.emit()
      throw new Error(this.failure)
    }
    const args = splitArgs(settings.serverArgs.trim() || DEFAULT_SERVER_ARGS)
    const { binary, siteRoot } = store.cli
    const { server } = this
    if (server && server.binary === binary && JSON.stringify(server.extraArgs) === JSON.stringify(args)) return server
    this.unsubscribe?.()
    server?.kill()
    this.server = new HugoServer(binary, siteRoot, args)
    this.unsubscribe = this.server.onChange(() => this.emit())
    return this.server
  }

  private emit() { for (const listener of [...this.listeners]) listener() }
}
