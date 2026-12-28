import { Menu, setIcon } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import { pageState } from '../core/pages'
import type { HugoSite, PageEntry, PageState } from '../types'
import { TranslationModal } from './translations'
import { openPage } from './actions'
import { formatDay, showMenu } from './util'

/** One button per site language: open it, create it, or see which files clash. */
export function renderLanguageChips(parent: HTMLElement, plugin: HugoWorkbenchPlugin, page: PageEntry, offerMissing = true, align = false) {
  const { app, store } = plugin
  const status = store.statusOf(page)
  const chips = parent.createDiv({ cls: 'hwb-chips' })

  for (const { key, label } of store.site.languages) {
    if (!offerMissing && status.missing.includes(key)) {
      if (align) chips.createSpan({ attr: { 'aria-hidden': 'true' } })
      continue
    }
    const name = label || key
    const chip = chips.createEl('button', { cls: 'hwb-chip', attr: { type: 'button', 'data-focus-key': `${page.path}|${key}` } })
    const clashing = status.conflicts.filter((path) => (path === page.path ? page : store.get(path))?.language === key)
    const existing = status.existing[key]

    if (clashing.length > 1) {
      chip.addClass('is-conflict')
      chip.setText(`! ${key}`)
      chip.setAttribute('aria-label', `${clashing.length} files claim to be the ${name} version`)
      chip.addEventListener('click', (evt) => {
        const menu = new Menu()
        for (const path of clashing) {
          menu.addItem((item) => item.setTitle(path).setIcon('file-warning').onClick((e) => void openPage(app, path, e)))
        }
        showMenu(menu, chip, evt)
      })
    } else if (existing) {
      chip.toggleClass('is-current', existing === page.path)
      chip.setText(key)
      chip.setAttribute('aria-label', `Open ${name}: ${existing}`)
      chip.addEventListener('click', (evt) => void openPage(app, existing, evt))
    } else {
      chip.addClass('is-missing')
      chip.setText(`+ ${key}`)
      chip.setAttribute('aria-label', `Create the ${name} version as a draft`)
      chip.addEventListener('click', () => new TranslationModal(plugin, page, key).open())
    }
  }
}

const STATES: Record<Exclude<PageState, 'live'>, string> = { unknown: 'Unknown status', draft: 'Draft', scheduled: 'Scheduled', expired: 'Expired' }

/** What is wrong with the connection to Hugo, and where to correct it. Returns a function that shows it as it is now. */
export function renderProblem(parent: HTMLElement, plugin: HugoWorkbenchPlugin): () => void {
  const { store } = plugin
  const notice = parent.createDiv({ cls: 'hwb-notice', attr: { role: 'status' } })
  setIcon(notice.createSpan({ cls: 'hwb-notice-icon' }), 'alert-triangle')
  const text = notice.createSpan({ cls: 'hwb-notice-text' })
  const buttons = notice.createDiv({ cls: 'hwb-notice-buttons' })
  buttons.createEl('button', { text: 'Open settings', attr: { type: 'button', 'data-focus-key': 'settings' } }).addEventListener('click', () => plugin.openSettings())
  buttons.createEl('button', { text: 'Try again', attr: { type: 'button', 'data-focus-key': 'retry' } }).addEventListener('click', () => void store.reload())
  const update = () => {
    notice.toggle(!!store.problem)
    text.setText(store.problem ?? '')
  }
  update()
  return update
}

/** Says why readers cannot see a page. Nothing for one that is online. */
export function renderState(parent: HTMLElement, page: PageEntry, site: HugoSite) {
  const state = pageState(page, site)
  if (state === 'live') return
  const badge = parent.createSpan({ cls: `hwb-badge is-${state}`, text: STATES[state] })
  if (state !== 'draft') badge.title = stateNote(page, site)
}

/** When a page goes online or went off again, in a sentence. "" for any other page. */
export function stateNote(page: PageEntry, site: HugoSite): string {
  const state = pageState(page, site)
  const day = (time: number | null) => formatDay(new Date(time ?? 0).toISOString(), 'LLL')
  if (state === 'scheduled') return `Goes online with the first build after ${day(page.publishAt)}.`
  return state === 'expired' ? `Off your site since the first build after ${day(page.expireAt)}.` : ''
}
