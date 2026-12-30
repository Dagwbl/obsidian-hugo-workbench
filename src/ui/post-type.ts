import { ButtonComponent, Modal, Notice, Setting } from 'obsidian'
import { buildPage } from '../core/pages'
import { appendEntry, fill, newTypeId, postPlace, postTypeProblem } from '../core/post-types'
import type { PostType } from '../core/post-types'
import type HugoWorkbenchPlugin from '../main'
import { createPage, openPage, saveOpenEditors } from './actions'
import { newPostPath, NewPostModal } from './new-post'
import { dateFormatter, messageOf } from './util'

/** Asks for a title, or opens the page at once, creating it if needed. */
export function startPost(plugin: HugoWorkbenchPlugin, type: PostType) {
  if (type.askTitle) new NewPostModal(plugin, { type }).open()
  else {
    openOrCreate(plugin, type).then((path) => openPage(plugin.app, path), (e: unknown) => {
      new Notice(`${type.name} was not created. ${messageOf(e)}`)
    })
  }
}

const creating = new Map<string, Promise<string>>()

/** The page this type means right now, such as today's diary. An existing one counts in any language. */
async function openOrCreate(plugin: HugoWorkbenchPlugin, type: PostType): Promise<string> {
  const { store } = plugin
  if (!store.ready) throw new Error('Your pages are still being read. Try again in a moment.')
  const { folder, name } = postPlace(type, '', dateFormatter())
  const { site } = store
  const language = site.languages.some((l) => l.key === type.language) ? type.language : site.defaultLanguage
  const path = newPostPath(site, language, folder, name)
  const { pathKey } = buildPage(path, '', site)
  const bundleKey = `${pathKey}/index`
  const existing = store.all.filter((p) => p.pathKey === pathKey || p.pathKey === bundleKey)
  const found = existing.find((p) => p.language === language) ?? existing[0]
  if (found) return found.path
  // A second click must not start Hugo again.
  const running = creating.get(path)
  if (running) return running
  const job = createPage(plugin, path, type.archetype).then(() => path).finally(() => creating.delete(path))
  creating.set(path, job)
  return job
}

/** Adds a few lines to the current page of a type, such as today's diary. */
export class AddEntryModal extends Modal {
  constructor(private readonly plugin: HugoWorkbenchPlugin, private readonly type: PostType) { super(plugin.app) }

  onOpen() {
    const { contentEl, type } = this
    this.setTitle(`Add to ${type.name}`)
    const input = contentEl.createEl('textarea', { cls: 'hwb-entry', attr: { 'aria-label': 'Text', rows: '5' } })
    const errorEl = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
    const add = new ButtonComponent(buttons).setButtonText('Add').setCta().setDisabled(true)
    new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => this.close())

    let busy = false
    const submit = async () => {
      const text = input.value.trim()
      if (busy || !text) return
      busy = true
      add.setDisabled(true)
      try {
        // The time the entry was written, not the time the page took to create.
        const entry = fill(type.entry, dateFormatter(), { text })
        const path = await openOrCreate(this.plugin, type)
        const file = this.app.vault.getFileByPath(path)
        if (!file) throw new Error(`${path} no longer exists.`)
        await saveOpenEditors(this.app, file)
        await this.app.vault.process(file, (source) => appendEntry(source, entry))
        this.close()
        await openPage(this.app, path)
      } catch (e) {
        busy = false
        add.setDisabled(false)
        errorEl.setText(`Nothing was added. ${messageOf(e)}`)
      }
    }
    add.onClick(() => void submit())
    input.addEventListener('input', () => { add.setDisabled(busy || !input.value.trim()) })
    input.addEventListener('keydown', (evt) => {
      if (evt.key !== 'Enter' || !(evt.metaKey || evt.ctrlKey) || evt.isComposing) return
      evt.preventDefault()
      void submit()
    })
    window.setTimeout(() => input.focus(), 0)
  }

  onClose() { this.contentEl.empty() }
}

const NEW_TYPE: PostType = { id: '', name: '', icon: '', path: 'posts/{{title}}', archetype: '', language: '', askTitle: true, entry: '' }

/** Edits a post type. Saves null when it is deleted. */
export class PostTypeModal extends Modal {
  private readonly draft: PostType
  private exampleEl!: HTMLElement
  private errorEl!: HTMLElement
  private saveButton!: ButtonComponent

  constructor(
    private readonly plugin: HugoWorkbenchPlugin,
    private readonly type: PostType | null,
    private readonly save: (type: PostType | null) => void,
    private readonly mode: 'custom' | 'detected' = 'custom',
  ) {
    super(plugin.app)
    this.draft = { ...(type ?? NEW_TYPE) }
  }

  onOpen() {
    const { contentEl, draft, plugin } = this
    const { languages } = plugin.store.site
    this.setTitle(this.type ? `Edit ${this.type.name}` : 'New post type')
    if (this.mode === 'detected') contentEl.createEl('p', { text: 'Saving this shortcut makes it a custom post type.' })
    this.text(contentEl, 'Name', 'Such as Diary.', 'name')
    this.text(contentEl, 'Icon', 'An emoji, if you like.', 'icon')
    // The example says more about the pattern than a description can, so it stands right below it.
    const file = this.text(contentEl, 'File', 'Inside the content folder. {{title}} is the title; dates look like {{YYYY-MM-DD}} or {{HHmm}}.', 'path')
    file.settingEl.addClass('hwb-stacked')
    this.exampleEl = file.settingEl.createDiv({ cls: 'hwb-path-preview', attr: { 'aria-live': 'polite' } })
    new Setting(contentEl).setName('Ask for a title').setDesc('Turn this off to open or create the page at once, as for a diary.').addToggle((toggle) => {
      toggle.toggleEl.setAttribute('aria-label', 'Ask for a title')
      toggle.setValue(draft.askTitle).onChange((value) => {
        draft.askTitle = value
        this.changed()
      })
    })
    this.text(contentEl, 'Add text as', 'Adds a button that puts text at the end of the page, such as ### {{HH:mm}} {{text}}. Leave empty for no button.', 'entry')

    const more = contentEl.createEl('details', { cls: 'hwb-more-options' })
    more.open = !!(draft.archetype || draft.language)
    more.createEl('summary', { text: 'More options' })
    this.text(more, 'Archetype', 'The Hugo template to start from, such as diary for archetypes/diary.md. Leave empty to let Hugo choose by folder.', 'archetype')
    if (languages.length > 1) {
      new Setting(more).setName('Language').addDropdown((dropdown) => {
        dropdown.selectEl.setAttribute('aria-label', 'Language')
        dropdown.addOption('', 'Default language of the site')
        for (const { key, label } of languages) dropdown.addOption(key, label || key)
        dropdown.setValue(draft.language).onChange((value) => {
          draft.language = value
          this.changed()
        })
      })
    }

    this.errorEl = contentEl.createDiv({ cls: 'hwb-error', attr: { role: 'alert' } })
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' })
    if (this.type && this.mode === 'custom') new ButtonComponent(buttons).setButtonText('Delete').setClass('mod-warning').onClick(() => this.finish(null)).setTooltip('Delete this custom post type. Your posts are not touched')
    this.saveButton = new ButtonComponent(buttons).setButtonText('Save').setCta().onClick(() => this.finish({
      ...draft, name: draft.name.trim(), id: draft.id || newTypeId(draft.name, plugin.settings.postTypes.map((t) => t.id)),
    }))
    new ButtonComponent(buttons).setButtonText('Cancel').onClick(() => this.close())
    this.changed()
  }

  onClose() { this.contentEl.empty() }

  private text(parent: HTMLElement, name: string, desc: string, key: 'name' | 'icon' | 'path' | 'archetype' | 'entry') {
    return new Setting(parent).setName(name).setDesc(desc).addText((text) => {
      text.inputEl.setAttribute('aria-label', name)
      if (key === 'path' || key === 'entry') text.inputEl.addClass('hwb-wide-input')
      text.setValue(this.draft[key]).onChange((value) => {
        this.draft[key] = key === 'entry' ? value : value.trim()
        this.changed()
      })
    })
  }

  private changed() {
    const { site } = this.plugin.store
    const format = dateFormatter()
    const problem = postTypeProblem(this.draft, format)
    if (!problem) {
      const { folder, name } = postPlace(this.draft, 'my title', format)
      this.exampleEl.setText(`For example: ${newPostPath(site, this.draft.language || site.defaultLanguage, folder, name)}`)
    } else this.exampleEl.setText('')
    // An untouched form is not a mistake.
    this.errorEl.setText(problem && this.draft.name ? problem : '')
    this.saveButton.setDisabled(!!problem)
  }

  private finish(type: PostType | null) {
    this.close()
    this.save(type)
  }
}
