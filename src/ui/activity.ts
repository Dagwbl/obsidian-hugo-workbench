import { calendarMark } from '../core/home-layout'
import { moment } from 'obsidian'
import { activityWeeks, monthWeeks, shiftMonth } from '../core/activity'
import type { ActivityDay } from '../core/activity'
import type { PageEntry } from '../types'
import { formatDay, iconButton } from './util'

/** The width of a week, with the gap before the next one. As in the styles. */
const WEEK = 13
const GAP = 2

/** The latest posts, as a calendar, or as one square per day for as many weeks as fit. A day with posts can be picked, to list them. */
export class ActivityChart {
  readonly el: HTMLElement
  private readonly titleEl: HTMLElement
  private readonly summaryEl: HTMLElement
  private readonly chart: HTMLElement
  private readonly cells = new Map<string, HTMLElement>()
  private signature = ''
  private calendar = false
  /** The month in the calendar, or null for the one of today. */
  private month: string | null = null
  private readonly navEl: HTMLElement
  private readonly todayButton: HTMLElement
  private last: [pages: PageEntry[], today: string, picked: string] | null = null

  constructor(parent: HTMLElement, private readonly pick: (date: string) => void) {
    this.el = parent.createEl('section', { cls: 'hwb-activity-section' })
    const head = this.el.createDiv({ cls: 'hwb-activity-head' })
    this.titleEl = head.createEl('h6')
    this.summaryEl = head.createSpan({ cls: 'hwb-hint' })
    this.navEl = head.createDiv({ cls: 'hwb-activity-nav' })
    this.todayButton = this.navEl.createEl('button', { cls: 'hwb-text-button', text: 'Today', attr: { type: 'button' } })
    this.todayButton.addEventListener('click', () => this.turn(0))
    iconButton(this.navEl, 'chevron-left', 'Previous month', () => this.turn(-1))
    iconButton(this.navEl, 'chevron-right', 'Next month', () => this.turn(1))
    this.chart = this.el.createDiv({ cls: 'hwb-activity' })
  }

  render(pages: PageEntry[], today: string, picked: string) {
    this.last = [pages, today, picked]
    this.el.toggleClass('is-empty', !pages.length)
    const fit = Math.floor((this.chart.clientWidth + GAP) / WEEK)
    // Not on screen yet. fit() follows once it is.
    if (fit < 1) return
    const weekStart = moment.localeData().firstDayOfWeek()
    const weeks = this.calendar ? monthWeeks(pages, this.month ?? today.slice(0, 7), weekStart) : activityWeeks(pages, today, weekStart, fit)
    const signature = JSON.stringify([this.calendar, today, weeks])
    // Typing in the search field must not draw hundreds of squares each time.
    if (signature !== this.signature) {
      this.signature = signature
      this.draw(weeks, today)
    }
    for (const [date, cell] of this.cells) cell.toggleClass('is-picked', date === picked)
  }

  /** Moves the chart. `calendar`: one month, with the days as numbers. */
  place(parent: HTMLElement, before: HTMLElement | null, calendar: boolean) {
    if (this.el.parentElement === parent) return
    parent.insertBefore(this.el, before)
    this.calendar = calendar
    this.fit()
  }

  /** Shows as many weeks as there is room for now. */
  fit() { if (this.last) this.render(...this.last) }

  /** To another month, or with 0 back to this one. */
  private turn(by: number) {
    const now = this.last?.[1].slice(0, 7)
    if (!now) return
    const month = by ? shiftMonth(this.month ?? now, by) : now
    this.month = month === now ? null : month
    this.fit()
  }

  private draw(weeks: ReturnType<typeof activityWeeks>, today: string) {
    const days = weeks.flat().filter((d) => d !== null)
    const total = days.reduce((sum, d) => sum + d.count, 0)
    const active = days.filter((d) => d.count).length
    const posts = `${total.toLocaleString()} ${total === 1 ? 'post' : 'posts'}`
    const summary = `${posts} on ${active} ${active === 1 ? 'day' : 'days'}`
    this.titleEl.setText(this.calendar ? formatDay(days[0]?.date, 'MMM YYYY') : 'Activity')
    this.titleEl.title = this.calendar ? summary : ''
    this.summaryEl.setText(posts)
    this.summaryEl.toggle(!this.calendar)
    this.navEl.toggle(this.calendar)
    this.todayButton.toggle(this.month !== null)
    this.chart.empty()
    this.cells.clear()
    this.chart.toggleClass('is-calendar', this.calendar)
    if (this.calendar) {
      this.chart.removeAttribute('role')
      this.chart.removeAttribute('aria-label')
      for (const name of moment.weekdaysMin(true)) this.chart.createDiv({ cls: 'hwb-activity-weekday', text: name })
      for (const day of weeks.flat()) {
        const cell = this.drawDay(this.chart, day)
        if (!day) continue
        cell.setText(String(Number(day.date.slice(8))))
        if (day.count) cell.createSpan({ cls: 'hwb-day-count', text: calendarMark(day.count), attr: { 'aria-hidden': 'true' } })
        cell.toggleClass('is-today', day.date === today)
      }
      return
    }
    this.chart.setAttribute('role', 'img')
    this.chart.setAttribute('aria-label', `${summary} in the last ${weeks.length} weeks. To list the posts of a day, set its date under filters.`)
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
    const cell = parent.createEl(this.calendar && day?.count ? 'button' : 'div', { cls: 'hwb-activity-day' })
    if (!day) {
      cell.addClass('is-outside')
      return cell
    }
    cell.dataset.level = String(day.level)
    cell.setAttribute('aria-label', `${day.date}: ${day.count} ${day.count === 1 ? 'post' : 'posts'}`)
    if (!day.count) return cell
    this.cells.set(day.date, cell)
    cell.addEventListener('click', () => this.pick(day.date))
    return cell
  }
}
