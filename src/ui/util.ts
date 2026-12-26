import { moment, setIcon } from 'obsidian'
import type { Menu } from 'obsidian'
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
  if (key) container.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true })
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
const dateOf = moment as unknown as (date?: string) => Moment

export const formatDay = (date: string | undefined, pattern: string) => dateOf(date).format(pattern)

/** Formats one fixed moment, now, with moment's patterns such as YYYY-MM-DD. */
export function dateFormatter(): (pattern: string) => string {
  const now = dateOf()
  return (pattern) => now.format(pattern)
}
