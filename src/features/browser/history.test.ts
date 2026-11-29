import { describe, expect, it } from 'vitest'
import { byDay, dayLabel } from './HistoryPage'

describe('history by day', () => {
  const now = new Date(2026, 10, 29, 15, 0).getTime()
  const at = (d: number, h: number) => new Date(2026, 10, d, h, 0).getTime()

  it('names today and yesterday, and dates the rest', () => {
    expect(dayLabel(at(29, 1), now)).toBe('Today')
    expect(dayLabel(at(28, 23), now)).toBe('Yesterday')
    expect(dayLabel(at(20, 12), now)).not.toMatch(/Today|Yesterday/)
  })

  it('groups pages by day, newest first', () => {
    const pages = [
      { url: 'https://a.org/', title: 'A', at: at(28, 9) },
      { url: 'https://b.org/', title: 'B', at: at(29, 9) },
      { url: 'https://c.org/', title: 'C', at: at(29, 12) },
    ]
    const groups = byDay(pages, now)
    expect(groups.map(g => g.day)).toEqual(['Today', 'Yesterday'])
    expect(groups[0].pages.map(p => p.title)).toEqual(['C', 'B'])
  })
})
