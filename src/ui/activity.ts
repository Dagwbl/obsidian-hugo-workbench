import { moment } from 'obsidian'
import { activityWeeks } from '../core/activity'
import type { PageEntry } from '../types'
import { formatDay } from './util'

/** The width of a week, with the gap before the next one. As in the styles. */
const WEEK = 13
const GAP = 2

/** The latest posts as a chart, one square per day and as many weeks as fit. A day with posts can be picked, to list them. */
export class ActivityChart {
  readonly el: HTMLElement
  private readonly summaryEl: HTMLElement
  private readonly chart: HTMLElement
  private readonly cells = new Map<string, HTMLElement>()
  private signature = ''
  private last: [pages: PageEntry[], today: string, picked: string] | null = null

  constructor(parent: HTMLElement, private readonly pick: (date: string) => void) {
    this.el = parent.createEl('section', { cls: 'hwb-activity-section' })
    const head = this.el.createDiv({ cls: 'hwb-activity-head' })
    head.createEl('h6', { text: 'Activity' })
    this.summaryEl = head.createSpan({ cls: 'hwb-hint' })
    this.chart = this.el.createDiv({ cls: 'hwb-activity', attr: { role: 'img' } })
  }

  render(pages: PageEntry[], today: string, picked: string) {
    this.last = [pages, today, picked]
    this.el.toggleClass('is-empty', !pages.length)
    const fit = Math.floor((this.chart.clientWidth + GAP) / WEEK)
    // Not on screen yet. fit() follows once it is.
    if (fit < 1) return
    const weeks = activityWeeks(pages, today, moment.localeData().firstDayOfWeek(), fit)
    const signature = JSON.stringify(weeks)
    // Typing in the search field must not draw hundreds of squares each time.
    if (signature !== this.signature) {
      this.signature = signature
      this.draw(weeks)
    }
    for (const [date, cell] of this.cells) cell.toggleClass('is-picked', date === picked)
  }

  /** Shows as many weeks as there is room for now. */
  fit() { if (this.last) this.render(...this.last) }

  private draw(weeks: ReturnType<typeof activityWeeks>) {
    const days = weeks.flat().filter((d) => d !== null)
    const total = days.reduce((sum, d) => sum + d.count, 0)
    const active = days.filter((d) => d.count).length
    const posts = `${total.toLocaleString()} ${total === 1 ? 'post' : 'posts'}`
    const summary = `${posts} on ${active} ${active === 1 ? 'day' : 'days'} in the last ${weeks.length} weeks`
    this.summaryEl.setText(posts)
    this.chart.setAttribute('aria-label', `${summary}. To list the posts of a day, set its date under filters.`)
    this.chart.empty()
    this.cells.clear()
    let month = ''
    weeks.forEach((week, i) => {
      const column = this.chart.createDiv({ cls: 'hwb-activity-week' })
      const first = week.find((d) => d !== null)
      const label = first?.date.slice(0, 7) ?? ''
      const text = column.createDiv({ cls: 'hwb-activity-month' })
      // A label needs the width of about three weeks.
      if (label !== month && i < weeks.length - 2 && (i === 0 ? weeks[3]?.[0]?.date.slice(0, 7) === label : true)) text.setText(formatDay(first?.date, 'MMM'))
      month = label
      for (const day of week) {
        const cell = column.createDiv({ cls: 'hwb-activity-day' })
        if (!day) {
          cell.addClass('is-future')
          continue
        }
        cell.dataset.level = String(day.level)
        cell.setAttribute('aria-label', `${day.date}: ${day.count} ${day.count === 1 ? 'post' : 'posts'}`)
        if (!day.count) continue
        this.cells.set(day.date, cell)
        cell.addEventListener('click', () => this.pick(day.date))
      }
    })
  }
}
