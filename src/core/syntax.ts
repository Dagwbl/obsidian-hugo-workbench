export type SyntaxKind = 'comment' | 'wikilink' | 'embed' | 'highlight' | 'callout' | 'link' | 'image'

/** Something in the text of a post that may not look the same on the site. */
export interface Finding {
  kind: SyntaxKind
  /** Offsets of the part to replace: all of it, but only the address of a Markdown link. */
  start: number
  end: number
  line: number
  /** As written, on one line and shortened. */
  snippet: string
  /** Where a link or an embed points, without its heading. */
  target: string
  /** What follows "#", or "". */
  heading: string
  /** The text after "|" in a wikilink. */
  alias: string
}

const LINK_END = /\]\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.|\([^\s()]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g

const blank = (text: string) => text.replace(/[^\n]/g, ' ')

/** Blanks out what is never read as Markdown, keeping every offset. */
function withoutCode(text: string): string {
  const lines = text.split('\n')
  let fence: string | null = null
  let inList = false
  let afterBlank = true
  let indented = false
  for (const [i, line] of lines.entries()) {
    const mark = /^[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}(?!.*`)|~{3,})/.exec(line)?.[1]
    if (fence !== null) {
      const closes = mark?.startsWith(fence) && /^[\s>]*[`~]+\s*$/.test(line)
      lines[i] = blank(line)
      if (closes) fence = null
      continue
    }
    if (mark) {
      fence = mark
      lines[i] = blank(line)
      continue
    }
    if (!line.trim()) {
      afterBlank = true
      continue
    }
    const deep = /^(?: {4}|\t)/.test(line)
    // Inside a list, an indented line is most likely part of an item.
    indented = deep && !inList && (indented || afterBlank)
    if (indented) lines[i] = blank(line)
    else if (!deep) inList = /^ {0,3}(?:[-*+]|\d+[.)])\s/.test(line) || (inList && (!afterBlank || /^\s/.test(line)))
    afterBlank = false
  }
  // The character before is part of these matches, because iOS before 16.4 has no lookbehind.
  const blankAfter = (match: string, before: string) => before + blank(match.slice(before.length))
  return lines.join('\n')
    .replace(/(^|[^`])(`+)(?!`)(?:(?!\n[ \t\r]*\n)[\s\S])*?[^`]\2(?!`)/g, blankAfter)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/\{\{(<|%)[\s\S]*?(>|%)\}\}/g, blank)
    .replace(/\$\$[\s\S]*?\$\$/g, blank)
    .replace(/(^|[^\\$])\$(?![\s$])[^$\n]*?[^$\s\\]\$(?![\d$])/g, blankAfter)
}

function split(link: string): { target: string; heading: string } {
  const at = link.indexOf('#')
  return at < 0 ? { target: link.trim(), heading: '' } : { target: link.slice(0, at).trim(), heading: link.slice(at + 1).trim() }
}

const decode = (text: string) => { try { return decodeURIComponent(text) } catch { return text } }

/** Whether the "]" at `close` ends an image rather than a link. */
function isImage(text: string, close: number): boolean {
  let depth = 0
  for (let i = close; i >= 0; i--) {
    if (text[i - 1] === '\\') continue
    if (text[i] === ']') depth++
    else if (text[i] === '[' && --depth === 0) return text[i - 1] === '!'
  }
  return false
}

/** Finds Obsidian's own syntax, and the addresses of Markdown links, from `bodyStart` on. */
export function findSyntax(source: string, bodyStart = 0): Finding[] {
  let text = blank(source.slice(0, bodyStart)) + withoutCode(source.slice(bodyStart))
  const found: Finding[] = []
  const add = (kind: SyntaxKind, start: number, end: number, more: Partial<Finding> = {}, shownFrom = start, shownTo = end) => {
    const shown = source.slice(shownFrom, shownTo).replace(/\s+/g, ' ').trim()
    found.push({
      kind, start, end, line: source.slice(0, shownFrom).split('\n').length,
      snippet: shown.length > 80 ? `${shown.slice(0, 79)}…` : shown,
      target: '', heading: '', alias: '', ...more,
    })
  }
  const take = (pattern: RegExp, each: (match: RegExpExecArray) => void) => {
    text = text.replace(pattern, (...args: unknown[]) => {
      const groups = args.slice(0, args.findIndex((a) => typeof a === 'number')) as string[]
      const index = args[groups.length] as number
      each(Object.assign(groups, { index, input: text }) as unknown as RegExpExecArray)
      return blank(groups[0]!)
    })
  }

  // One that starts a line and is never closed hides the rest of the note in Obsidian.
  take(/%%[\s\S]*?%%|^[ \t]*%%[\s\S]*/gm, (m) => add('comment', m.index, m.index + m[0].length))
  take(/(!?)\[\[([^[\]\n|]*)(?:\|([^[\]\n]*))?\]\]/g, (m) => {
    // In a table the divider is written as \|.
    const link = m[2]!.replace(/\\$/, '')
    add(m[1] ? 'embed' : 'wikilink', m.index, m.index + m[0].length, { ...split(link), alias: m[3]?.trim() ?? '' })
  })
  const brackets = text
  take(LINK_END, (m) => {
    const raw = m[1]!
    const address = raw.startsWith('<') ? raw.slice(1, -1) : raw
    if (!address || /^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(address)) return
    const start = m.index + m[0].indexOf(raw, 2)
    const { target, heading } = split(address)
    const open = brackets.lastIndexOf('[', m.index)
    add(isImage(brackets, m.index) ? 'image' : 'link', start, start + raw.length,
      { target: decode(target.replace(/\?.*$/, '').replace(/\\(?=[!-/:-@[-`{-~])/g, '')), heading },
      Math.max(0, brackets[open - 1] === '!' ? open - 1 : open), m.index + m[0].length)
  })
  take(/https?:\/\/\S+/g, () => {})
  take(/^[ \t]*(?:>[ \t]*)+\[![\w-]+\][+-]?/gm, (m) => add('callout', m.index, m.index + m[0].length))
  take(/(^|[^=\\])==(?![\s=])(?:[^\n]*?[^\s=])?==(?!=)/g, (m) => add('highlight', m.index + m[1]!.length, m.index + m[0].length))
  return found.sort((a, b) => a.start - b.start)
}
