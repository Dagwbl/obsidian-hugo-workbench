import { MarkdownView, Modal, Notice, Platform, TFile } from 'obsidian'
import { IMAGE } from '../core/content'
import { availablePath, checkInsertion, resourceAddress, resourceKind, resourceMarkdown } from '../core/resources'
import type { ResourceKind } from '../core/resources'
import type HugoWorkbenchPlugin from '../main'
import type { PageEntry } from '../types'
import { createParent } from './actions'
import { labelButton, messageOf } from './util'

export function insertResource(plugin: HugoWorkbenchPlugin, page: PageEntry) {
  const { workspace } = plugin.app
  const view = [workspace.getMostRecentLeaf(), ...workspace.getLeavesOfType('markdown')]
    .map((leaf) => leaf?.view).find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === page.path)
  if (!view || view.getMode() !== 'source') return void new Notice('Open the post in editing mode first.')
  try {
    checkInsertion(view.editor.getValue(), view.editor.posToOffset(view.editor.getCursor('from')))
    new ResourcePicker(plugin, page, view).open()
  } catch (e) { new Notice(messageOf(e)) }
}

const names = { page: 'This post', static: 'Site images and files', vault: 'Elsewhere in the vault' }

class ResourcePicker extends Modal {
  private readonly body: string
  private readonly from
  private readonly to
  private readonly staticDir
  private closed = false
  private busy = false

  constructor(private plugin: HugoWorkbenchPlugin, private page: PageEntry, private view: MarkdownView) {
    super(plugin.app)
    this.body = view.editor.getValue()
    this.from = view.editor.getCursor('from')
    this.to = view.editor.getCursor('to')
    this.staticDir = plugin.store.toVault('static')
  }

  onClose() { this.closed = true }

  onOpen() {
    const { contentEl: el, page, staticDir } = this
    const { vault } = this.app
    this.setTitle('Insert image or file')
    el.addClass('hwb-resources')
    const search = el.createEl('input', { type: 'search', placeholder: 'Find an image or file…', attr: { 'aria-label': 'Search images and files' } })
    const list = el.createDiv({ cls: 'hwb-resource-list' })
    const files: Record<ResourceKind, TFile[]> = { page: [], static: [], vault: [] }
    for (const file of vault.getFiles()) {
      const kind = resourceKind(file.path, page.bundle, staticDir)
      if (kind) files[kind].push(file)
    }
    const draw = () => {
      list.empty()
      const query = search.value.trim().toLowerCase()
      for (const group of ['page', 'static', 'vault'] as const) {
        const matches = files[group].filter((f) => f.path.toLowerCase().includes(query))
        if (!matches.length) continue
        list.createDiv({ cls: 'hwb-hint', text: `${names[group]} (${matches.length})` })
        let offset = 0
        const more = () => {
          for (const file of matches.slice(offset, offset + 24)) {
            const row = list.createEl('button', { type: 'button', cls: 'hwb-resource-row' })
            if (IMAGE.test(file.name)) row.createEl('img', { attr: { src: vault.getResourcePath(file), alt: '', loading: 'lazy' } })
            row.createSpan({ text: file.path })
            row.onclick = () => void this.choose(file, file.path, group)
          }
          offset += 24
          if (offset < matches.length) {
            const button = list.createEl('button', { type: 'button', text: 'Show more' })
            button.onclick = () => { button.remove(); more() }
          }
        }
        more()
      }
      if (!list.childElementCount) list.createDiv({ cls: 'hwb-hint', text: 'No matching images or files.' })
    }
    search.oninput = draw
    draw()
    const picker = el.createEl('input', { type: 'file', attr: { accept: '.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.svg,.pdf,.zip,.mp3,.mp4,.m4a,.mov,.webm,.wav,.flac,.ogg,.ogv,.3gp,.mkv' } })
    picker.hide()
    picker.onchange = () => {
      const file = picker.files?.[0]
      if (file) void this.choose(file, null, 'vault')
    }
    labelButton(el, 'upload', 'Choose from device…', () => picker.click())
    search.focus()
  }

  private async choose(file: TFile | File, path: string | null, kind: ResourceKind) {
    if (this.busy) return
    this.busy = true
    const { page, staticDir, plugin, contentEl: el } = this
    const { vault } = this.app
    try {
      this.verify()
      const folder = page.bundle ?? (staticDir ? staticDir + '/images' : null)
      if (kind === 'vault' && !folder) throw new Error('The static folder is outside the vault. Give this post a folder for its files first.')
      const copy = kind === 'vault'
      const dest = copy ? await availablePath(folder!, file.name, (p) => vault.adapter.exists(p)) : path!
      if (this.closed) return
      if (copy && !page.bundle && plugin.store.problem) throw new Error('Check the site folder before copying into static/images.')
      const address = resourceAddress(dest, page.bundle, staticDir, plugin.store.site)
      const image = IMAGE.test(file.name)
      el.empty()
      if (image) {
        const src = file instanceof TFile ? vault.getResourcePath(file) : URL.createObjectURL(file)
        const preview = el.createEl('img', { cls: 'hwb-resource-preview', attr: { src, alt: file.name } })
        if (!path) preview.onload = preview.onerror = () => URL.revokeObjectURL(src)
      }
      el.createDiv({ cls: 'hwb-hint', text: copy ? `Copy to ${dest}` : `Use ${dest}` })
      if (staticDir && dest.startsWith(staticDir + '/')) el.createDiv({ cls: 'hwb-notice', text: 'Static files can be public even when this post is a draft.' })
      const label = el.createEl('label', { text: image ? 'Alt text' : 'Link text' })
      const input = label.createEl('input', { type: 'text', value: this.view.editor.getRange(this.from, this.to) || (image ? '' : file.name) })
      const addressEl = el.createEl('code')
      const markdown = () => resourceMarkdown(address, input.value || (image ? '' : file.name), image)
      input.oninput = () => addressEl.setText(markdown())
      addressEl.setText(markdown())
      const error = el.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
      const actions = el.createDiv({ cls: 'modal-button-container' })
      const back = actions.createEl('button', { text: 'Back', type: 'button' })
      back.onclick = () => { el.empty(); this.onOpen() }
      const insert = actions.createEl('button', { text: copy ? 'Copy and insert' : 'Insert', type: 'button', cls: 'mod-cta' })
      insert.onclick = () => {
        back.disabled = insert.disabled = input.disabled = true
        let created = false
        const submit = async () => {
          this.verify()
          if (path && vault.getFileByPath(path) !== file) throw new Error('The file moved. Choose it again.')
          if (copy) {
            const data = file instanceof TFile ? await vault.readBinary(file) : await file.arrayBuffer()
            this.verify()
            await createParent(this.app, dest)
            this.verify()
            if (await vault.adapter.exists(dest)) throw new Error('The destination is now taken. Choose the file again.')
            this.verify()
            await vault.createBinary(dest, data)
            created = true
          }
          this.verify()
          const editor = this.view.editor
          const text = markdown()
          const offset = editor.posToOffset(this.from)
          editor.replaceRange(text, this.from, this.to)
          editor.setCursor(editor.offsetToPos(offset + text.length))
          this.close()
          if (Platform.isMobile) this.app.workspace.rightSplit.collapse()
          editor.focus()
        }
        void submit().catch((e: unknown) => {
          if (created) new Notice(`Copied to ${dest}. Reopen the picker to insert the existing file.`)
          error.setText(messageOf(e))
          back.disabled = insert.disabled = input.disabled = false
        })
      }
      input.focus()
    } catch (e) { new Notice(messageOf(e)) } finally { this.busy = false }
  }

  private verify() {
    if (this.closed || this.view.file?.path !== this.page.path || this.view.getMode() !== 'source'
      || this.view.editor.getValue() !== this.body || this.app.workspace.getActiveFile()?.path !== this.page.path
      || this.plugin.store.toVault('static') !== this.staticDir) throw new Error('The post or site changed. Reopen the picker to insert at the current cursor.')
  }
}
