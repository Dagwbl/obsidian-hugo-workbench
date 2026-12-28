import { node } from '../node'
import { findProgram, toolEnv } from '../hugo/cli'

export interface Change {
  /** Relative to the site root. */
  path: string
  kind: 'new' | 'changed' | 'deleted'
}

export interface RepoStatus {
  head: string
  branch: string
  /** For example "origin/main". */
  upstream: string
  changes: Change[]
  /** Subjects of commits that are not on the remote yet, newest first. */
  unpushed: string[]
  /** Build page of the host, when it is known. */
  buildsUrl: string | null
}

export interface ReviewState {
  branch: string
  files: Map<string, string>
}

/** Changes to unticked workspace files (e.g. pane layout) do not affect the site build. */
export function reviewKey(state: ReviewState, paths: string[]) {
  const selected = new Set(paths)
  const files = [...state.files].filter(([path]) => selected.has(path) || !/(^|\/)\.obsidian\//.test(path))
  return JSON.stringify([state.branch, paths, files])
}

export type PublishStep = 'commit' | 'sync' | 'push'

/** Pushing failed after the commit was made, so the work is safe but not online. */
export class NotPushedError extends Error {}

interface Upstream { remote: string; ref: string }

export class Git {
  private constructor(private readonly binary: string, private readonly top: string, private readonly prefix: string) {}

  static async open(siteRoot: string): Promise<Git> {
    const binary = await findProgram('git')
    if (!binary) throw new Error('Git was not found. Install Git to publish.')
    const ask = (...args: string[]) => run(binary, siteRoot, ['rev-parse', ...args]).then((out) => out.replace(/\r?\n$/, ''))
    let top: string
    try { top = await ask('--show-toplevel') } catch (e) {
      throw /not a git repository/i.test(String(e)) ? new Error('This site is not in a Git repository, so there is nowhere to publish it from.') : e
    }
    return new Git(binary, top, await ask('--show-prefix'))
  }

  async status(): Promise<RepoStatus> {
    const out = await this.git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames'])
    const { branch, upstream, changes, unmerged } = parseStatus(out)
    if (!branch) throw new Error('No branch is checked out. Switch to the branch your site is published from.')
    if (unmerged || await this.succeeds(['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) {
      throw new Error('A merge is in progress. Finish or cancel it before publishing.')
    }
    if (!upstream) throw new Error(`The branch "${branch}" is not connected to a remote. Push it once with "git push -u" to choose where it goes.`)
    const { remote } = await this.upstream(branch)
    const tracked = await this.succeeds(['rev-parse', '-q', '--verify', '@{upstream}'])
    const log = await this.git(['log', '--format=%s', tracked ? '@{upstream}..HEAD' : 'HEAD'])
    return {
      head: /(?:^|\0)# branch\.oid ([^\0]+)/.exec(out)?.[1] ?? '',
      branch,
      upstream,
      changes: changes.filter(({ path }) => path.startsWith(this.prefix)).map((c) => ({ ...c, path: c.path.slice(this.prefix.length) })),
      unpushed: log.split('\n').filter(Boolean),
      buildsUrl: buildsUrl(await this.git(['remote', 'get-url', remote]).catch(() => '')),
    }
  }

  /** Status alone cannot distinguish two edits to an already changed file. */
  async reviewState(status: RepoStatus): Promise<ReviewState> {
    const stamps = await Promise.all(status.changes.map(async ({ path, kind }) => {
      const stat = await node.fs.promises.lstat(node.path.join(this.top, this.prefix, path), { bigint: true })
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null
          throw error
        })
      return [path, [kind, stat?.size, stat?.mtimeNs, stat?.ctimeNs, stat?.ino].join('/')] as const
    }))
    return { branch: JSON.stringify([status.branch, status.head, status.upstream, status.unpushed]), files: new Map(stamps) }
  }

  /** Commits exactly these paths, brings in what is new on the remote, and pushes the current branch. */
  async publish(paths: string[], message: string, onStep: (step: PublishStep) => void = () => {}, review?: { state: string; signal: AbortSignal }): Promise<void> {
    const status = await this.status()
    const { branch } = status
    const { remote, ref } = await this.upstream(branch)
    if (review) {
      if (reviewKey(await this.reviewState(status), paths) !== review.state) {
        throw new Error('The files or branch changed after review. Check the selection and review again.')
      }
      review.signal.throwIfAborted()
    }
    if (paths.length) {
      onStep('commit')
      const list = paths.map((path) => `${this.prefix}${path}\0`).join('')
      const fromStdin = ['--pathspec-from-file=-', '--pathspec-file-nul']
      await this.git(['add', '--all', ...fromStdin], list)
      // "--only" leaves anything else that was already staged out of this commit.
      await this.git(['commit', '--only', '--quiet', '-m', message, ...fromStdin], list)
    }
    try {
      onStep('sync')
      await this.git(['fetch', '--quiet', remote])
      if (Number(await this.git(['rev-list', '--count', 'HEAD..@{upstream}'])) > 0) await this.merge()
      onStep('push')
      await this.git(['push', '--quiet', remote, `HEAD:${ref}`])
    } catch (e) {
      throw new NotPushedError(e instanceof Error ? e.message : String(e))
    }
  }

  private async merge() {
    try {
      await this.git(['merge', '--no-edit', '--quiet', '@{upstream}'])
    } catch (e) {
      if (!await this.succeeds(['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) throw e
      const files = (await this.git(['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean)
      await this.git(['merge', '--abort'])
      throw new Error(`The remote has different changes to ${files.join(', ')}. Your files are as they were. Merge the two versions with Git, then publish again.`)
    }
  }

  private async upstream(branch: string): Promise<Upstream> {
    const get = async (key: string) => (await this.git(['config', '--get', `branch.${branch}.${key}`])).trim()
    return { remote: await get('remote'), ref: await get('merge') }
  }

  private git(args: string[], input?: string) { return run(this.binary, this.top, ['--literal-pathspecs', ...args], input) }

  private succeeds(args: string[]) { return this.git(args).then(() => true, () => false) }
}

function run(binary: string, cwd: string, args: string[], input = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = {
      ...toolEnv(binary),
      LC_ALL: 'C',
      // There is no terminal to answer in, so fail instead of waiting forever.
      GIT_TERMINAL_PROMPT: '0',
      GIT_EDITOR: 'true',
      GIT_SSH_COMMAND: node.process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
    }
    const child = node.childProcess.execFile(binary, args, { cwd, env, encoding: 'utf8', maxBuffer: Infinity, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || stdout.trim() || error.message))
      else resolve(stdout)
    })
    // Git may exit before reading everything; its own error says why.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

export function parseStatus(out: string): { branch: string | null; upstream: string | null; changes: Change[]; unmerged: boolean } {
  let branch: string | null = null
  let upstream: string | null = null
  let unmerged = false
  const changes = new Map<string, Change>()
  for (const record of out.split('\0')) {
    if (record.startsWith('# branch.head ')) branch = record.slice(14) === '(detached)' ? null : record.slice(14)
    else if (record.startsWith('# branch.upstream ')) upstream = record.slice(18)
    else if (record.startsWith('u ')) unmerged = true
    else if (record.startsWith('? ')) {
      const path = record.slice(2)
      // Removed from the index but still on disk: Git lists it twice.
      changes.set(path, { path, kind: changes.has(path) ? 'changed' : 'new' })
    } else if (record.startsWith('1 ')) {
      const [, xy = '..', sub = 'N...'] = record.split(' ', 3)
      const path = record.split(' ').slice(8).join(' ')
      // A submodule with only local edits inside has nothing to commit here.
      if (sub.startsWith('S') && sub[1] !== 'C' && xy[0] === '.') continue
      // Added, then deleted again before any commit.
      if (xy === 'AD') continue
      changes.set(path, { path, kind: xy.includes('D') ? 'deleted' : xy[0] === 'A' ? 'new' : 'changed' })
    }
  }
  return { branch, upstream, changes: [...changes.values()], unmerged }
}

/** Never includes credentials that may be part of the remote's address. */
export function buildsUrl(remote: string): string | null {
  const repo = /^(?:https?:\/\/(?:[^@/]*@)?|(?:ssh:\/\/)?git@)github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote.trim())?.[1]
  return repo ? `https://github.com/${repo}/actions` : null
}
