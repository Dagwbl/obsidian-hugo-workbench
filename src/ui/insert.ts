import { Component, debounce, EditorSuggest, MarkdownView, Notice, Platform } from 'obsidian'
import type { Editor, EditorPosition, EditorSuggestContext, EditorSuggestTriggerInfo, TFile } from 'obsidian'
import { describeShortcode, shortcodeTyping, writeShortcode } from '../core/shortcodes'
import type { Insertion, Shortcode, ShortcodeTyping } from '../core/shortcodes'
import type HugoWorkbenchPlugin from '../main'
import { insertResource } from './resources'
import { labelButton, keepFocus, messageOf, nameArea } from './util'

const sourceOf = ({ from, module }: Shortcode) => (from === 'site' ? 'Your site' : from === 'hugo' ? 'Hugo' : module ?? 'Your theme')

/** Those whose name starts with the text first, then those that only contain it. */
function matching(shortcodes: Shortcode[], text: string): Shortcode[] {
  const wanted = text.trim().toLowerCase()
  const starts = (s: Shortcode) => s.name.toLowerCase().startsWith(wanted)
  return [...shortcodes.filter(starts), ...shortcodes.filter((s) => !starts(s) && s.name.toLowerCase().includes(wanted))]
}

function put(editor: Editor, { text, cursor }: Insertion, from: EditorPosition, to: EditorPosition) {
  editor.replaceRange(text, from, to)
  editor.setCursor(editor.offsetToPos(editor.posToOffset(from) + cursor))
}

/** The part of a line after the cursor that Obsidian or the user already closed the tag with. */
const closing = (rest: string) => /^\s*(?:[>%]?\}\}|[>%]?\})?/.exec(rest)![0].length

const isBlank = (text: string) => !text.trim()

interface Choice { shortcode?: Shortcode; param?: string }

/** Offers shortcodes after "{{<" or "{{%", and then their parameters. */
export class ShortcodeSuggest extends EditorSuggest<Choice> {
  private typing: ShortcodeTyping | null = null

  constructor(private readonly plugin: HugoWorkbenchPlugin) {
    super(plugin.app)
    this.limit = 50
  }

  onTrigger(cursor: EditorPosition, editor: Editor, file: TFile | null): EditorSuggestTriggerInfo | null {
    if (!file || !this.plugin.store.isContent(file.path)) return null
    this.typing = shortcodeTyping(editor.getLine(cursor.line).slice(0, cursor.ch))
    return this.typing && { start: { line: cursor.line, ch: this.typing.start }, end: cursor, query: this.typing.query }
  }

  async getSuggestions({ query }: EditorSuggestContext): Promise<Choice[]> {
    const inside = this.typing?.inside
    const shortcodes = await this.plugin.store.shortcodes()
    if (!inside) return matching(shortcodes, query).map((shortcode) => ({ shortcode }))
    const params = shortcodes.find((s) => s.name === inside.name)?.params ?? []
    return params.filter((param) => !inside.used.includes(param) && param.toLowerCase().startsWith(query.toLowerCase())).map((param) => ({ param }))
  }

  renderSuggestion({ shortcode, param }: Choice, el: HTMLElement) {
    el.addClass('hwb-shortcode')
    el.createSpan({ cls: 'hwb-shortcode-name', text: shortcode?.name ?? param })
    if (shortcode) el.createSpan({ cls: 'hwb-shortcode-takes', text: describeShortcode(shortcode) })
  }

  selectSuggestion({ shortcode, param }: Choice) {
    const { context, typing } = this
    if (!context || !typing) return
    const { editor, start, end } = context
    const line = editor.getLine(end.line)
    if (param) {
      const next = line[end.ch]
      put(editor, { text: `${param}=""${next && !/\s/.test(next) ? ' ' : ''}`, cursor: param.length + 2 }, start, end)
    } else if (shortcode) {
      const open = line.lastIndexOf('{{', start.ch)
      const to = end.ch + closing(line.slice(end.ch))
      const ownLine = isBlank(line.slice(0, open)) && isBlank(line.slice(to))
      put(editor, writeShortcode(shortcode, { ownLine, percent: typing.percent }), { line: end.line, ch: open }, { line: end.line, ch: to })
    }
    this.close()
  }
}

/** Puts a shortcode at the cursor of the note that is open, around what is selected. */
function insertShortcode(plugin: HugoWorkbenchPlugin, shortcode: Shortcode) {
  const { workspace } = plugin.app
  const path = workspace.getActiveFile()?.path
  const views = [workspace.getMostRecentLeaf(), ...workspace.getLeavesOfType('markdown')].map((leaf) => leaf?.view)
  const view = views.find((v): v is MarkdownView => v instanceof MarkdownView && v.file?.path === path)
  if (!view || view.getMode() !== 'source') {
    new Notice('Switch the note to editing first.')
    return
  }
  const { editor } = view
  const from = editor.getCursor('from')
  const to = editor.getCursor('to')
  const ownLine = isBlank(editor.getLine(from.line).slice(0, from.ch)) && isBlank(editor.getLine(to.line).slice(to.ch))
  put(editor, writeShortcode(shortcode, { selection: editor.getSelection(), ownLine }), from, to)
  // On a phone the panel covers the note.
  if (Platform.isMobile) workspace.rightSplit.collapse()
  editor.focus()
}

/** The shortcodes of the site, to insert with a click. */
export class InsertPanel extends Component {
  private readonly search: HTMLInputElement
  private readonly listEl: HTMLElement
  private shortcodes: Shortcode[] = []
  private readonly refresh = debounce(() => void this.update(), 300)

  constructor(el: HTMLElement, private readonly plugin: HugoWorkbenchPlugin) {
    super()
    el.addClass('hwb-insert')
    labelButton(el, 'image-plus', 'Insert image or file…', () => {
      const page = plugin.store.get(plugin.app.workspace.getActiveFile()?.path ?? '')
      if (page) insertResource(plugin, page)
    }).addEventListener('mousedown', (event) => event.preventDefault())
    this.search = el.createEl('input', { type: 'search', placeholder: 'Insert a shortcode…', attr: { 'aria-label': 'Find a shortcode', spellcheck: 'false' } })
    this.search.addEventListener('input', () => this.render())
    this.search.addEventListener('keydown', (evt) => {
      if (evt.isComposing) return
      const [first] = matching(this.shortcodes, this.search.value)
      if (evt.key === 'Enter' && first) {
        evt.preventDefault()
        this.insert(first)
      }
    })
    this.listEl = el.createDiv({ cls: 'hwb-insert-list', attr: { role: 'group' } })
    nameArea(this.listEl, 'Shortcodes')
  }

  onload() {
    this.register(this.plugin.store.onChange(this.refresh))
    void this.update()
  }

  onunload() { this.refresh.cancel() }

  private async update() {
    try {
      this.shortcodes = await this.plugin.store.shortcodes()
      this.render()
    } catch (e) {
      this.listEl.setText(`The shortcodes could not be read. ${messageOf(e)}`)
    }
  }

  private insert(shortcode: Shortcode) {
    this.search.value = ''
    this.render()
    insertShortcode(this.plugin, shortcode)
  }

  private signature = ''

  private render() {
    const searching = !isBlank(this.search.value)
    const shown = matching(this.shortcodes, this.search.value)
    const signature = JSON.stringify([searching, shown])
    if (signature === this.signature) return
    this.signature = signature
    keepFocus(this.listEl, () => {
      this.listEl.empty()
      if (!shown.length) this.listEl.createDiv({ cls: 'hwb-hint', text: 'No shortcode has this name.' })
      let last = ''
      let group = searching ? this.listEl.createDiv({ cls: 'hwb-shortcodes' }) : null
      for (const shortcode of shown) {
        // The best match comes first when searching, whoever made it.
        const source = sourceOf(shortcode)
        if (!group || (!searching && source !== last)) {
          last = source
          this.listEl.createDiv({ cls: 'hwb-filter-label', text: source })
          group = this.listEl.createDiv({ cls: 'hwb-shortcodes' })
        }
        const takes = describeShortcode(shortcode)
        const button = group.createEl('button', { cls: 'hwb-shortcode-button', text: shortcode.name, attr: { type: 'button', 'data-focus-key': shortcode.name } })
        if (takes) button.setAttribute('aria-label', `${shortcode.name}: ${takes}`)
        // Keeps the cursor and the selection of the note in sight.
        button.addEventListener('mousedown', (evt) => evt.preventDefault())
        button.addEventListener('click', () => this.insert(shortcode))
      }
    })
  }
}
