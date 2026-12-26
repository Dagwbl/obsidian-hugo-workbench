import { Modal, Notice } from 'obsidian'
import { planOrder } from '../core/collections'
import type { Collection } from '../core/collections'
import { setFrontMatterValue } from '../core/frontmatter'
import type HugoWorkbenchPlugin from '../main'
import { saveOpenEditors } from './actions'
import { messageOf } from './util'

interface Change { path: string; weight: number }

/** Puts a collection right before another one, or last. Hugo keeps the order as a weight in the page of each. */
export async function reorder(plugin: HugoWorkbenchPlugin, siblings: Collection[], moved: string, before: string | null) {
  const { collections } = plugin.store.content
  const versions = (folder: string) => collections.filter((p) => p.folder === folder)
  const plan = planOrder(siblings.map(({ folder }) => ({ folder, weights: versions(folder).map((p) => p.weight) })), moved, before)
  const changes = plan.flatMap(({ folder, weight }) => versions(folder).filter((p) => p.weight !== weight).map(({ path }) => ({ path, weight })))
  if (!changes.length) return
  // The pages of the others changing too is not what one expects from moving one.
  if (plan.some(({ folder }) => folder !== moved)) new ReorderModal(plugin, changes).open()
  else await setWeights(plugin, changes)
}

async function setWeights({ app }: HugoWorkbenchPlugin, changes: Change[]) {
  try {
    const files = changes.map(({ path, weight }) => {
      const file = app.vault.getFileByPath(path)
      if (!file) throw new Error(`${path} no longer exists.`)
      return { file, weight }
    })
    // Tries all of them first, because half an order is worse than the old one.
    for (const { file, weight } of files) {
      await saveOpenEditors(app, file)
      const text = await app.vault.read(file)
      try { setFrontMatterValue(text, 'weight', weight) } catch (e) { throw new Error(`${file.path}: ${messageOf(e)}`) }
    }
    for (const { file, weight } of files) await app.vault.process(file, (text) => setFrontMatterValue(text, 'weight', weight))
  } catch (e) {
    new Notice(`The order was not saved. ${messageOf(e)}`)
  }
}

class ReorderModal extends Modal {
  constructor(private readonly plugin: HugoWorkbenchPlugin, private readonly changes: Change[]) { super(plugin.app) }

  onOpen() {
    const { contentEl, changes } = this
    this.setTitle('Save this order?')
    contentEl.createEl('p', { text: `Hugo sorts collections by the weight in their pages. To put this one here, ${changes.length} files get a new weight:` })
    const list = contentEl.createEl('ul', { cls: 'hwb-weights' })
    for (const { path, weight } of changes) {
      const item = list.createEl('li')
      item.createSpan({ text: path })
      item.createSpan({ cls: 'hwb-weight', text: String(weight) })
    }
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
    const save = buttons.createEl('button', { text: 'Save order', cls: 'mod-cta', attr: { type: 'button' } })
    save.addEventListener('click', () => {
      this.close()
      void setWeights(this.plugin, changes)
    })
    buttons.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close())
    window.setTimeout(() => save.focus(), 0)
  }

  onClose() { this.contentEl.empty() }
}
