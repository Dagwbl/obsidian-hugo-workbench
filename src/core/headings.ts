import { withoutCode } from './syntax'

/** The id Hugo gives a heading by default. */
export function headingId(heading: string): string {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-')
}

/** Source-visible anchors, including repeated headings and explicit Goldmark IDs. */
export function headingIds(body: string): Set<string> {
  const ids = new Set<string>()
  const next = new Map<string, number>()
  const lines = body.split('\n')
  const visible = withoutCode(body).split('\n')
  for (const [i, line] of visible.entries()) {
    for (const m of line.matchAll(/<[a-z][^<>]*?\s(?:id|name)\s*=\s*["']([^"']+)["']/gi)) ids.add(m[1]!)
    const atx = /^ {0,3}#{1,6}(?:[ \t]+|$)/.exec(line)
    const setext = line.trim() && /^ {0,3}(?:=+|-+)\s*$/.test(visible[i + 1] ?? '')
    if (!atx && !setext) continue
    const heading = lines[i]!.replace(/^ {0,3}#{1,6}[ \t]+/, '').trim().replace(/\s+#+$/, '')
    const attrs = /\{([^{}]*)\}$/.exec(heading)
    const explicit = /(?:^|\s)#([^\s}]+)/.exec(attrs?.[1] ?? '')?.[1]
    if (explicit) {
      ids.add(explicit)
      continue
    }
    const title = heading.slice(0, attrs?.index)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<\/?[a-z][^<>]*>/gi, '')
      .replace(/(^|\s)(_+)([^_]+)\2(?=\s|$)/g, '$1$3')
    const base = headingId(title) || 'heading'
    let id = base
    let n = next.get(base) ?? 1
    while (ids.has(id)) id = `${base}-${n++}`
    next.set(base, n)
    ids.add(id)
  }
  return ids
}
