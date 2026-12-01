import { describe, expect, it } from 'vitest'
import { describeScanResult } from './scanResult'

const at = '2026-11-29T00:28:00Z' // 07:28 giờ VN

describe('describeScanResult', () => {
  it('check-in là thành công', () => {
    expect(describeScanResult({ id: '1', action: 'check_in', timestamp: at })).toEqual({
      tone: 'ok',
      text: 'Đã chấm công vào ca lúc 07:28',
    })
  })

  it('tan ca sớm ghi rõ về sớm và số giờ', () => {
    const r = describeScanResult({ id: '1', action: 'check_out', timestamp: at, worked_minutes: 125, left_early: true })
    expect(r.tone).toBe('ok')
    expect(r.text).toBe('Đã tan ca sớm lúc 07:28 · Ghi nhận 2h05p')
  })

  it('tăng ca dùng nhãn tăng ca', () => {
    expect(describeScanResult({ id: '1', action: 'check_in', timestamp: at, is_overtime: true }).text).toBe(
      'Đã vào tăng ca lúc 07:28',
    )
  })

  it('tan ca của thợ may hiển thị riêng giờ chính và tăng ca', () => {
    const result = describeScanResult({
      id: '1', action: 'check_out', timestamp: '2026-11-29T14:00:00Z', worked_minutes: 480, overtime_minutes: 210,
    })
    expect(result.text).toBe('Đã chấm công tan ca lúc 21:00 · 8h ca chính + 3h30p tăng ca')
  })

  it('đã vào ca / đã xong ca chỉ là thông tin, không báo đợi 2 phút', () => {
    const inShift = describeScanResult({ id: '1', action: 'already_in', timestamp: at })
    const done = describeScanResult({ id: '1', action: 'completed', timestamp: at })
    expect(inShift.tone).toBe('info')
    expect(done.tone).toBe('info')
    expect(done.text).toContain('phân công ca mới hoặc tăng ca')
    expect(`${inShift.text}${done.text}`).not.toContain('2 phút')
  })
})
