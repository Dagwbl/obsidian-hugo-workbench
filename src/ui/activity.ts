import { moment } from 'obsidian'
import { activityWeeks, recentWeeks } from '../core/activity'
import type { ActivityDay } from '../core/activity'
import type { PageEntry } from '../types'
import { formatDay } from './util'

/** The width of a week, with the gap before the next one. As in the styles. */
const WEEK = 13
const GAP = 2
/** What the narrow column shows. */
const RECENT = 30

/** The latest posts, one square per day: the past 30 days as a calendar, or as many weeks as fit. A day with posts can be picked, to list them. */
export class ActivityChart {
  readonly el: HTMLElement
  private readonly titleEl: HTMLElement
  private readonly summaryEl: HTMLElement
  private readonly chart: HTMLElement
  private readonly cells = new Map<string, HTMLElement>()
  private signature = ''
  private recent = false
  private last: [pages: PageEntry[], today: string, picked: string] | null = null

  constructor(parent: HTMLElement, private readonly pick: (date: string) => void) {
    this.el = parent.createEl('section', { cls: 'hwb-activity-section' })
    const head = this.el.createDiv({ cls: 'hwb-activity-head' })
    this.titleEl = head.createEl('h6')
    this.summaryEl = head.createSpan({ cls: 'hwb-hint' })
    this.chart = this.el.createDiv({ cls: 'hwb-activity', attr: { role: 'img' } })
  }

  render(pages: PageEntry[], today: string, picked: string) {
    this.last = [pages, today, picked]
    this.el.toggleClass('is-empty', !pages.length)
    const fit = Math.floor((this.chart.clientWidth + GAP) / WEEK)
    // Not on screen yet. fit() follows once it is.
    if (fit < 1) return
    const weekStart = moment.localeData().firstDayOfWeek()
    const weeks = this.recent ? recentWeeks(pages, today, weekStart, RECENT) : activityWeeks(pages, today, weekStart, fit)
    const signature = JSON.stringify([this.recent, weeks])
    // Typing in the search field must not draw hundreds of squares each time.
    if (signature !== this.signature) {
      this.signature = signature
      this.draw(weeks)
    }
    for (const [date, cell] of this.cells) cell.toggleClass('is-picked', date === picked)
  }

  /** Moves the chart. `recent`: only the past 30 days. */
  place(parent: HTMLElement, before: HTMLElement | null, recent: boolean) {
    if (this.el.parentElement === parent) return
    parent.insertBefore(this.el, before)
    this.recent = recent
    this.fit()
  }

  /** Shows as many weeks as there is room for now. */
  fit() { if (this.last) this.render(...this.last) }

  private draw(weeks: ReturnType<typeof activityWeeks>) {
    const days = weeks.flat().filter((d) => d !== null)
    const total = days.reduce((sum, d) => sum + d.count, 0)
    const active = days.filter((d) => d.count).length
    const posts = `${total.toLocaleString()} ${total === 1 ? 'post' : 'posts'}`
    const summary = `${posts} on ${active} ${active === 1 ? 'day' : 'days'} in the ${this.recent ? `past ${RECENT} days` : `last ${weeks.length} weeks`}`
    this.titleEl.setText(this.recent ? `Past ${RECENT} days` : 'Activity')
    this.summaryEl.setText(posts)
    this.chart.setAttribute('aria-label', `${summary}. To list the posts of a day, set its date under filters.`)
    this.chart.empty()
    this.cells.clear()
    this.chart.toggleClass('is-calendar', this.recent)
    if (this.recent) {
      for (const name of moment.weekdaysMin(true)) this.chart.createDiv({ cls: 'hwb-activity-weekday', text: name })
      for (const day of weeks.flat()) this.drawDay(this.chart, day)
      return
    }
    let month = ''
    weeks.forEach((week, i) => {
      const column = this.chart.createDiv({ cls: 'hwb-activity-week' })
      const first = week.find((d) => d !== null)
      const label = first?.date.slice(0, 7) ?? ''
      const text = column.createDiv({ cls: 'hwb-activity-month' })
      // A label needs the width of about three weeks.
      if (label !== month && i < weeks.length - 2 && (i === 0 ? weeks[3]?.[0]?.date.slice(0, 7) === label : true)) text.setText(formatDay(first?.date, 'MMM'))
      month = label
      for (const day of week) this.drawDay(column, day)
    })
  }

  private drawDay(parent: HTMLElement, day: ActivityDay | null) {
    const cell = parent.createDiv({ cls: 'hwb-activity-day' })
    if (!day) {
      cell.addClass('is-outside')
      return
    }
    cell.dataset.level = String(day.level)
    cell.setAttribute('aria-label', `${day.date}: ${day.count} ${day.count === 1 ? 'post' : 'posts'}`)
    if (!day.count) return
    this.cells.set(day.date, cell)
    cell.addEventListener('click', () => this.pick(day.date))
  }
}
