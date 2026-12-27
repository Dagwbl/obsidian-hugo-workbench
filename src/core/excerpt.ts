/** The start of a text, up to the first empty line after `limit` characters that is not inside a code block. */
export function excerpt(body: string, limit: number): { text: string; more: boolean } {
  const text = body.trim()
  let fence = ''
  let end = 0
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? ''
    if (!fence) fence = mark
    else if (mark.startsWith(fence) && line.trim() === mark) fence = ''
    // One endless block must not get through either.
    if ((end >= limit && !fence && !line.trim()) || end >= limit * 3) return { text: text.slice(0, end).trimEnd(), more: true }
    end += line.length + 1
  }
  return { text, more: false }
}
