import { execFileSync } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildsUrl, Git, NotPushedError, parseStatus, reviewKey } from '../../src/publish/git'
import { tempDir, write } from '../hugo/helpers'

// Windows does not allow quotes or stars in filenames.
const WINDOWS = process.platform === 'win32'
const ODD = WINDOWS ? 'content/新 文章 [1].md' : 'content/新 "文章" [1].md'
const GLOB = WINDOWS ? 'content/[x].md' : 'content/[x]*.md'

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

function identify(dir: string) {
  git(dir, 'config', 'user.name', 'T')
  git(dir, 'config', 'user.email', 't@example.invalid')
  git(dir, 'config', 'commit.gpgsign', 'false')
  git(dir, 'config', 'core.autocrlf', 'false')
}

/** A bare remote with one commit, and a clone of it. */
async function setup(prefix = '') {
  const root = await tempDir()
  const remote = join(root, 'remote.git'), clone = (name: string) => join(root, name)
  git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  const make = (name: string) => { git(root, 'clone', '-q', '-c', 'core.autocrlf=false', remote, name); identify(clone(name)); return clone(name) }
  const dir = make('work')
  git(dir, 'checkout', '-q', '-B', 'main')
  const site = join(dir, prefix)
  await write(join(site, 'content/a.md'), 'a\n')
  await write(join(site, 'content/b.md'), 'b\n')
  await write(join(dir, 'data.json'), '1\n')
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'first'); git(dir, 'push', '-qu', 'origin', 'main')
  return { root, remote, dir, site, make }
}

/** What the daily Mastodon job does. */
async function pushFromElsewhere(make: (name: string) => string, path: string, text: string) {
  const other = make('other')
  await write(join(other, path), text)
  git(other, 'add', '-A'); git(other, 'commit', '-qm', 'robot'); git(other, 'push', '-q')
}

const filesIn = (dir: string, ref: string) => git(dir, '-c', 'core.quotePath=false', 'show', '--name-only', '--format=', ref).split('\n').sort()

describe('status', () => {
  it('lists new, changed and deleted files with awkward names, and unpushed commits', async () => {
    const { site, dir } = await setup()
    await write(join(site, 'content/a.md'), 'edited')
    await rm(join(site, 'content/b.md'))
    await write(join(site, ODD), 'x')
    const status = await (await Git.open(site)).status()
    expect(status).toMatchObject({ branch: 'main', upstream: 'origin/main', unpushed: [], buildsUrl: null })
    expect(Object.fromEntries(status.changes.map((c) => [c.path, c.kind]))).toEqual({
      'content/a.md': 'changed', 'content/b.md': 'deleted', [ODD]: 'new',
    })
    git(dir, 'commit', '-qam', 'earlier')
    expect((await (await Git.open(site)).status()).unpushed).toEqual(['earlier'])
  })
  it('only looks inside the site when the repository is larger', async () => {
    const { site, dir, remote } = await setup('my site')
    await write(join(dir, 'data.json'), '2')
    await write(join(site, 'content/a.md'), 'edited')
    const repo = await Git.open(site)
    expect((await repo.status()).changes).toEqual([{ path: 'content/a.md', kind: 'changed' }])
    await repo.publish(['content/a.md'], 'm')
    expect(filesIn(remote, 'main')).toEqual(['my site/content/a.md'])
  })
  it('explains a missing repository, a detached head and a branch without a remote', async () => {
    await expect(Git.open(await tempDir())).rejects.toThrow(/not in a Git repository/)
    const { dir } = await setup()
    const repo = await Git.open(dir)
    git(dir, 'checkout', '-qb', 'local')
    await expect(repo.status()).rejects.toThrow(/not connected to a remote/)
    git(dir, 'checkout', '-q', '--detach')
    await expect(repo.status()).rejects.toThrow(/No branch/)
  })
})

describe('publish', () => {
  it('commits and pushes only the chosen files, leaving other staged work staged', async () => {
    const { dir, remote } = await setup()
    await write(join(dir, 'content/a.md'), 'edited')
    await write(join(dir, GLOB), 'new')
    await write(join(dir, 'content/x.md'), 'must stay out')
    await write(join(dir, 'data.json'), 'staged')
    await rm(join(dir, 'content/b.md'))
    git(dir, 'add', 'data.json')
    const steps: string[] = []
    await (await Git.open(dir)).publish(['content/a.md', GLOB, 'content/b.md'], '发布: "x"\n\n-m', (s) => steps.push(s))
    expect(filesIn(remote, 'main')).toEqual([GLOB, 'content/a.md', 'content/b.md'])
    expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe('发布: "x"')
    expect(git(dir, 'status', '--porcelain')).toBe('M  data.json\n?? content/x.md')
    expect(steps).toEqual(['commit', 'sync', 'push'])
  })
  it('brings in new commits from the remote, with other edits still uncommitted', async () => {
    const { dir, remote, make } = await setup()
    await pushFromElsewhere(make, 'data.json', '2\n')
    await write(join(dir, 'content/a.md'), 'edited')
    await write(join(dir, 'content/b.md'), 'still editing')
    await (await Git.open(dir)).publish(['content/a.md'], 'mine')
    expect(git(remote, 'show', 'main:data.json')).toBe('2')
    expect(git(remote, 'show', 'main:content/a.md')).toBe('edited')
    expect(await readFile(join(dir, 'content/b.md'), 'utf8')).toBe('still editing')
    expect(git(dir, 'status', '--porcelain')).toBe('M content/b.md')
  })
  it('undoes a conflicting merge, keeps the commit and pushes nothing', async () => {
    const { dir, remote, make } = await setup()
    await pushFromElsewhere(make, 'content/a.md', 'theirs\n')
    await write(join(dir, 'content/a.md'), 'mine\n')
    const repo = await Git.open(dir)
    const failure = await repo.publish(['content/a.md'], 'mine').catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(NotPushedError)
    expect(String(failure)).toMatch(/different changes to content\/a\.md/)
    expect(await readFile(join(dir, 'content/a.md'), 'utf8')).toBe('mine\n')
    expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe('robot')
    expect(await repo.status()).toMatchObject({ changes: [], unpushed: ['mine'] })
  })
  it('refuses to overwrite an unsaved-to-Git edit that the remote also changed', async () => {
    const { dir, make } = await setup()
    await pushFromElsewhere(make, 'content/b.md', 'theirs\n')
    await write(join(dir, 'content/a.md'), 'edited')
    await write(join(dir, 'content/b.md'), 'my unfinished edit')
    await expect((await Git.open(dir)).publish(['content/a.md'], 'm')).rejects.toBeInstanceOf(NotPushedError)
    expect(await readFile(join(dir, 'content/b.md'), 'utf8')).toBe('my unfinished edit')
  })
  it('pushes earlier commits when nothing is chosen, and retries after a failed push', async () => {
    const { dir, remote } = await setup()
    await write(join(dir, 'content/a.md'), 'edited')
    const repo = await Git.open(dir)
    git(dir, 'remote', 'set-url', 'origin', join(dir, 'nowhere'))
    await expect(repo.publish(['content/a.md'], 'offline')).rejects.toBeInstanceOf(NotPushedError)
    git(dir, 'remote', 'set-url', 'origin', remote)
    await repo.publish([], '')
    expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe('offline')
  })
})

it('parses submodules, half-finished adds and conflicts', () => {
  const h = '100644 100644 100644 a b'
  expect(parseStatus(`1 .M S.M. ${h} themes/x\x001 AD N... ${h} gone\x001 .M SC.. ${h} themes/y\x00`).changes).toEqual([{ path: 'themes/y', kind: 'changed' }])
  expect(parseStatus('u UU N... 1 2 3 4 a b c x.md\0').unmerged).toBe(true)
})

it.each([
  ['https://github.com/me/me.github.io.git', 'https://github.com/me/me.github.io/actions'],
  ['https://user:secret@github.com/me/site', 'https://github.com/me/site/actions'],
  ['git@github.com:me/site.git', 'https://github.com/me/site/actions'],
  ['https://gitlab.com/me/site.git', null],
])('finds the build page for %s', (remote, url) => { expect(buildsUrl(remote)).toBe(url) })

describe('publication review', () => {
  it('rejects a changed file or branch before staging or pushing', async () => {
    const { dir, remote, site } = await setup('blog')
    const repo = await Git.open(site)
    const paths = ['content/a.md']
    await write(join(site, paths[0]!), 'reviewed')
    const before = git(dir, 'rev-parse', 'HEAD')
    const status = await repo.status()
    expect(status.head).toBe(before)
    const review = { state: reviewKey(await repo.reviewState(status), paths), signal: new AbortController().signal }
    await write(join(site, paths[0]!), 'changed after review')
    await expect(repo.publish(paths, 'test', undefined, review)).rejects.toThrow(/changed after review/)
    const updated = { ...review, state: reviewKey(await repo.reviewState(await repo.status()), paths) }
    git(dir, 'checkout', '-qb', 'other', '--track', 'origin/main')
    await expect(repo.publish(paths, 'test', undefined, updated)).rejects.toThrow(/changed after review/)
    expect(git(dir, 'diff', '--cached', '--name-only')).toBe('')
    expect(git(remote, 'rev-parse', 'main')).toBe(before)
  })

  it('supports cancellation and commits only reviewed paths to a local test remote', async () => {
    const { dir, remote } = await setup()
    const repo = await Git.open(dir)
    await write(join(dir, 'content/a.md'), 'publish this')
    await write(join(dir, 'content/b.md'), 'leave this')
    const paths = ['content/a.md']
    const state = reviewKey(await repo.reviewState(await repo.status()), paths)
    const controller = new AbortController()
    controller.abort()
    await expect(repo.publish(paths, 'test', undefined, { state, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(repo.publish(['content/b.md'], 'test', undefined, { state, signal: new AbortController().signal })).rejects.toThrow(/changed after review/)
    await repo.publish(paths, 'reviewed', undefined, { state, signal: new AbortController().signal })
    expect(filesIn(remote, 'main')).toEqual(paths)
    expect(git(remote, 'log', '-1', '--format=%s')).toBe('reviewed')
  })
})
