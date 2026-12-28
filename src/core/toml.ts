export interface TomlEntry { key: string; valueStart: number; valueEnd: number; lineEnd: number }

/** Top-level "key = value" lines, with where each value sits. Expects valid TOML; dotted keys are left out. */
export function topLevelEntries(source: string): TomlEntry[] {
  const entries: TomlEntry[] = []
  let at = 0
  while (at < source.length) {
    at += /^[ \t\r\n]*/.exec(source.slice(at))![0].length
    if (at >= source.length || source[at] === '[') break
    if (source[at] === '#') {
      at = lineEnd(source, at)
      continue
    }
    const key = /^(?:([A-Za-z0-9_-]+)|"([^"\\\n]*)"|'([^'\n]*)')[ \t]*=[ \t]*/.exec(source.slice(at))
    const valueStart = key ? at + key[0].length : skipTo(source, at, '=') + 1
    const valueEnd = skipValue(source, valueStart)
    at = lineEnd(source, valueEnd)
    if (key) entries.push({ key: (key[1] ?? key[2] ?? key[3])!, valueStart, valueEnd: valueStart + source.slice(valueStart, valueEnd).trimEnd().length, lineEnd: at })
  }
  return entries
}

function lineEnd(source: string, from: number): number {
  const end = source.indexOf('\n', from)
  return end < 0 ? source.length : end + 1
}

/** End of the string that starts here, or null when none does. */
function stringEnd(source: string, at: number): number | null {
  const string = /^(?:"""(?:[^\\]|\\[\s\S])*?"{3,5}|'''[\s\S]*?'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*')/.exec(source.slice(at))
  return string ? at + string[0].length : null
}

function skipTo(source: string, from: number, char: string): number {
  let at = from
  while (at < source.length && source[at] !== char) at = stringEnd(source, at) ?? at + 1
  return at
}

function skipValue(source: string, from: number): number {
  let depth = 0
  let at = from
  while (at < source.length) {
    const end = stringEnd(source, at)
    if (end !== null) {
      at = end
      continue
    }
    const c = source[at]!
    if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') depth--
    else if (c === '#') {
      if (!depth) return at
      at = lineEnd(source, at)
      continue
    } else if (c === '\n' && !depth) return at
    at++
  }
  return at
}

/** Ignore hashes inside quoted terms. */
export function hasTomlComment(value: string) {
  return skipTo(value, 0, '#') < value.length
}
