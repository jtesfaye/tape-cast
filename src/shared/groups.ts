import type { ChatSession } from './agent'

export type SessionGroupId = 'pinned' | 'today' | 'yesterday' | 'week' | 'older'

export interface SessionGroup {
  id: SessionGroupId
  label: string
  sessions: ChatSession[]
}

const LABELS: Record<SessionGroupId, string> = {
  pinned: 'Pinned',
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'Previous 7 days',
  older: 'Older'
}

/** Calendar Y-M-D in a timezone. Defaults to America/Chicago, the clock the usage messages use. */
export function calendarDay(epochMs: number, timeZone = 'America/Chicago'): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(epochMs))
  const pick = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return { y: pick('year'), m: pick('month'), d: pick('day') }
}

function dayNumber(day: { y: number; m: number; d: number }): number {
  return Math.floor(Date.UTC(day.y, day.m - 1, day.d) / 86_400_000)
}

function byUpdated(a: ChatSession, b: ChatSession): number {
  return b.updatedAt - a.updatedAt
}

/**
 * Pinned sessions are listed only under Pinned.
 * Today / Yesterday are calendar days. Previous 7 days is day -2 through day -7.
 */
export function groupSessions(sessions: ChatSession[], nowMs: number, timeZone = 'America/Chicago'): SessionGroup[] {
  const today = dayNumber(calendarDay(nowMs, timeZone))
  const buckets: Record<SessionGroupId, ChatSession[]> = {
    pinned: [],
    today: [],
    yesterday: [],
    week: [],
    older: []
  }
  for (const s of sessions) {
    if (s.pinned) {
      buckets.pinned.push(s)
      continue
    }
    const age = today - dayNumber(calendarDay(s.updatedAt, timeZone))
    if (age <= 0) buckets.today.push(s)
    else if (age === 1) buckets.yesterday.push(s)
    else if (age <= 7) buckets.week.push(s)
    else buckets.older.push(s)
  }
  return (Object.keys(buckets) as SessionGroupId[])
    .map((id) => ({ id, label: LABELS[id], sessions: buckets[id].sort(byUpdated) }))
    .filter((g) => g.sessions.length > 0)
}
