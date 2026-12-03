import { describe, expect, it } from 'vitest'
import { summarizeTimesheet } from './timesheet'

describe('summarizeTimesheet', () => {
  it('gộp theo nhân viên, đếm ngày, ca chưa tan và sắp theo tổng giờ', () => {
    const rows = summarizeTimesheet([
      { user_id: 'a', work_date: '2026-12-01', check_out_at: 'x', worked_minutes: 480, overtime_minutes: 60 },
      { user_id: 'a', work_date: '2026-12-01', check_out_at: null, worked_minutes: 0, overtime_minutes: 0 },
      { user_id: 'b', work_date: '2026-12-02', check_out_at: 'x', worked_minutes: 600, overtime_minutes: 0 },
    ])
    expect(rows.map((r) => r.userId)).toEqual(['b', 'a'])
    const a = rows[1]
    expect(a.days.size).toBe(1)
    expect(a.sessions).toBe(2)
    expect(a.openSessions).toBe(1)
    expect(a.totalMinutes).toBe(540)
  })
})
