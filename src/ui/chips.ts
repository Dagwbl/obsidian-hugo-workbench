import { Menu } from 'obsidian'
import type HugoWorkbenchPlugin from '../main'
import { pageState } from '../core/pages'
import type { HugoSite, PageEntry, PageState } from '../types'
import { createTranslation, openPage } from './actions'
import { formatDay, showMenu } from './util'

/** One button per site language: open it, create it, or see which files clash. */
export function renderLanguageChips(parent: HTMLElement, plugin: HugoWorkbenchPlugin, page: PageEntry, offerMissing = true) {
  const { app, store } = plugin
  const status = store.statusOf(page)
  const chips = parent.createDiv({ cls: 'hwb-chips' })

  for (const { key, label } of store.site.languages) {
    if (!offerMissing && status.missing.includes(key)) continue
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
      chip.addEventListener('click', () => {
        chip.disabled = true
        void createTranslation(plugin, page, key).finally(() => { chip.disabled = false })
      })
    }
  }
}

const STATES: Record<Exclude<PageState, 'live'>, string> = { draft: 'Draft', scheduled: 'Scheduled', expired: 'Expired' }

/** Says why readers cannot see a page. Nothing for one that is online. */
export function renderState(parent: HTMLElement, page: PageEntry, site: HugoSite) {
  const state = pageState(page, site)
  if (state === 'live') return
  const badge = parent.createSpan({ cls: 'hwb-badge', text: STATES[state] })
  if (state !== 'draft') badge.title = stateNote(page, site)
}

/** When a page goes online or went off again, in a sentence. "" for any other page. */
export function stateNote(page: PageEntry, site: HugoSite): string {
  const state = pageState(page, site)
  const day = (time: number | null) => formatDay(new Date(time ?? 0).toISOString(), 'LLL')
  if (state === 'scheduled') return `Goes online with the first build after ${day(page.publishAt)}.`
  return state === 'expired' ? `Off your site since the first build after ${day(page.expireAt)}.` : ''
}
