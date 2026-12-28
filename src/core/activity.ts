import { translationGroup } from './pages'
import type { PageEntry } from '../types'

export interface ActivityDay { date: string; count: number; level: 0 | 1 | 2 | 3 | 4 }

const DAY = 86400000
const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`)
const toDate = (time: number) => new Date(time).toISOString().slice(0, 10)
const levelOf = (count: number) => (count >= 5 ? 4 : count >= 3 ? 3 : count) as ActivityDay['level']

/** One page per translation group: a translation is not another post. Keeps the first. */
export function withoutTranslations(pages: PageEntry[]): PageEntry[] {
  const seen = new Set<string>()
  return pages.filter((page) => {
    const group = translationGroup(page)
    if (seen.has(group)) return false
    seen.add(group)
    return true
  })
}

function countDays(pages: PageEntry[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { date } of withoutTranslations(pages)) if (date) counts.set(date, (counts.get(date) ?? 0) + 1)
  return counts
}

/** Weeks as columns, oldest first, ending with today. Days still to come are null. `weekStart`: 0 is Sunday. */
export function activityWeeks(pages: PageEntry[], today: string, weekStart: number, weeks: number): (ActivityDay | null)[][] {
  const counts = countDays(pages)
  const end = toTime(today)
  const sinceWeekStart = (new Date(end).getUTCDay() - weekStart + 7) % 7
  const start = end - (sinceWeekStart + (weeks - 1) * 7) * DAY
  return Array.from({ length: weeks }, (_w, week) => Array.from({ length: 7 }, (_d, day) => {
    const time = start + (week * 7 + day) * DAY
    if (time > end) return null
    const count = counts.get(toDate(time)) ?? 0
    return { date: toDate(time), count, level: levelOf(count) }
  }))
}

/** A month such as "2026-02" in whole weeks. Days of other months are null, days still to come are not. */
export function monthWeeks(pages: PageEntry[], month: string, weekStart: number): (ActivityDay | null)[][] {
  const counts = countDays(pages)
  const first = toTime(`${month}-01`)
  const start = first - ((new Date(first).getUTCDay() - weekStart + 7) % 7) * DAY
  const weeks: (ActivityDay | null)[][] = []
  for (let time = start; time <= first || toDate(time).startsWith(month); time += 7 * DAY) {
    weeks.push(Array.from({ length: 7 }, (_d, day) => {
      const date = toDate(time + day * DAY)
      if (!date.startsWith(month)) return null
      const count = counts.get(date) ?? 0
      return { date, count, level: levelOf(count) }
    }))
  }
  return weeks
}

/** "2026-01" and -1 give "2025-12". */
export function shiftMonth(month: string, by: number): string {
  const date = new Date(toTime(`${month}-01`))
  date.setUTCMonth(date.getUTCMonth() + by)
  return date.toISOString().slice(0, 7)
}
