import { describe, expect, it } from 'vitest'
import { breakMinutes, formatShiftLabel, normalizeShiftBreaks, shiftBreaksOf } from './shifts'

describe('nhãn và giờ nghỉ của ca', () => {
  it('hiển thị tên ca kèm giờ HH:mm', () => {
    expect(formatShiftLabel({ name: 'Ca sáng', start_time: '07:30:00', end_time: '17:00:00' })).toBe('Ca sáng (07:30–17:00)')
  })

  it('đọc danh sách nghỉ mới, fallback về cột nghỉ cũ', () => {
    expect(shiftBreaksOf({ breaks: [{ start: '11:30:00', end: '12:30:00' }], break_start: null, break_end: null }))
      .toEqual([{ start: '11:30', end: '12:30' }])
    expect(shiftBreaksOf({ breaks: [], break_start: '12:00:00', break_end: '13:00:00' }))
      .toEqual([{ start: '12:00', end: '13:00' }])
    expect(breakMinutes({ start: '17:30', end: '18:00' })).toBe(30)
  })
})

describe('normalizeShiftBreaks', () => {
  it('sắp xếp theo thứ tự trong ca đêm thay vì theo chữ', () => {
    const res = normalizeShiftBreaks('22:00', '06:00', [
      { start: '02:00', end: '02:30' },
      { start: '23:00', end: '23:15' },
    ])
    expect(res).toEqual({
      ok: true,
      breaks: [
        { start: '23:00', end: '23:15' },
        { start: '02:00', end: '02:30' },
      ],
    })
  })

  it('từ chối giờ nghỉ chồng nhau hoặc nằm ngoài ca', () => {
    expect(normalizeShiftBreaks('07:30', '17:00', [
      { start: '11:30', end: '12:30' },
      { start: '12:00', end: '12:45' },
    ]).ok).toBe(false)
    expect(normalizeShiftBreaks('07:30', '17:00', [{ start: '18:00', end: '18:30' }]).ok).toBe(false)
    expect(normalizeShiftBreaks('07:30', '17:00', [{ start: '12:30', end: '12:00' }]).ok).toBe(false)
  })
})
