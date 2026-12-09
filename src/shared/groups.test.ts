import { describe, expect, it } from 'vitest'
import type { ChatSession } from './agent'
import { newSessionMeta } from './agent'
import { calendarDay, groupSessions } from './groups'

function session(id: string, updatedAt: number, pinned = false): ChatSession {
  return { ...newSessionMeta(id, updatedAt, 'mock', 'ask'), updatedAt, pinned, title: id }
}

describe('session date groups (America/Chicago)', () => {
  // 2026-12-09 18:00 UTC = 12:00 CST
  const now = Date.parse('2026-12-09T18:00:00Z')

  it('puts 05:59 UTC on the previous Chicago day and 06:00 UTC on today', () => {
    expect(calendarDay(Date.parse('2026-12-09T05:59:00Z'))).toEqual({ y: 2026, m: 12, d: 8 })
    expect(calendarDay(Date.parse('2026-12-09T06:00:00Z'))).toEqual({ y: 2026, m: 12, d: 9 })
  })

  it('groups pinned, today, yesterday, the rest of the last 7 days, and older', () => {
    const groups = groupSessions(
      [
        session('pin', Date.parse('2026-11-01T12:00:00Z'), true),
        session('today', Date.parse('2026-12-09T15:00:00Z')),
        session('yest', Date.parse('2026-12-09T05:30:00Z')),
        session('week', Date.parse('2026-12-05T18:00:00Z')),
        session('old', Date.parse('2026-11-01T18:00:00Z'))
      ],
      now
    )
    expect(groups.map((g) => [g.id, g.sessions.map((s) => s.id)])).toEqual([
      ['pinned', ['pin']],
      ['today', ['today']],
      ['yesterday', ['yest']],
      ['week', ['week']],
      ['older', ['old']]
    ])
  })
})
