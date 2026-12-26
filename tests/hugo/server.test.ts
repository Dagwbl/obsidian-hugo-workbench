import { describe, expect, it, onTestFinished } from 'vitest'
import { HugoServer } from '../../src/hugo/server'
import type { ServerStatus } from '../../src/types'
import { fakeHugo, isAlive, tempDir, until } from './helpers'

const URL_LINE = 'Web Server is available at http://localhost:4000/sub/ (bind address 127.0.0.1) \\n'
const SERVE = `
const out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
setInterval(() => {}, 1000)
require('fs').appendFileSync('pids', process.pid + '\\n')
`

async function fake(script: string, args: string[] = []) {
  const root = await tempDir()
  const server = new HugoServer(await fakeHugo(`${SERVE};(async () => {${script}})()`), root, args)
  onTestFinished(() => server.kill())
  const seen: ServerStatus[] = []
  server.onChange((s) => seen.push(s))
  const pids = async () => (await import('node:fs/promises')).readFile(`${root}/pids`, 'utf8')
    .then((s) => s.trim().split('\n').map(Number))
  return { server, seen, pids }
}

// The stand-in for Hugo is a script with a #! line, which Windows cannot run. The integration tests use the real one.
describe.skipIf(process.platform === 'win32')('HugoServer', () => {
  it('reads a URL split across chunks and passes the arguments', async () => {
    const { server, seen } = await fake(`
      if (process.argv.slice(2).join() !== 'server,-D,-F,--port,5') process.exit(3)
      out('Built in 1 ms\\nWeb Server is avai'); await wait(60)
      out('lable at http://localhost:40'); await wait(60); out('00/sub/ (bind address 127.0.0.1) \\n')`,
    ['--port', '5'])
    expect(server.status).toEqual({ state: 'stopped', url: null, error: null })
    await server.start()
    expect(server.status).toEqual({ state: 'running', url: 'http://localhost:4000/sub/', error: null })
    expect(seen.map((s) => s.state)).toEqual(['starting', 'running'])
  })

  it('completes the scheme-less URL Hugo prints for a relative baseURL', async () => {
    const { server } = await fake(`out('Web Server is available at //localhost:4000/ (bind address 127.0.0.1) \\n')`)
    await server.start()
    expect(server.status.url).toBe('http://localhost:4000/')
  })

  it('shares one process between repeated starts', async () => {
    const { server, pids } = await fake(`out('${URL_LINE}')`)
    await Promise.all([server.start(), server.start()])
    await server.start()
    expect(await pids()).toHaveLength(1)
  })

  it('rejects with the message when Hugo exits first, and can start again', async () => {
    const { server } = await fake(`err('ERROR command error: bad\\n>  1 | a: [\\n'); process.exit(1)`)
    await expect(server.start()).rejects.toThrow('command error: bad\n>  1 | a: [')
    expect(server.status).toEqual({ state: 'failed', url: null, error: 'command error: bad\n>  1 | a: [' })
    await expect(server.start()).rejects.toThrow('bad')
  })

  it('rejects when Hugo cannot be launched', async () => {
    const server = new HugoServer('/nowhere/hugo', await tempDir(), [])
    await expect(server.start()).rejects.toThrow(/hugo/)
    expect(server.status.state).toBe('failed')
  })

  it('fails cleanly when spawn throws instead of emitting an error', async () => {
    const { server } = await fake('', ['\0'])
    await expect(server.start()).rejects.toThrow()
    expect(server.status.state).toBe('failed')
    await server.stop()
    expect(server.status.state).toBe('stopped')
  })

  it('reports an exit after serving', async () => {
    const { server } = await fake(`out('${URL_LINE}'); await wait(100); process.exit(2)`)
    await server.start()
    expect(await until(server, (s) => s.state === 'failed')).toMatchObject({ url: null, error: expect.stringContaining('2') })
  })

  it.each([
    ['before', `err('ERROR Rebuild failed: x\\n'); await wait(30); out('\\nChange detected, rebuilding site (#1).\\nTotal in 4 ms\\n')`],
    ['after', `out('\\nChange detected, rebuilding site (#1).\\nTotal in 4 ms\\n'); await wait(30); err('ERROR Rebuild failed: x\\n')`],
  ])('keeps a build error that arrives %s the rest of its rebuild, then clears it', async (_, failing) => {
    const { server } = await fake(`out('${URL_LINE}'); await wait(150); ${failing}; await wait(500)
      out('\\nChange of Static files detected, rebuilding site (#2).\\nSyncing /x.css to /\\n'); await wait(300)
      out('\\nChange detected, rebuilding site (#3).\\n${URL_LINE}Total in 4 ms\\n')`)
    await server.start()
    expect(await until(server, (s) => s.error !== null)).toMatchObject({ state: 'running', error: 'Rebuild failed: x' })
    const shown = Date.now()
    await until(server, (s) => s.error === null)
    expect(Date.now() - shown).toBeGreaterThan(600)
    expect(server.status.url).toBe('http://localhost:4000/sub/')
  })

  it('clears an error raised while serving a page once a rebuild succeeds', async () => {
    const { server } = await fake(`out('${URL_LINE}'); await wait(50); err('ERROR Failed to render "/a/": x\\n'); await wait(400)
      out('\\nChange detected, rebuilding site (#1).\\nTotal in 4 ms\\n')`)
    await server.start()
    await until(server, (s) => s.error !== null)
    await until(server, (s) => s.error === null)
  })

  it('kills a process that ignores SIGTERM after 3 seconds', async () => {
    const { server, pids } = await fake(`process.on('SIGTERM', () => {}); out('${URL_LINE}')`)
    await server.start()
    const began = Date.now()
    await server.stop()
    expect(Date.now() - began).toBeGreaterThan(2800)
    expect(server.status).toEqual({ state: 'stopped', url: null, error: null })
    expect((await pids()).some(isAlive)).toBe(false)
  }, 10000)

  it('starts again while stopping, one process at a time', async () => {
    const { server, seen, pids } = await fake(`process.on('SIGTERM', () => setTimeout(() => process.exit(), 200)); out('${URL_LINE}')`)
    await server.start()
    const stopped = server.stop()
    const started = server.start()
    await stopped
    expect((await pids()).filter(isAlive)).toHaveLength(0)
    await started
    expect((await pids()).filter(isAlive)).toHaveLength(1)
    expect(seen.map((s) => s.state)).toEqual(['starting', 'running', 'starting', 'running'])
  })

  it('stop during start rejects the start', async () => {
    const { server } = await fake('')
    const started = server.start()
    const rejected = expect(started).rejects.toThrow(/stopped/)
    await server.stop()
    await rejected
    expect(server.status.state).toBe('stopped')
    await server.stop()
  })

  it('kill is synchronous, and also cancels a queued start', async () => {
    const { server, pids } = await fake(`process.on('SIGTERM', () => {}); out('${URL_LINE}')`)
    await server.start()
    const stopped = server.stop()
    const queued = expect(server.start()).rejects.toThrow(/stopped/)
    server.kill()
    expect(server.status.state).toBe('stopped')
    await Promise.all([stopped, queued])
    const all = await pids()
    expect(all).toHaveLength(1)
    expect(all.some(isAlive)).toBe(false)
  })
})

it.skipIf(process.platform === 'win32').each(['stop', 'kill'] as const)('%s also ends a Hugo started by a wrapper script', async (how) => {
  const wrapper = await fakeHugo(`
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    console.log('Web Server is available at http://localhost:4000/' + child.pid + '/ (bind address 127.0.0.1)')
    setInterval(() => {}, 1000)`)
  const server = new HugoServer(wrapper, await tempDir(), [])
  await server.start()
  const inner = Number(server.status.url!.split('/')[3])
  expect(isAlive(inner)).toBe(true)
  await server[how]()
  await new Promise((r) => setTimeout(r, 300))
  expect(isAlive(inner)).toBe(false)
})
