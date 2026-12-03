import { describe, expect, it } from 'vitest'
import { addDays, buildVnIso, formatTimeVN, monthEnd } from './format'

describe('định dạng giờ Việt Nam', () => {
  it('đổi ISO sang HH:mm theo múi giờ +07', () => {
    expect(formatTimeVN('2026-12-01T01:05:00Z')).toBe('08:05')
    expect(formatTimeVN('2026-12-01T16:30:00Z')).toBe('23:30')
  })

  it('trả giá trị rỗng tuỳ chọn khi thiếu giờ', () => {
    expect(formatTimeVN(null)).toBe('—')
    expect(formatTimeVN(undefined, '')).toBe('')
  })

  it('ghép ngày + giờ thành ISO +07:00', () => {
    expect(buildVnIso('2026-12-01', '07:30')).toBe('2026-12-01T07:30:00+07:00')
    expect(formatTimeVN(buildVnIso('2026-12-01', '07:30'))).toBe('07:30')
  })
})

describe('tính ngày', () => {
  it('cộng ngày qua cuối tháng và cuối tháng nhuận', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(monthEnd('2028-02-10')).toBe('2028-02-29')
  })
})
