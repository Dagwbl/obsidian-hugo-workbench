import { AbstractInputSuggest, moment, setIcon } from 'obsidian'
import type { App, Menu } from 'obsidian'
import type { Moment } from 'moment'

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const cleanDir = (dir: string) => dir.trim().replace(/\\/g, '/').replace(/^(\.?\/)+|\/+$/g, '')

export const isWebUrl = (url: string) => /^https?:\/\//i.test(url)

/** Splits a command line on spaces, keeping quoted parts together. */
export function splitArgs(line: string): string[] {
  return [...line.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map(([part]) => part.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'))
}

/** A folder and every folder above it. */
export function withAncestors(folder: string): string[] {
  const parts = folder.split('/').filter(Boolean)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

export function iconButton(parent: HTMLElement, icon: string, label: string, onClick: (evt: MouseEvent) => void): HTMLButtonElement {
  const button = parent.createEl('button', { cls: 'clickable-icon hwb-icon-button', attr: { type: 'button' } })
  setButtonIcon(button, icon, label)
  button.addEventListener('click', onClick)
  return button
}

/** A normal button with an icon before its text. */
export function labelButton(parent: HTMLElement, icon: string, text: string, onClick: (evt: MouseEvent) => void, cls = ''): HTMLButtonElement {
  const button = parent.createEl('button', { cls: `hwb-label-button ${cls}`.trim(), attr: { type: 'button' } })
  setIcon(button.createSpan({ cls: 'hwb-button-icon', attr: { 'aria-hidden': 'true' } }), icon)
  button.createSpan({ cls: 'hwb-button-text', text })
  button.addEventListener('click', onClick)
  return button
}

export function setButtonIcon(button: HTMLElement, icon: string, label: string) {
  if (button.getAttribute('aria-label') === label) return
  setIcon(button, icon)
  button.setAttribute('aria-label', label)
}

/** Rebuilds part of a view without losing keyboard focus. Focusable elements opt in with data-focus-key. */
export function keepFocus(container: HTMLElement, render: () => void) {
  const active = container.doc.activeElement
  const key = active && container.contains(active) ? active.getAttribute('data-focus-key') : null
  render()
  // Focus in a window behind the settings window would take it away from the field that is being typed in there.
  if (key && container.win === activeWindow) container.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true })
}

let names = 0
/** Names an area for screen readers. With aria-label, Obsidian would show the name as a tooltip all over it. */
export function nameArea(area: HTMLElement, name: string) {
  const id = `hwb-name-${++names}`
  area.before(createSpan({ text: name, attr: { id, hidden: 'true' } }))
  area.setAttribute('aria-labelledby', id)
}

export function showMenu(menu: Menu, button: HTMLElement, evt: MouseEvent) {
  // Keyboard clicks have no pointer position.
  if (evt.detail === 0) {
    const box = button.getBoundingClientRect()
    menu.showAtPosition({ x: box.left, y: box.bottom }, button.doc)
  } else menu.showAtMouseEvent(evt)
}

/** Percent-encoded Chinese and the like, shown as text. */
export function readableUrl(url: string): string {
  try { return decodeURI(url) } catch { return url }
}

// Obsidian's types export moment in a form that cannot be called.
export const dateOf = moment as unknown as (date?: string | number) => Moment

export const formatDay = (date: string | undefined, pattern: string) => dateOf(date).format(pattern)

/** Formats one fixed moment, now, with moment's patterns such as YYYY-MM-DD. */
export function dateFormatter(): (pattern: string) => string {
  const now = dateOf()
  return (pattern) => now.format(pattern)
}

/** Offers paths while typing. With `list`, the field holds several, separated by commas. */
export class PathSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, private readonly input: HTMLInputElement, private readonly paths: () => string[], private readonly list: boolean) { super(app, input) }

  /** What was typed before the last comma, and after it. */
  private split(): [before: string[], last: string] {
    const parts = this.list ? this.input.value.split(',').map((part) => part.trim()) : [this.input.value.trim()]
    return [parts.slice(0, -1).filter(Boolean), parts.at(-1) ?? '']
  }

  getSuggestions() {
    const [before, last] = this.split()
    const text = last.toLowerCase()
    return this.paths().filter((path) => path && path !== '/' && path !== last && !before.includes(path) && path.toLowerCase().includes(text)).sort((a, b) => a.localeCompare(b))
  }

  renderSuggestion(path: string, el: HTMLElement) { el.setText(path) }

  selectSuggestion(path: string) {
    const [before] = this.split()
    this.setValue([...before, path].join(', '))
    // Saves it the same way as typing does.
    this.input.trigger('input')
    this.close()
  }
}
