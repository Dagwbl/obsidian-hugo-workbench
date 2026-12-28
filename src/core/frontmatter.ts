import { parse as parseToml } from 'smol-toml'
import { isCollection, isMap, isScalar, isSeq, parseDocument, Scalar } from 'yaml'
import type { Document, Pair, YAMLMap } from 'yaml'
import type { FrontMatterFormat, ParsedFrontMatter } from '../types'
import { hasTomlComment, topLevelEntries } from './toml'

interface Block {
  format: FrontMatterFormat
  /** Range of the content between the fences, or of the whole object for JSON. */
  start: number
  end: number
  bodyStart: number
  eol: string
  error?: string
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** End offset of the JSON object starting at `start`, or -1 when it never closes. */
function jsonEnd(text: string, start: number): number {
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i + 1
  }
  return -1
}

function findBlock(text: string): Block {
  const eol = /\r?\n/.exec(text)?.[0] ?? '\n'
  // Hugo skips a BOM and blank space before the opening fence.
  const lead = /^\uFEFF?\s*/.exec(text)![0].length
  const rest = text.slice(lead)
  const open = /^(---|\+\+\+)[ \t]*(\r?\n|$)/.exec(rest)

  if (open) {
    const format = open[1] === '---' ? 'yaml' : 'toml'
    const start = lead + open[0].length
    // Like Hugo, the first line that begins with the fence closes the block.
    const close = (format === 'yaml' ? /^---([ \t]*(\r?\n|$(?![\s\S])))?/m : /^\+\+\+([ \t]*(\r?\n|$(?![\s\S])))?/m).exec(text.slice(start))
    if (!close) return { format, start, end: text.length, bodyStart: text.length, eol, error: `The front matter has no closing ${open[1]}` }
    const end = start + close.index
    return { format, start, end, bodyStart: end + close[0].length, eol: open[2] || eol }
  }

  // A shortcode also starts with a brace.
  if (rest.startsWith('{') && !rest.startsWith('{{')) {
    const end = jsonEnd(text, lead)
    if (end < 0) return { format: 'json', start: lead, end: text.length, bodyStart: text.length, eol, error: 'The JSON front matter has no closing }' }
    return { format: 'json', start: lead, end, bodyStart: end + (/^[ \t]*\r?\n/.exec(text.slice(end))?.[0].length ?? 0), eol }
  }

  return { format: 'none', start: 0, end: 0, bodyStart: 0, eol }
}

function parseYaml(source: string): { doc: Document.Parsed; data: Record<string, unknown> } {
  const doc = parseDocument(source, { merge: true, keepSourceTokens: true })
  if (doc.errors[0]) throw doc.errors[0]
  const data: unknown = doc.toJS() ?? {}
  if (!isRecord(data)) throw new Error('Front matter must be a list of "key: value" fields')
  return { doc, data }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function parseFrontMatter(text: string): ParsedFrontMatter {
  const { format, start, end, bodyStart, error } = findBlock(text)
  if (error) return { format, data: {}, bodyStart, error }
  if (format === 'none') return { format, data: {}, bodyStart }
  const source = text.slice(start, end)
  try {
    const data = format === 'yaml' ? parseYaml(source).data : format === 'toml' ? parseToml(source) : (JSON.parse(source) as Record<string, unknown>)
    return { format, data, bodyStart }
  } catch (e) {
    return { format, data: {}, bodyStart, error: messageOf(e) }
  }
}

/** The key as written in the data. Hugo ignores the case of front matter keys; an exact match wins. */
function findKey(keys: string[], key: string): string | undefined {
  return keys.includes(key) ? key : keys.find((k) => k.toLowerCase() === key.toLowerCase())
}

/** Reads a top-level field the way Hugo does, ignoring key case. */
export function getField(data: Record<string, unknown>, key: string): unknown {
  const found = findKey(Object.keys(data), key)
  return found === undefined ? undefined : data[found]
}

/** A single value as text. Lists and groups of fields give "". */
export function asText(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint' ? String(value) : ''
}

const RESERVED = /^(true|false|yes|no|on|off|y|n|null|nan|inf)$/i
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}([Tt ][\d:.]+ ?(Z|[+-]\d{2}:?\d{2})?)?$/

/** Stricter than YAML needs, so that YAML 1.1 readers also see a string. */
function isPlainSafe(value: string, inFlow: boolean): boolean {
  return /^\p{L}/u.test(value) && !RESERVED.test(value) && !/:\s|\s#|[:\s]$|[\p{C}\u2028\u2029]/u.test(value) && !(inFlow && /[[\]{},:]/.test(value))
}

function quote(value: string): string {
  return JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

function formatValue(value: string | boolean, inFlow = false, old?: Scalar, oldSource = ''): string {
  if (typeof value === 'boolean') return String(value)
  if (old?.type === Scalar.QUOTE_DOUBLE) return quote(value)
  if (old?.type === Scalar.QUOTE_SINGLE && !/[\p{C}\u2028\u2029]/u.test(value)) return `'${value.replace(/'/g, "''")}'`
  if (TIMESTAMP.test(oldSource) && TIMESTAMP.test(value)) return value
  return isPlainSafe(value, inFlow) ? value : quote(value)
}

/** Replaces, or fills in, the value of an existing pair. */
function replaceValue(source: string, pair: Pair, value: string | boolean, inFlow: boolean): string {
  const node = pair.value
  if (node !== null && !isScalar(node)) throw new Error(isCollection(node) ? 'it holds a list or a group of fields' : 'it refers to another field')
  if (node && value !== '' && node.value === value) return source

  const [from, to] = node?.range ?? [0, 0]
  if (!node || from === to) {
    const colon = pair.srcToken?.sep?.find((t) => t.type === 'map-value-ind')
    if (!colon) throw new Error('it has no value to fill in')
    const at = colon.offset + 1
    return `${source.slice(0, at)} ${formatValue(value, inFlow)}${source.slice(at)}`
  }

  let old = source.slice(from, to)
  let headerComment = ''
  if (node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED) {
    // A block scalar's range runs through its last line break and any blank lines after it.
    old = old.trimEnd()
    headerComment = /^[^\s]*([ \t]+#[^\r\n]*)/.exec(old)?.[1] ?? ''
  }
  return source.slice(0, from) + formatValue(value, inFlow, node, old) + headerComment + source.slice(from + old.length)
}

function appendPair(source: string, map: YAMLMap | null, key: string, value: string | boolean, eol: string): string {
  if (map?.flow) throw new Error('the front matter is written inside { }')
  const first = map?.srcToken?.type === 'block-map' ? map.srcToken.indent : 0
  return `${source}${' '.repeat(first)}${formatValue(key)}: ${formatValue(value)}${eol}`
}

/** Changes one top-level YAML or TOML scalar and nothing else in the text. Throws on JSON, invalid front matter or a non-scalar existing value. */
export function setFrontMatterValue(text: string, key: string, value: string | boolean): string {
  const block = findBlock(text)
  const { format, start, end, eol } = block
  if (format === 'none') {
    const at = text.startsWith('\uFEFF') ? 1 : 0
    return `${text.slice(0, at)}---${eol}${formatValue(key)}: ${formatValue(value)}${eol}---${eol}${text.slice(at)}`
  }
  if (format === 'json') throw new Error('Cannot edit JSON front matter')
  if (block.error) throw new Error(block.error)

  const source = text.slice(start, end)
  if (format === 'toml') {
    const data = parseToml(source)
    try {
      const { edited, name } = editToml(source, data, key, value, eol)
      assertOnlyChanged(data, parseToml(edited), name, value)
      return text.slice(0, start) + edited + text.slice(end)
    } catch (e) {
      throw new Error(`Cannot change "${key}": ${messageOf(e)}`)
    }
  }
  const { doc, data } = parseYaml(source)
  const map = isMap(doc.contents) ? doc.contents : null
  const pairs = new Map<string, Pair>()
  for (const pair of map?.items ?? []) {
    if (isScalar(pair.key)) pairs.set(String(pair.key.value), pair)
  }
  const name = findKey([...pairs.keys()], key) ?? key
  const pair = pairs.get(name)

  try {
    const edited = pair ? replaceValue(source, pair, value, !!map?.flow) : appendPair(source, map, key, value, eol)
    assertOnlyChanged(data, parseYaml(edited).data, name, value)
    return text.slice(0, start) + edited + text.slice(end)
  } catch (e) {
    throw new Error(`Cannot change "${key}": ${messageOf(e)}`)
  }
}

/** Replaces a top-level list of texts, or adds one. Keeps YAML's one-item-per-line style; comments inside the list are lost. */
export function setFrontMatterList(text: string, key: string, values: string[], protectComments = false): string {
  const block = findBlock(text)
  const { format, start, end, eol } = block
  const flow = `[${values.map(quote).join(', ')}]`
  if (format === 'none') {
    const at = text.startsWith('\uFEFF') ? 1 : 0
    return `${text.slice(0, at)}---${eol}${formatValue(key)}: ${flow}${eol}---${eol}${text.slice(at)}`
  }
  if (format === 'json') throw new Error('Cannot edit JSON front matter')
  if (block.error) throw new Error(block.error)
  const source = text.slice(start, end)
  const edit = format === 'toml' ? listInToml : listInYaml
  try {
    return text.slice(0, start) + edit(source, key, values, flow, eol, protectComments) + text.slice(end)
  } catch (e) {
    throw new Error(`Cannot change "${key}": ${messageOf(e)}`)
  }
}

function listInToml(source: string, key: string, values: string[], flow: string, eol: string, protectComments: boolean): string {
  const data = parseToml(source)
  const name = findKey(Object.keys(data), key) ?? key
  const entries = topLevelEntries(source)
  const entry = entries.find((e) => e.key === name)
  if (!entry && name in data) throw new Error('it holds a group of fields')
  const at = entries.at(-1)?.lineEnd ?? 0
  const before = source.slice(0, at)
  if (protectComments && entry && hasTomlComment(source.slice(entry.valueStart, entry.valueEnd))) throw new Error('edit this commented list in the note')
  const edited = entry
    ? source.slice(0, entry.valueStart) + flow + source.slice(entry.valueEnd)
    : `${before}${before && !before.endsWith('\n') ? eol : ''}${key} = ${flow}${eol}${source.slice(at)}`
  assertOnlyChanged(data, parseToml(edited), name, values)
  return edited
}

function listInYaml(source: string, key: string, values: string[], flow: string, eol: string, protectComments: boolean): string {
  const { doc, data } = parseYaml(source)
  const map = isMap(doc.contents) ? doc.contents : null
  if (map?.flow) throw new Error('the front matter is written inside { }')
  const pairs = (map?.items ?? []).filter((p) => isScalar(p.key))
  const name = findKey(pairs.map((p) => String((p.key as Scalar).value)), key) ?? key
  const pair = pairs.find((p) => String((p.key as Scalar).value) === name)
  let edited: string
  if (!pair) {
    const indent = map?.srcToken?.type === 'block-map' ? map.srcToken.indent : 0
    edited = `${source}${' '.repeat(indent)}${key}: ${flow}${eol}`
  } else {
    const node = pair.value
    if (node !== null && !isScalar(node) && !isSeq(node)) throw new Error('it holds a group of fields')
    const [from, to] = node?.range ?? [0, 0]
    if (!node || from === to) {
      const colon = pair.srcToken?.sep?.find((t) => t.type === 'map-value-ind')
      if (!colon) throw new Error('it has no value to fill in')
      edited = `${source.slice(0, colon.offset + 1)} ${flow}${source.slice(colon.offset + 1)}`
    } else {
      const old = source.slice(from, to).trimEnd()
      const indent = ' '.repeat(from - (source.lastIndexOf('\n', from - 1) + 1))
      if (protectComments && old.includes('#')) {
        const annotated = isSeq(node) && node.items.some((item) => isScalar(item) && (item.comment != null || item.commentBefore != null))
        if (annotated || node.comment != null || node.commentBefore != null) throw new Error('edit this commented list in the note')
      }
      const blockStyle = isSeq(node) && !node.flow && values.length > 0
      edited = source.slice(0, from) + (blockStyle ? values.map((v) => `- ${quote(v)}`).join(eol + indent) : flow) + source.slice(from + old.length)
    }
  }
  assertOnlyChanged(data, parseYaml(edited).data, name, values)
  return edited
}

function editToml(source: string, data: Record<string, unknown>, key: string, value: string | boolean, eol: string) {
  const name = findKey(Object.keys(data), key) ?? key
  const entries = topLevelEntries(source)
  const entry = entries.find((e) => e.key === name)
  const format = (old = '') => typeof value === 'boolean' ? String(value)
    : /^'(?!'')/.test(old) && !/['\p{C}\u2028\u2029]/u.test(value) ? `'${value}'` : quote(value)
  if (entry) {
    const old = data[name]
    if (typeof old === 'object' && !(old instanceof Date)) throw new Error('it holds a list or a group of fields')
    const { valueStart, valueEnd } = entry
    return { name, edited: old === value ? source : source.slice(0, valueStart) + format(source.slice(valueStart, valueEnd)) + source.slice(valueEnd) }
  }
  if (name in data) throw new Error('it holds a group of fields')
  // After the last plain field: below a [table] line it would belong to that table.
  const at = entries.at(-1)?.lineEnd ?? 0
  const before = source.slice(0, at)
  return { name, edited: `${before}${before && !before.endsWith('\n') ? eol : ''}${key} = ${format()}${eol}${source.slice(at)}` }
}

/** Guards against anything we did not foresee (anchors, tags, odd indentation): refuse rather than corrupt. */
function assertOnlyChanged(before: Record<string, unknown>, after: Record<string, unknown>, name: string, value: unknown) {
  const { [name]: _old, ...rest } = before
  const { [name]: now, ...restNow } = after
  if (JSON.stringify(now) !== JSON.stringify(value) || JSON.stringify(rest) !== JSON.stringify(restNow)) throw new Error('the edit would affect other fields')
}

/** Text for a new translation: source front matter verbatim with draft true, empty body. */
export function translationSkeleton(source: string): string {
  const text = setFrontMatterValue(source, 'draft', true)
  const { bodyStart, eol } = findBlock(text)
  const head = text.slice(0, bodyStart)
  return head + (head.endsWith('\n') ? '' : eol) + eol
}
