import { expect, it } from 'vitest'
import { calendarMark, canPinFilters, homeLayout } from '../../src/core/home-layout'

it('keeps a full-width post list in split panes and restores the calendar when there is room', () => {
  expect(homeLayout(360, 16, true)).toMatchObject({ compact: true, stacked: true })
  expect(homeLayout(680, 16, true)).toMatchObject({ compact: false, stacked: true })
  expect(homeLayout(1040, 16, true)).toMatchObject({ compact: false, stacked: false })
})

it('uses the space freed by hiding the column and respects larger type', () => {
  expect(homeLayout(820, 16, true).stacked).toBe(true)
  expect(homeLayout(820, 16, false).stacked).toBe(false)
  expect(homeLayout(820, 20, false).stacked).toBe(true)
  expect(homeLayout(740, 20, true).compact).toBe(true)
})

it('releases the toolbar when filters expand or a stacked pane gets short', () => {
  expect(canPinFilters(660, 160)).toBe(true)
  expect(canPinFilters(660, 340)).toBe(false)
  expect(canPinFilters(320, 160)).toBe(false)
  expect(canPinFilters(0, 0)).toBe(false)
})

it('shows a dot per post and switches to an exact count for busy days', () => {
  expect([0, 1, 2, 3, 4, 12].map(calendarMark)).toEqual(['', '•', '••', '•••', '4', '12'])
})
