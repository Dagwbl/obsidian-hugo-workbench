export interface Shortcode {
  /** As it is written, with the folder when the template is in one: "docs/note". */
  name: string
  from: 'site' | 'theme' | 'hugo'
  /** The theme or Hugo module it comes from. */
  module?: string
  /** Named parameters its template reads, in the order in which it first does. */
  params: string[]
  /** How many parameters it takes by position. */
  positional: number
  /** What to call those, where that is known. */
  hint?: string
  /** It has text between an opening and a closing tag. Hugo refuses the page when that does not match the template. */
  inner: boolean
  /** The first version of Hugo that has it, when that is not all we support. An older one stops the build over it. */
  since?: string
}

const own = (name: string, params: string[], inner = false): Shortcode => ({ name, from: 'hugo', params, positional: 0, inner })
const byPosition = (name: string, hint: string, inner = false): Shortcode => ({ name, from: 'hugo', params: [], positional: 1, hint, inner })

/** Those that come with Hugo. Deprecated ones are left out. */
export const HUGO_SHORTCODES: Shortcode[] = [
  own('details', ['summary'], true),
  own('figure', ['src', 'alt', 'caption', 'title', 'link', 'target', 'rel', 'width', 'height', 'loading', 'class', 'attr', 'attrlink']),
  byPosition('highlight', 'language', true),
  byPosition('instagram', 'post ID'),
  byPosition('param', 'name'),
  { ...own('qr', [], true), since: '0.141' },
  byPosition('ref', 'page'),
  byPosition('relref', 'page'),
  byPosition('vimeo', 'video ID'),
  { ...own('x', ['user', 'id']), since: '0.141' },
  byPosition('youtube', 'video ID'),
]

/** Learns from a template what it takes. Hugo has no other description of a shortcode. */
export function readShortcode(name: string, from: Shortcode['from'], template: string): Shortcode {
  const code = [...template.replace(/\{\{-?\s*\/\*[\s\S]*?\*\/\s*-?\}\}/g, '').matchAll(/\{\{[\s\S]*?\}\}/g)].map(([action]) => action).join('\n')
  const params = new Set<string>()
  let positional = 0
  for (const [, quoted, number, field, indexed] of code.matchAll(/\.Get\s+(?:["`]([^"`]+)["`]|(\d+))|\.Params\.(\w+)|index\s+\$?\.Params\s+["`]([^"`]+)["`]/g)) {
    if (number !== undefined) positional = Math.max(positional, Number(number) + 1)
    // "$.Page.Params.x" is a parameter of the page.
    else if (field === undefined || !new RegExp(`(?:Page|Site|Parent)\\.Params\\.${field}\\b`).test(code)) params.add((quoted ?? field ?? indexed)!)
  }
  return { name, from, params: [...params], positional: params.size ? 0 : positional, inner: /\.Inner(?:Deindent)?\b/.test(code) }
}

/** "docs/note" for docs/note.html, or for docs/note.en.html and the like. Null for what is no template. */
export function shortcodeName(path: string): string | null {
  const name = /^((?:[^/]+\/)*[^/.]+)\.[^/]+$/.exec(path)?.[1]
  return name ?? null
}

/** Site first, then its themes and modules, then Hugo. A name counts once: the first one is what Hugo uses. */
export function combineShortcodes(...lists: Shortcode[][]): Shortcode[] {
  const byName = new Map<string, Shortcode>()
  for (const list of lists) {
    // The order in which Hugo looks through the modules.
    const order = [...new Set(list.map((s) => s.module))]
    for (const shortcode of [...list].sort((a, b) => order.indexOf(a.module) - order.indexOf(b.module) || a.name.localeCompare(b.name))) {
      if (!byName.has(shortcode.name)) byName.set(shortcode.name, shortcode)
    }
  }
  return [...byName.values()]
}

/** More than this many at once are mostly noise. The others are offered while typing. */
const FILLED_IN = 3

/** What it takes, in a few words. */
export function describeShortcode({ params, positional, hint, inner }: Shortcode): string {
  const shown = params.length > FILLED_IN ? `${params.slice(0, FILLED_IN).join(', ')}, …` : params.join(', ')
  return [shown || hint || (positional ? `${positional} ${positional === 1 ? 'value' : 'values'}` : ''), inner ? 'text' : ''].filter(Boolean).join(' + ')
}

export interface Insertion { text: string; /** Where typing goes on, counted from the start of the text. */ cursor: number }

/**
 * The text of a shortcode, ready to be completed. A selection goes between the tags, or is the first parameter when there
 * is nothing between them. `ownLine` is whether it has the line to itself.
 */
export function writeShortcode(shortcode: Shortcode, { selection = '', ownLine = true, percent = false } = {}): Insertion {
  const { name, params, positional, inner } = shortcode
  const [open, close] = percent ? ['{{% ', ' %}}'] : ['{{< ', ' >}}']
  const first = !inner && /^[^\n"\\]+$/.test(selection.trim()) ? selection.trim() : ''
  // Without a place for it, the selection stays in front instead of disappearing.
  const before = selection && !inner && !(first && (params.length || positional)) ? `${selection} ` : ''
  const values = params.length ? params.slice(0, FILLED_IN).map((param, i) => `${param}="${i ? '' : first}"`)
    : Array.from({ length: positional }, (_, i) => `"${i ? '' : first}"`)
  const start = `${before}${open}${[name, ...values].join(' ')}`
  const tag = `${start}${close}`
  const empty = start.indexOf('""', before.length)
  const block = inner && (selection ? ownLine || selection.includes('\n') : ownLine)
  const text = inner ? `${tag}${block ? '\n' : ''}${selection}${block ? '\n' : ''}${open}/${name}${close}` : tag
  return { text, cursor: empty >= 0 ? empty + 1 : inner && !selection ? tag.length + (block ? 1 : 0) : text.length }
}

export interface ShortcodeTyping {
  /** Where the typed word starts in the line. */
  start: number
  /** The word so far. */
  query: string
  percent: boolean
  /** Set when a parameter is being typed: the shortcode, and the parameters it already has. */
  inside?: { name: string; used: string[] }
}

/** What is being typed at the end of `line`, which is the text up to the cursor. Null when it is no shortcode. */
export function shortcodeTyping(line: string): ShortcodeTyping | null {
  const open = /\{\{([<%])((?:(?!\{\{[<%]|[>%]\}\}).)*)$/.exec(line)
  if (!open) return null
  const percent = open[1] === '%'
  const text = open[2]!
  const name = /^\s*([\w/-]*)$/.exec(text)
  if (name) return name[1]!.startsWith('/') ? null : { start: line.length - name[1]!.length, query: name[1]!, percent }
  const [start = '', inside = ''] = /^\s*([\w/-]+)\s+/.exec(text) ?? []
  if (!inside) return null
  const used: string[] = []
  const word = /(?:([\w-]+)=)?(?:"[^"]*"|`[^`]*`|[^\s"`=]+)\s+/y
  let at = start.length
  for (word.lastIndex = at; ; at = word.lastIndex) {
    const match = word.exec(text)
    if (!match) break
    if (match[1]) used.push(match[1])
  }
  const query = text.slice(at)
  // Anything else is a value.
  return /^[\w-]*$/.test(query) ? { start: line.length - query.length, query, percent, inside: { name: inside, used } } : null
}
