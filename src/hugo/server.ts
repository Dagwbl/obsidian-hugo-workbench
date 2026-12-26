import { node } from '../node'
import type { ServerStatus } from '../types'
import { finalError, hugoErrors, toolEnv } from './cli'

type ChildProcess = import('node:child_process').ChildProcess

const KILL_AFTER_MS = 3000
/** stdout and stderr are separate pipes, so an error can arrive slightly before or after the rebuild it belongs to. */
const SETTLE_MS = 100

const STOPPED: ServerStatus = { state: 'stopped', url: null, error: null }

interface Session {
  cancelled: boolean
  child: ChildProcess | null
  ready: Promise<void>
}

export class HugoServer {
  private current: ServerStatus = STOPPED
  private listeners = new Set<(status: ServerStatus) => void>()
  private session: Session | null = null
  /** Includes processes still shutting down. */
  private children = new Set<ChildProcess>()
  private exited: Promise<void> = Promise.resolve()

  constructor(readonly binary: string, readonly siteRoot: string, readonly extraArgs: string[]) {}

  get status(): ServerStatus { return this.current }

  get pid(): number | null { return this.session?.child?.pid ?? null }

  /** Returns an unsubscribe function. */
  onChange(listener: (status: ServerStatus) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Resolves when serving; rejects with Hugo's message if it exits first. Repeated calls share one process. */
  start(): Promise<void> {
    if (this.session) return this.session.ready
    const session: Session = { cancelled: false, child: null, ready: Promise.resolve() }
    this.session = session
    session.ready = this.exited.then(() => this.launch(session))
    // Callers get the rejection from the promise they hold; this only covers callers that ignore it.
    session.ready.catch(() => {})
    this.update({ state: 'starting', url: null, error: null })
    return session.ready
  }

  async stop(): Promise<void> {
    const child = this.cancel()
    if (child) {
      signal(child, 'SIGTERM')
      const timer = window.setTimeout(() => signal(child, 'SIGKILL'), KILL_AFTER_MS)
      await this.exited
      window.clearTimeout(timer)
    } else {
      await this.exited
    }
    if (!this.session) this.update(STOPPED)
  }

  /** Synchronous kill for plugin unload and app quit. */
  kill(): void {
    this.cancel()
    for (const child of this.children) signal(child, 'SIGKILL')
    this.update(STOPPED)
  }

  private cancel(): ChildProcess | null {
    const session = this.session
    this.session = null
    if (session) session.cancelled = true
    return session?.child ?? null
  }

  private update(next: ServerStatus): void {
    const { state, url, error } = this.current
    if (next.state === state && next.url === url && next.error === error) return
    this.current = next
    for (const listener of [...this.listeners]) listener(next)
  }

  private launch(session: Session): Promise<void> {
    const stopped = () => new Error('The Hugo server was stopped before it was ready.')
    if (session.cancelled) return Promise.reject(stopped())

    let child: import('node:child_process').ChildProcessByStdio<null, import('node:stream').Readable, import('node:stream').Readable>
    try {
      child = node.childProcess.spawn(this.binary, ['server', '-D', '-F', ...this.extraArgs], {
        cwd: this.siteRoot, env: toolEnv(this.binary), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
        // Its own process group, so that a wrapper script and the Hugo it started end together.
        detached: node.process.platform !== 'win32',
      })
    } catch (error) {
      // Some failures, such as a binary for another architecture, are thrown rather than emitted.
      this.session = null
      this.update({ state: 'failed', url: null, error: (error as Error).message })
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    session.child = child
    this.children.add(child)

    return new Promise((resolve, reject) => {
      let markExited = () => {}
      this.exited = new Promise((done) => { markExited = done })

      const log = new RebuildLog((change) => {
        if (session.cancelled) return
        const url = change.url ?? this.current.url
        // Until Hugo serves, an error is only final once it exits.
        if (!url) return
        this.update({ state: 'running', url, error: change.error })
        resolve()
      })
      child.stdout.setEncoding('utf8').on('data', (text: string) => log.stdout(text))
      child.stderr.setEncoding('utf8').on('data', (text: string) => log.stderr(text))

      let ended = false
      const end = (message: string) => {
        if (ended) return
        ended = true
        log.dispose()
        if (session.cancelled) {
          reject(stopped())
          return
        }
        this.session = null
        this.update({ state: 'failed', url: null, error: message })
        reject(new Error(message))
      }
      child.once('error', (error) => {
        // Also emitted when a signal cannot be delivered, with the process still alive.
        if (child.pid !== undefined) return
        this.children.delete(child)
        markExited()
        end(error.message)
      })
      child.once('exit', (code, signal) => {
        this.children.delete(child)
        markExited()
        const finish = () => end(log.failure() || `Hugo exited unexpectedly (${signal ?? `code ${code}`}).`)
        // The last output may still be in the pipe; a helper process could hold it open forever.
        const timer = window.setTimeout(finish, 500)
        child.once('close', () => {
          window.clearTimeout(timer)
          finish()
        })
      })
    })
  }
}

function signal(child: ChildProcess, name: 'SIGTERM' | 'SIGKILL'): void {
  if (node.process.platform !== 'win32' && child.pid !== undefined) {
    try {
      node.process.kill(-child.pid, name)
      return
    } catch { /* The group is gone; fall through. */ }
  }
  child.kill(name)
}

interface Change { url?: string; error: string | null }

/** Turns the server's output into its URL and the errors of the latest rebuild. */
class RebuildLog {
  private partialLine = ''
  private tail = ''
  private errors: { at: number; text: string }[] = []
  private rebuildStarted = 0
  private urlSeen = false
  private settling: number | null = null

  constructor(private readonly report: (change: Change) => void) {}

  stdout(text: string): void {
    const lines = (this.partialLine + text).split(/\r?\n/)
    this.partialLine = lines.pop() ?? ''
    for (const line of lines) this.line(line)
    this.tail = (this.tail + text).slice(-20_000)
  }

  stderr(text: string): void {
    this.errors.push({ at: Date.now(), text })
    this.report({ error: this.message() })
  }

  /** Why the process ended: its errors, or else whatever it wrote to stderr. */
  failure(): string {
    return this.message() ?? (this.errors.map((entry) => entry.text).join('').trim() || finalError(this.tail))
  }

  dispose(): void {
    if (this.settling !== null) window.clearTimeout(this.settling)
    this.settling = null
  }

  private message(): string | null {
    return hugoErrors(this.errors.map((entry) => entry.text).join('')) || null
  }

  private line(line: string): void {
    // Static file syncs also say "rebuilding" but build nothing, so they do not count.
    if (/^Change (of config file )?detected, rebuilding/.test(line)) {
      if (this.settling) this.settle()
      this.rebuildStarted = Date.now()
      this.urlSeen = false
      return
    }
    const url = /^Web Server is available at (\S+)/.exec(line)?.[1]
    if (url && !this.urlSeen) {
      // One line per language when each has its own domain; the first is the default.
      this.urlSeen = true
      this.report({ url: url.startsWith('//') ? `http:${url}` : url, error: this.message() })
    } else if (/^(Total|Rebuilt) in \d/.test(line)) {
      this.dispose()
      this.settling = window.setTimeout(() => this.settle(), SETTLE_MS)
    }
  }

  private settle(): void {
    this.dispose()
    this.errors = this.errors.filter((entry) => entry.at >= this.rebuildStarted - SETTLE_MS)
    this.report({ error: this.message() })
  }
}
