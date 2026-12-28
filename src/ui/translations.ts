import { Modal, Notice, Platform, Setting } from 'obsidian'
import type { App, TFile } from 'obsidian'
import { translationGroup } from '../core/pages'
import { canLocalizeName, translationDraft, translationTarget, verifyTranslation } from '../core/translations'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { createParent, editLeaf, openPage, saveOpenEditors } from './actions'
import { messageOf } from './util'

/** Keep Home and unrelated tabs intact. Reuse an existing pair on subsequent visits. */
export async function openTranslationPair(app: App, source: TFile, target: TFile) {
  const { workspace } = app
  const leaves = workspace.getLeavesOfType('markdown')
  const current = workspace.getMostRecentLeaf()
  const matching = (file: TFile) => leaves.filter((leaf) => leaf.getViewState().state?.file === file.path)
  const sources = matching(source)
  const left = sources.find((leaf) => leaf === current) ?? sources[0] ?? workspace.getLeaf('tab')
  if (!sources.length) await left.openFile(source, { active: true, state: { mode: 'source' } })
  await workspace.revealLeaf(left)
  await editLeaf(left, source)
  const other = matching(target).find((leaf) => leaf.parent !== left.parent && leaf.getRoot() === left.getRoot())
  const right = other ?? workspace.createLeafBySplit(left, 'vertical')
  if (!other) {
    try {
      await right.openFile(target, { active: true, state: { mode: 'source' } })
    } catch (e) {
      if (right.getViewState().type === 'empty') right.detach()
      throw e
    }
  }
  await workspace.revealLeaf(right)
  await editLeaf(right, target)
  workspace.setActiveLeaf(right, { focus: true })
}

export interface TranslationOptions {
  language: string
  filename: string
  title: string
  copy: boolean
}

/** Recheck the plan after saving outstanding edits. A stale dialog must never create a second version. */
export async function prepareTranslation(plugin: HugoWorkbenchPlugin, page: PageEntry, options: TranslationOptions, preview: ReturnType<typeof translationTarget>) {
  const { app, store } = plugin
  const { vault } = app
  const { language, filename, title, copy } = options
  const source = vault.getFileByPath(page.path)
  if (!source) throw new Error('The source moved. Reopen the language picker.')
  await saveOpenEditors(app, source)
  const original = await vault.read(source)
  const current = store.build(source.path, original)
  if (source.path !== page.path || current.language !== page.language || translationGroup(current) !== translationGroup(page)) throw new Error('The source changed. Reopen the language picker.')
  const { path, existing } = translationTarget(current, language, store.site, store.all, filename)
  if (path !== preview.path || existing !== preview.existing) throw new Error('The destination changed. Reopen the language picker.')
  if (existing) {
    const target = vault.getFileByPath(path)
    if (!target) throw new Error('The translation moved. Refresh the page list.')
    await saveOpenEditors(app, target)
    verifyTranslation(current, store.build(target.path, await vault.read(target)), language)
    return { source, target }
  }
  const text = translationDraft(original, title, copy)
  verifyTranslation(current, store.build(path, text), language)
  if (vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw new Error(`${path} already exists.`)
  await createParent(app, path)
  if (source.path !== page.path || vault.getFileByPath(page.path) !== source || await vault.read(source) !== original) throw new Error('The source changed. Review the draft again.')
  return { source, target: await vault.create(path, text) }
}

export class TranslationModal extends Modal {
  private readonly options: TranslationOptions
  private beside = !Platform.isPhone
  private busy = false

  constructor(private plugin: HugoWorkbenchPlugin, private page: PageEntry, language?: string) {
    super(plugin.app)
    const status = plugin.store.statusOf(page)
    const others = plugin.store.site.languages.filter((l) => l.key !== page.language)
    const first = others.find((l) => status.existing[l.key]) ?? others[0]
    this.options = { language: language ?? first?.key ?? '', filename: '', title: '', copy: false }
  }

  onOpen() {
    const { contentEl: el, plugin, page, options } = this
    const { store } = plugin
    const status = store.statusOf(page)
    this.setTitle('Translate post')
    el.createDiv({ cls: 'hwb-hint', text: `${page.title} · ${page.language}`, title: page.path })
    const fields = el.createEl('fieldset', { cls: 'hwb-translation' })
    const language = new Setting(fields).setName('Translate into')
    const draft = fields.createDiv()
    const path = fields.createDiv({ cls: 'hwb-path-preview', attr: { 'aria-live': 'polite' } })
    const hint = fields.createDiv({ cls: 'hwb-hint' })
    const error = fields.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const buttons = el.createDiv({ cls: 'modal-button-container' })
    const submit = buttons.createEl('button', { cls: 'mod-cta', type: 'button' })
    const cancel = buttons.createEl('button', { text: 'Cancel', type: 'button' })
    cancel.onclick = () => this.close()
    let preview: ReturnType<typeof translationTarget> | undefined
    const update = () => {
      preview = undefined
      const existing = !!status.existing[options.language]
      draft.toggle(!existing)
      submit.setText(existing ? (this.beside ? 'Open side by side' : 'Open translation') : 'Create draft')
      hint.setText(existing ? 'Opens the existing translation.' : 'Copies front matter and sets draft to true. Review the slug, URL, aliases and links before publishing.')
      try {
        preview = translationTarget(page, options.language, store.site, store.all, options.filename)
        path.setText(preview.path)
        error.empty()
      } catch (e) {
        path.empty()
        error.setText(messageOf(e))
      }
      submit.disabled = !preview
    }
    language.addDropdown((select) => {
      select.selectEl.setAttribute('aria-label', 'Translate into')
      for (const { key, label } of store.site.languages) {
        if (key !== page.language) select.addOption(key, `${label || key} · ${status.existing[key] ? 'Existing' : 'New draft'}`)
      }
      select.setValue(options.language).onChange((value) => { options.language = value; update() })
    })
    new Setting(draft).setName('Translated title').addText((input) => {
      input.inputEl.setAttribute('aria-label', 'Translated title')
      input.setPlaceholder(page.title).onChange((value) => { options.title = value })
    })
    if (canLocalizeName(page)) new Setting(draft).setName('Filename').setDesc('Optional. The translation key keeps the posts linked.').addText((input) => {
      input.inputEl.setAttribute('aria-label', 'Filename')
      input.setPlaceholder(page.pathKey.split('/').pop() ?? '').onChange((value) => { options.filename = value; update() })
    })
    new Setting(draft).setName('Start with').addDropdown((select) => {
      select.selectEl.setAttribute('aria-label', 'Start with')
      select.addOption('empty', 'Blank body').addOption('copy', 'Copy source text').onChange((value) => { options.copy = value === 'copy' })
    })
    if (!Platform.isPhone) new Setting(fields).setName('Edit side by side').addToggle((toggle) => {
      toggle.setValue(this.beside).onChange((value) => { this.beside = value; update() })
    })
    update()
    submit.onclick = () => {
      if (!preview || this.busy) return
      this.busy = fields.disabled = cancel.disabled = submit.disabled = true
      const plan = preview
      void prepareTranslation(plugin, page, { ...options }, plan).then(async ({ source, target }) => {
        this.close()
        try {
          if (this.beside) await openTranslationPair(this.app, source, target)
          else await openPage(this.app, target.path, undefined, true)
        } catch (e) {
          new Notice(`The translation is at ${target.path}. ${messageOf(e)}`)
        }
      }, (e: unknown) => {
        this.busy = fields.disabled = cancel.disabled = submit.disabled = false
        error.setText(messageOf(e))
      })
    }
  }
}
