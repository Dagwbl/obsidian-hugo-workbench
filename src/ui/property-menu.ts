import { MarkdownView, Modal, Notice, SuggestModal } from 'obsidian'
import type { TFile } from 'obsidian'
import { slugify } from '../core/checks'
import { asText, getField } from '../core/frontmatter'
import { EDITS, localTime, propertyAction, readProperty, timestamp, updateProperty } from '../core/properties'
import type { Editable } from '../core/properties'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { openPage, saveOpenEditors } from './actions'
import { messageOf } from './util'

type Action = NonNullable<ReturnType<typeof propertyAction>>

/** A Bases property belongs to a column. Never infer a target note from the last active tab. */
export function addPropertyMenu(plugin: HugoWorkbenchPlugin) {
  const { app, store } = plugin
  plugin.registerEvent(app.workspace.on('property-menu', (menu, properties, source) => {
    if (!store.ready) return
    const action = propertyAction(properties, store.site)
    if (!action || (action.kind === 'check' && !store.cli)) return
    const note = source === 'property-editor'
    if (!note && source !== 'bases-table-header' && source !== 'bases-edit-property') return
    const file = note ? app.workspace.getActiveViewOfType(MarkdownView)?.file : null
    if (note && (!file || !store.get(file.path))) return
    const path = file?.path
    const label = !note && action.kind === 'edit' ? `Choose post to ${action.label.toLowerCase()}` : action.label
    menu.addItem((item) => item.setTitle(`Hugo · ${label}…`).setIcon('newspaper').onClick(async () => {
      try {
        if (file) {
          if (file.path !== path || app.workspace.getActiveViewOfType(MarkdownView)?.file !== file) throw new Error('Open the property menu again on the intended note.')
          if (action.kind !== 'edit') await saveOpenEditors(app, file)
        }
        if (action.kind === 'check') return await checkPaths(plugin)
        if (action.kind === 'edit' && file) return await edit(plugin, file, action.key)
        await browse(plugin, action, file)
      } catch (e) { new Notice(messageOf(e)) }
    }))
  }))
}

async function checkPaths(plugin: HugoWorkbenchPlugin) {
  const { cli } = plugin.store
  if (!cli) throw new Error(plugin.store.problem ?? 'Hugo is unavailable.')
  const modal = new Modal(plugin.app)
  modal.setTitle('Duplicate output paths')
  const status = modal.contentEl.createEl('p', { text: 'Checking the site with Hugo…', attr: { role: 'status' } })
  modal.open()
  try {
    const warnings = await cli.duplicatePaths()
    status.setText(warnings.length ? warnings.join('\n') : 'Hugo reported no duplicate output paths.')
    modal.contentEl.createEl('p', { cls: 'hwb-hint', text: 'This checks the entire publication build, including redirects. Drafts and other excluded pages are skipped.' })
  } catch (e) {
    status.addClass('hwb-error')
    status.setText(messageOf(e))
  }
}

interface Result { page: PageEntry; detail: string; file: TFile }

async function browse(plugin: HugoWorkbenchPlugin, action: Exclude<Action, { kind: 'check' }>, source?: TFile | null) {
  const { app, store } = plugin
  const field = (file: TFile, key: string) => getField(app.metadataCache.getFileCache(file)?.frontmatter ?? {}, key)
  const translation = action.kind === 'translations' && source ? store.build(source.path, await app.vault.cachedRead(source)).translationKey : ''
  if (source && action.kind === 'translations' && !translation) throw new Error('Set a translation key first.')
  const results: Result[] = []
  for (const page of store.all) {
    const file = app.vault.getFileByPath(page.path)
    if (!file) continue
    let detail: string
    if (action.kind === 'terms') {
      detail = page.terms[action.group]?.join(', ') ?? ''
      if (!detail) continue
    } else if (action.kind === 'translations') {
      detail = page.translationKey
      if (!detail || (translation && detail !== translation) || source === file) continue
    } else {
      const value = field(file, action.key)
      if (value === undefined) continue
      detail = asText(value)
    }
    results.push({ page, file, detail })
  }
  const picker = new PostPicker(plugin, results, action.kind === 'edit' ? action.key : undefined)
  picker.setPlaceholder(translation ? `Translations of ${translation}` : action.label)
  picker.emptyStateText = translation ? 'No other posts with this translation key.' : 'No matching Hugo posts.'
  picker.open()
}

class PostPicker extends SuggestModal<Result> {
  constructor(private plugin: HugoWorkbenchPlugin, private results: Result[], private key?: Editable) { super(plugin.app) }

  getSuggestions(query: string) {
    const term = query.trim().toLowerCase()
    return this.results.filter(({ page, detail }) => [page.title, page.path, detail].some((s) => s.toLowerCase().includes(term)))
  }

  renderSuggestion({ page, detail }: Result, el: HTMLElement) {
    el.createDiv({ text: page.title })
    el.createDiv({ cls: 'hwb-hint', text: [detail, page.path].filter(Boolean).join(' · ') })
  }

  onChooseSuggestion({ file, page }: Result) {
    if (file.path !== page.path) return void new Notice('The file was moved. Open the menu again.')
    if (this.key) void edit(this.plugin, file, this.key).catch((e: unknown) => new Notice(messageOf(e)))
    else void openPage(this.app, file.path)
  }
}

async function edit(plugin: HugoWorkbenchPlugin, file: TFile, key: Editable) {
  const { app, store } = plugin
  const path = file.path
  await saveOpenEditors(app, file)
  const page = store.get(path)
  if (!page || app.vault.getFileByPath(path) !== file) throw new Error('This file is no longer a Hugo page.')
  const { data, value } = readProperty(await app.vault.read(file), key)
  const raw = asText(value)
  const modal = new Modal(app)
  modal.setTitle(EDITS[key])
  const { contentEl } = modal
  contentEl.createDiv({ cls: 'hwb-path-preview', text: path })
  const info = (text: string) => contentEl.createEl('p', { cls: 'hwb-hint', text })
  const draft = /^(true|t|1)$/i.test(asText(getField(data, 'draft')))
  let next: () => boolean | string
  let label = 'Save'
  if (key === 'draft') {
    if (raw && !/^(true|false|t|f|1|0)$/i.test(raw)) throw new Error('Set draft to true or false in Properties first.')
    label = draft ? 'Clear draft status' : 'Mark as draft'
    info(draft ? 'This post can go live on the next build if its dates allow. Nothing will be pushed.' : 'Hugo will omit this post from the next normal build.')
    next = () => !draft
  } else if (key === 'slug') {
    const row = contentEl.createDiv({ cls: 'hwb-buttons' })
    const input = row.createEl('input', { type: 'text', value: raw, attr: { 'aria-label': 'Slug' } })
    row.createEl('button', { text: 'Use title', attr: { type: 'button' } }).onclick = () => {
      input.value = slugify(asText(getField(data, 'title')) || page.title)
      preview()
      input.focus()
    }
    const hint = info('')
    const preview = () => {
      const url = page.permalink
      const slug = input.value.trim()
      const current = url ? `Current address: ${url}. ` : ''
      if (getField(data, 'url')) return hint.setText(current + 'The url property overrides the slug.')
      if (!url || !slug || !raw || /[/#?]/.test(slug)) return hint.setText(current + 'Hugo determines the final address when it builds.')
      const match = /([^/]+)(\/?)$/.exec(url)
      hint.setText(current + (match && match[1] === encodeURIComponent(raw)
        ? `Estimated address: ${url.slice(0, match.index)}${encodeURIComponent(slug)}${match[2]}`
        : 'The permalink pattern determines the final address.'))
    }
    input.oninput = preview
    preview()
    info('Changing the slug does not create a redirect.')
    next = () => input.value.trim()
  } else {
    info(`Choose a time on this device. Current ${key}: ${raw || 'unset'}.`)
    const input = contentEl.createEl('input', { attr: { type: 'datetime-local', step: '1', 'aria-label': EDITS[key] } })
    input.value = localTime(raw)
    const initial = input.value
    if (key === 'expiryDate') info(store.site.buildExpired ? 'This site builds expired pages.' : 'The post leaves the site on the first build after this time.')
    else {
      if (draft) info('This post will remain a draft until you clear draft status.')
      if (key === 'date' && getField(data, 'publishDate')) info('This post has a separate publishDate.')
      info(store.site.buildFuture ? 'This site builds future posts.' : 'Publishing requires a site build. Saving a date does not schedule a build.')
    }
    next = () => initial && input.value === initial ? raw : timestamp(input.value)
  }
  const error = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
  const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
  const save = buttons.createEl('button', { cls: 'mod-cta', text: label, attr: { type: 'button' } })
  const cancel = buttons.createEl('button', { text: 'Cancel', attr: { type: 'button' } })
  cancel.onclick = () => modal.close()
  save.addEventListener('click', () => void submit())
  async function submit() {
    if (save.disabled) return
    save.disabled = cancel.disabled = true
    try {
      const proposed = next()
      if (proposed === value) return modal.close()
      await saveOpenEditors(app, file)
      if (file.path !== path || app.vault.getFileByPath(path) !== file || !store.get(path)) throw new Error('This file moved or left the site. Reopen its property menu.')
      await app.vault.process(file, (text) => updateProperty(text, key, value, proposed))
      modal.close()
    } catch (e) {
      error.setText(messageOf(e))
      save.disabled = cancel.disabled = false
    }
  }
  modal.open()
}
