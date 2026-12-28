import { ItemView, setIcon } from 'obsidian'
import type { WorkspaceLeaf } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import { FixContentModal, openAtLine } from './content'
import { checkSite } from './site-check'
import type { Problem } from './site-check'
import { labelButton, messageOf } from './util'

export const PROBLEMS_VIEW = 'hugo-workbench-problems'
const BATCH = 100

/** A snapshot on demand. Restoring a saved workspace must not start a Hugo build. */
export class ProblemsView extends ItemView {
  private running?: AbortController
  private waiting?: () => void
  private report?: Awaited<ReturnType<typeof checkSite>>
  private status!: HTMLElement
  private results!: HTMLElement
  private search!: HTMLInputElement
  private source!: HTMLSelectElement
  private refresh!: HTMLButtonElement
  private counts!: HTMLElement
  private severity = ''
  private limit = BATCH

  constructor(leaf: WorkspaceLeaf, private plugin: HugoWorkbenchPlugin) { super(leaf) }

  getViewType() { return PROBLEMS_VIEW }
  getDisplayText() { return 'Hugo problems' }
  getIcon() { return 'list-checks' }

  async onOpen() {
    const el = this.contentEl
    el.empty()
    el.addClass('hwb-problems')
    const header = el.createDiv({ cls: 'hwb-problem-header' })
    header.createEl('strong', { text: 'Problems' })
    this.refresh = labelButton(header, 'refresh-cw', 'Check site', () => {
      if (this.running) this.running.abort()
      else void this.scan()
    })
    this.status = el.createDiv({ cls: 'hwb-hint', text: 'Run a check to see site problems.', attr: { role: 'status' } })
    this.counts = el.createDiv({ cls: 'hwb-problem-counts' })
    const controls = el.createDiv({ cls: 'hwb-problem-controls' })
    this.search = controls.createEl('input', { type: 'search', placeholder: 'Filter by file or message', attr: { 'aria-label': 'Filter problems' } })
    this.source = controls.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Problem source' } })
    for (const source of ['', 'Hugo', 'Properties', 'Content', 'Translations', 'Workbench']) {
      this.source.createEl('option', { text: source || 'All sources', value: source })
    }
    this.search.oninput = this.source.onchange = () => this.filter()
    this.results = el.createDiv({ cls: 'hwb-problem-list' })
  }

  async onClose() {
    this.waiting?.()
    this.waiting = undefined
    this.running?.abort()
    this.running = undefined
    this.report = undefined
  }

  async scan() {
    if (this.running || this.waiting) return
    const { store } = this.plugin
    if (!store.ready) {
      this.status.setText('Waiting for the site index…')
      this.waiting = store.onChange(() => {
        if (store.ready) {
          this.waiting?.()
          this.waiting = undefined
          void this.scan()
        }
      })
      return
    }
    const controller = this.running = new AbortController()
    const update = (text: string) => { if (this.running === controller) this.status.setText(text) }
    this.refresh.setText('Cancel')
    update('Saving open posts…')
    this.results.empty()
    this.counts.empty()
    this.report = undefined
    this.search.value = this.source.value = ''
    try {
      const report = await checkSite(this.plugin, controller.signal, update)
      if (this.running !== controller) return
      controller.signal.throwIfAborted()
      this.report = report
      this.severity = ''
      this.drawCounts()
      this.filter()
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      const failed = report.findings.some((p) => p.source === 'Hugo' && p.level === 'error')
      const state = !report.built ? 'Vault checks only' : failed ? 'Build failed' : 'Build passed'
      update(`${state} · ${report.pages} pages · ${time}`)
    } catch (e) {
      update(controller.signal.aborted ? 'Check cancelled.' : `Check failed. ${messageOf(e)}`)
    } finally {
      if (this.running === controller) {
        this.running = undefined
        this.refresh.setText('Check again')
      }
    }
  }

  private drawCounts() {
    const all = this.report!.findings
    const errors = all.filter((p) => p.level === 'error').length
    for (const [level, name, count] of [['', 'All', all.length], ['error', 'Errors', errors], ['warn', 'Warnings', all.length - errors]] as const) {
      const button = this.counts.createEl('button', { text: `${name} ${count}`, attr: { type: 'button', 'aria-pressed': String(!level) } })
      button.onclick = () => {
        this.severity = level
        this.counts.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
        this.filter()
      }
    }
  }

  private filter() {
    this.limit = BATCH
    this.results.scrollTop = 0
    this.render()
  }

  private render() {
    if (!this.report) return
    const query = this.search.value.trim().toLowerCase()
    const groups = new Map<string, Problem[]>()
    const list = this.results
    list.empty()
    const filtered = this.report.findings.filter((p) => (!this.severity || this.severity === p.level)
      && (!this.source.value || this.source.value === p.source)
      && (!query || [p.path, p.message, p.source].some((text) => text?.toLowerCase().includes(query))))
    filtered.sort((a, b) => a.level.localeCompare(b.level) || (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0))
    for (const p of filtered) {
      const key = p.path ?? ''
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(p)
    }
    if (!filtered.length) {
      list.createDiv({ cls: 'hwb-empty', text: this.report.findings.length ? 'No matching problems.' : 'No problems found.' })
      return
    }
    let remaining = this.limit
    for (const [path, items] of groups) {
      if (remaining <= 0) break
      const section = list.createEl('details', { attr: { open: '' } })
      const summary = section.createEl('summary')
      summary.createSpan({ text: path || 'Site build' })
      summary.createSpan({ cls: 'hwb-hint', text: ` · ${items.length}` })
      for (const problem of items.slice(0, remaining)) this.row(section, problem)
      remaining -= items.length
      if (path && items.some((p) => p.fixable)) {
        section.createEl('button', { cls: 'hwb-text-button', text: 'Review link and image fixes…', attr: { type: 'button' } }).onclick = () => {
          new FixContentModal(this.plugin, path, (_, touched) => { if (touched.length) void this.scan() }).open()
        }
      }
    }
    if (filtered.length > this.limit) {
      list.createEl('button', { text: `Show ${Math.min(BATCH, filtered.length - this.limit)} more`, attr: { type: 'button' } }).onclick = () => {
        this.limit += BATCH
        this.render()
      }
    }
  }

  private row(parent: HTMLElement, problem: Problem) {
    const { path, line, column, source, level, message } = problem
    const row = path ? parent.createEl('button', { attr: { type: 'button' } }) : parent.createDiv()
    row.addClass('hwb-problem', 'is-' + level)
    if (path) row.onclick = () => void openAtLine(this.app, path, line ?? 1, column)
    setIcon(row.createSpan({ cls: 'hwb-problem-icon', attr: { 'aria-hidden': 'true' } }), level === 'error' ? 'circle-x' : 'triangle-alert')
    const body = row.createSpan()
    body.createSpan({ cls: 'hwb-hint', text: [level === 'error' ? 'Error' : 'Warning', source, line ? `Line ${line}${column ? ':' + column : ''}` : ''].filter(Boolean).join(' · ') })
    body.createSpan({ text: message })
  }
}
