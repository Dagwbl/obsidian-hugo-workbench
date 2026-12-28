export interface Diagnostic {
  level: 'error' | 'warn'
  message: string
  file?: string
  line?: number
  column?: number
}

/** Hugo quotes positions, including Windows drive letters and paths with spaces. */
function location(message: string) {
  const match = /"([^"\r\n]+?):(\d+)(?::(\d+))?"/.exec(message)
    ?? /(?:^|\s)((?:[a-z]:)?[^\s"]+?\.[\w-]+):(\d+)(?::(\d+))?(?=[:\s]|$)/i.exec(message)
  return match ? { file: match[1]!, line: Number(match[2]) || 1, column: Number(match[3]) || undefined } : {}
}

/** Keep warnings on failed builds, including the following source excerpts. */
export function diagnostics(log: string, failure?: string): Diagnostic[] {
  const entries: { level: Diagnostic['level']; message: string }[] = []
  let active: typeof entries[number] | undefined
  const clean = log.replace(new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g'), '')
  for (const line of clean.split(/\r?\n/)) {
    const match = /^(ERROR|WARN|INFO|DEBUG|Error:)\s+(.*)$/.exec(line)
    if (match) {
      active = undefined
      if (match[1] === 'INFO' || match[1] === 'DEBUG') continue
      active = { level: match[1] === 'WARN' ? 'warn' : 'error', message: match[2]! }
      entries.push(active)
    } else if (active) active.message += '\n' + line
  }
  const unique = new Map<string, Diagnostic>()
  for (const { level, message: raw } of entries) {
    const message = raw.trim()
    if (!message || /^(?:error building site: )?logged \d+ error\(s\)$/.test(message)) continue
    unique.set(level + message, { level, message, ...location(message) })
  }
  const results = [...unique.values()]
  if (failure && !results.some((r) => r.level === 'error')) {
    const message = entries.length ? failure : clean.trim() || failure
    results.push({ level: 'error', message, ...location(message) })
  }
  return results
}

/** Hugo reports one-based byte columns. The editor indexes UTF-16 code units. */
export function editorColumn(text: string, column: number): number {
  let left = column - 1
  let ch = 0
  for (const c of text) {
    const code = c.codePointAt(0)!
    left -= code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4
    if (left < 0) break
    ch += c.length
  }
  return ch
}

/** The Pages row has one column per language. Omit the count if Hugo changes the table format. */
export function generatedPages(stdout: string): number | undefined {
  const row = /^[ \t]*Pages[ \t]*((?:[│|][ \t]*\d+[ \t]*)+)\r?$/m.exec(stdout)?.[1]
  return row?.split(/[│|]/).slice(1).reduce((sum, count) => sum + Number(count), 0)
}
