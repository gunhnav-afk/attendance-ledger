import { describe, expect, it } from 'vitest'
import { calcOrderLoss, formatVariantLine, normalizeOrderVariants, sumOrderVariants, syncPlannedQty } from './orderVariants'

describe('orderVariants', () => {
  it('tính tổng số lượng cắt theo màu và size (ví dụ Lá rừng)', () => {
    const variants = normalizeOrderVariants([
      { color: 'Lá rừng nhạt', sizes: { S: 61, M: 41, L: 0 } },
      { color: 'Lá rừng xám', sizes: { S: 18, M: 18 } },
    ])
    expect(variants).toEqual([
      { color: 'Lá rừng nhạt', sizes: { S: 61, M: 41 } },
      { color: 'Lá rừng xám', sizes: { S: 18, M: 18 } },
    ])
    expect(sumOrderVariants(variants)).toBe(138)
    expect(formatVariantLine(variants[0])).toBe('Lá rừng nhạt: S 61 · M 41 (102)')
    expect(formatVariantLine(variants[1])).toBe('Lá rừng xám: S 18 · M 18 (36)')
  })

  it('tính số lượng rớt giữa số lượng cắt và thực tế giao', () => {
    expect(calcOrderLoss(138, 135)).toEqual({ cut: 138, delivered: 135, dropped: 3, extra: 0 })
    expect(calcOrderLoss(138, 138)).toEqual({ cut: 138, delivered: 138, dropped: 0, extra: 0 })
    expect(calcOrderLoss(138, 140)).toEqual({ cut: 138, delivered: 140, dropped: 0, extra: 2 })
  })

  it('đồng bộ số lượng cắt theo size và xoá số tự điền khi bỏ hết size', () => {
    const withM = [{ color: 'Xanh', sizes: { M: 5 } }]
    const empty = [{ color: 'Xanh', sizes: {} }]
    expect(syncPlannedQty(empty, withM, '')).toBe('5')
    expect(syncPlannedQty(withM, empty, '5')).toBe('')
    expect(syncPlannedQty(empty, empty, '120')).toBe('120')
  })
})
