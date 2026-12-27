import type { PageEntry } from '../types'

export interface ActivityDay { date: string; count: number; level: 0 | 1 | 2 | 3 | 4 }

const DAY = 86400000
const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`)
const toDate = (time: number) => new Date(time).toISOString().slice(0, 10)
const levelOf = (count: number) => (count >= 5 ? 4 : count >= 3 ? 3 : count) as ActivityDay['level']

/** One page per translation group: a translation is not another post. Keeps the first. */
export function withoutTranslations(pages: PageEntry[]): PageEntry[] {
  const seen = new Set<string>()
  return pages.filter(({ translationKey }) => !seen.has(translationKey) && !!seen.add(translationKey))
}

/** Weeks as columns, oldest first, ending with today. Days still to come are null. `weekStart`: 0 is Sunday. */
export function activityWeeks(pages: PageEntry[], today: string, weekStart: number, weeks: number): (ActivityDay | null)[][] {
  const counts = new Map<string, number>()
  for (const { date } of withoutTranslations(pages)) if (date) counts.set(date, (counts.get(date) ?? 0) + 1)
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

/** The latest days up to today, in whole weeks. Days before and after them are null. */
export function recentWeeks(pages: PageEntry[], today: string, weekStart: number, days: number): (ActivityDay | null)[][] {
  const first = toDate(toTime(today) - (days - 1) * DAY)
  return activityWeeks(pages, today, weekStart, Math.ceil(days / 7) + 1)
    .map((week) => week.map((day) => (day && day.date >= first ? day : null)))
    .filter((week) => week.some((day) => day !== null))
}
