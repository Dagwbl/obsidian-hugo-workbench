import type { PublishPage } from '../core/publish'
import type { Change, RepoStatus } from '../publish/git'
import type { checkSite, Problem } from './site-check'

export interface Publication {
  pages: PublishPage[]
  files: Change[]
  paths: string[]
  message: string
  state: string
}

type Report = Awaited<ReturnType<typeof checkSite>>

export function groupFindings(findings: Problem[], selected: Set<string>) {
  const build = findings.filter((p) => p.source === 'Hugo')
  const local = findings.filter((p) => p.source !== 'Hugo')
  const chosen = local.filter((p) => p.path && selected.has(p.path))
  const other = local.filter((p) => !p.path || !selected.has(p.path))
  const failed = build.some((p) => p.level === 'error')
  return { build, chosen, other, failed }
}

function counts(items: Problem[]) {
  const errors = items.filter((p) => p.level === 'error').length
  const warnings = items.length - errors
  return [errors && `${errors} error${errors === 1 ? '' : 's'}`, warnings && `${warnings} warning${warnings === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || 'No findings'
}

function issues(parent: HTMLElement, name: string, items: Problem[], open: (item: Problem) => void, expanded: boolean, convert?: (path: string) => void) {
  const group = parent.createEl('details')
  group.createEl('summary', { text: `${name} · ${counts(items)}` })
  const sorted = [...items].sort((a, b) => a.level.localeCompare(b.level) || (a.path ?? '').localeCompare(b.path ?? '') || (a.line ?? 0) - (b.line ?? 0))
  const draw = () => {
    const fixes = new Set<string>()
    for (const item of sorted) {
      if (item.path && item.fixable) fixes.add(item.path)
      const row = item.path ? group.createEl('button', { attr: { type: 'button' } }) : group.createDiv()
      row.addClass('hwb-review-issue')
      if (item.path) row.onclick = () => open(item)
      const location = [item.path, item.line, item.column].filter(Boolean).join(':')
      row.createSpan({ cls: item.level === 'error' ? 'hwb-error' : 'hwb-hint', text: [item.level === 'error' ? 'Error' : 'Warning', item.source, location].filter(Boolean).join(' · ') })
      row.createSpan({ text: item.message })
    }
    if (convert) for (const path of fixes) {
      group.createEl('button', { text: `Convert links and images in ${path}…`, attr: { type: 'button' } }).onclick = () => convert(path)
    }
  }
  if (expanded) {
    draw()
    group.open = true
  } else group.addEventListener('toggle', draw, { once: true })
}

/** The build sees the working directory. The commit contains only the reviewed paths. */
export function renderReport(parent: HTMLElement, status: RepoStatus, plan: Publication, report: Report, selected: Set<string>, open: (item: Problem) => void, convert: (path: string) => void) {
  const { pages, paths } = plan
  const { build, chosen, other, failed } = groupFindings(report.findings, selected)
  const notice = (message: string) => parent.createDiv({ cls: 'hwb-notice', text: message })
  const unknown = pages.some((page) => page.kind !== 'deleted' && page.state === 'unknown')
  if (unknown) notice('Hugo could not verify the status of a selected page. Its contents may become public.')
  if (pages.some((page) => page.draft)) notice('Anyone with repository access can read the selected drafts.')
  if (chosen.some((p) => p.source === 'Content' && p.level === 'error')) notice('Selected posts contain Obsidian comments that readers may see.')
  if (failed) notice('Hugo could not build the site. Publishing anyway may break the deployed site.')
  const details = parent.createEl('details', { cls: 'hwb-review' })
  const state = failed ? 'Build failed' : 'Build passed'
  const summary = details.createEl('summary', { text: `${state} · ${counts(report.findings)}` })
  if (failed || report.findings.some((p) => p.level === 'error')) summary.addClass('hwb-error')
  details.open = failed || chosen.some((p) => p.level === 'error')
  const body = details.createDiv({ cls: 'hwb-review-body' })
  const generated = report.generated === undefined ? '' : `${report.generated} pages generated`
  body.createDiv({ cls: 'hwb-hint', text: [generated, `${report.pages} selected ${report.pages === 1 ? 'note' : 'notes'} checked`, `${status.branch} → ${status.upstream}`].filter(Boolean).join(' · ') })
  if (paths.length) {
    const changes = body.createEl('details')
    changes.createEl('summary', { text: `Commit ${paths.length} ${paths.length === 1 ? 'file' : 'files'}` })
    const list = changes.createEl('ul')
    for (const path of paths) list.createEl('li', { text: path })
  }
  const included = new Set(paths)
  const excluded = status.changes.filter((change) => !included.has(change.path))
  const config = status.changes.filter((c) => /^(?:config\/|(?:hugo|config)\.(?:toml|ya?ml|json)$)/i.test(c.path))
  for (const { path } of config) notice(`${path} · ${included.has(path) ? 'Site configuration included in this commit.' : 'Unticked configuration may affect this build and will stay local.'}`)
  if (excluded.length) {
    const changes = body.createEl('details', { cls: 'hwb-review-excluded' })
    changes.createEl('summary', { text: `${excluded.length} unticked ${excluded.length === 1 ? 'change' : 'changes'} · The local build may differ from the published site.` })
    const list = changes.createEl('ul')
    for (const item of excluded) list.createEl('li', { text: item.path })
  }
  body.createDiv({ cls: 'hwb-hint', text: 'Hugo builds the whole working directory before Git syncs with the remote. Only ticked files go into the new commit.' })
  if (chosen.length) issues(body, 'Selected pages', chosen, open, chosen.some((p) => p.level === 'error'), convert)
  else if (pages.some((page) => page.kind !== 'deleted')) body.createDiv({ cls: 'hwb-hint', text: 'No Workbench findings on selected pages.' })
  if (build.length) issues(body, 'Hugo build', build, open, failed)
  if (other.length) issues(body, 'Elsewhere in the vault', other, open, false)
  return failed || unknown
}
