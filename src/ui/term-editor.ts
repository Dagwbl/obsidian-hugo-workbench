import { getField } from '../core/frontmatter'
import { termChoices, updateTerms } from '../core/properties'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry, ParsedFrontMatter } from '../types'
import { saveOpenEditors } from './actions'
import { iconButton, messageOf } from './util'

export function renderTerms(row: HTMLElement, plugin: HugoWorkbenchPlugin, page: PageEntry, fm: ParsedFrontMatter, group: string, locked: boolean, refresh: () => void) {
  const terms = page.terms[group] ?? []
  let original = getField(fm.data, group)
  const display = (values: string[]) => {
    row.empty()
    row.createSpan({ cls: values.length ? 'hwb-url' : 'hwb-url hwb-hint', text: values.join(', ') || 'Not set' })
    if (locked) return
    const button = iconButton(row, 'pencil', `Edit ${group}`, () => edit(values))
    button.dataset.focusKey = `terms-${group}`
    return button
  }

  const edit = (values: string[]) => {
    const { vault } = plugin.app
    const file = vault.getFileByPath(page.path)
    const selected = [...values]
    const known = [...new Set(plugin.store.content.pages.flatMap((p) => p.terms[group] ?? []))].sort((a, b) => a.localeCompare(b))
    row.empty()
    const editor = row.createEl('fieldset', { cls: 'hwb-term-editor', attr: { 'aria-label': `Edit ${group}` } })
    const chips = editor.createDiv({ cls: 'hwb-term-options' })
    const input = editor.createEl('input', { type: 'text', placeholder: 'Find or add…', attr: { 'aria-label': `Find or add to ${group}` } })
    const choices = editor.createDiv({ cls: 'hwb-term-options' })
    const error = editor.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const actions = editor.createDiv({ cls: 'hwb-term-options' })
    const save = actions.createEl('button', { text: 'Save', cls: 'mod-cta', type: 'button' })
    const cancel = actions.createEl('button', { text: 'Cancel', type: 'button' })

    const add = (value: string) => {
      selected.push(value)
      input.value = ''
      draw()
      input.focus()
    }
    const suggest = () => {
      choices.empty()
      const { add: value, suggestions } = termChoices(known, selected, input.value)
      if (value) choices.createEl('button', { text: `+ ${value}`, type: 'button' }).onclick = () => add(value)
      for (const term of suggestions) choices.createEl('button', { text: term, type: 'button' }).onclick = () => add(term)
      error.setText(input.value.trim() && !value ? 'Already added' : '')
    }
    const draw = () => {
      chips.empty()
      selected.forEach((term, index) => {
        chips.createEl('button', { type: 'button', text: `${term} ×`, cls: 'is-selected', attr: { 'aria-label': `Remove ${term}` } }).onclick = () => {
          selected.splice(index, 1)
          draw()
          input.focus()
        }
      })
      suggest()
    }
    const close = (next: string[]) => {
      // Keep other inline edits intact until the last editor closes.
      if (!row.contains(editor)) return
      display(next)?.focus({ preventScroll: true })
      refresh()
    }
    cancel.onclick = () => close(values)
    input.oninput = suggest
    editor.onkeydown = (event) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel.click()
      } else if (event.key === 'Enter' && event.target === input) {
        event.preventDefault()
        const { add: value } = termChoices(known, selected, input.value)
        if (value) add(value)
        else if (!input.value.trim()) save.click()
      }
    }
    save.onclick = () => {
      const { add: value } = termChoices(known, selected, input.value)
      const next = value ? [...selected, value] : selected
      editor.disabled = true
      const submit = async () => {
        if (!file) throw new Error('This post has moved.')
        await saveOpenEditors(plugin.app, file)
        if (file.path !== page.path || vault.getFileByPath(page.path) !== file) throw new Error('This post has moved.')
        let changed = false
        await vault.process(file, (text) => {
          const updated = updateTerms(text, group, original, next)
          changed = updated !== text
          return updated
        })
        if (changed) original = next
        close(next)
      }
      void submit().catch((e: unknown) => {
        editor.disabled = false
        error.setText(messageOf(e))
      })
    }
    draw()
    input.focus()
  }
  display(terms)
}
