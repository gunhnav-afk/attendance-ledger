import type { TbOrderVariant } from './types'

export const DEFAULT_ORDER_SIZES = ['S', 'M', 'L', 'XL'] as const

export function normalizeOrderVariants(variants: TbOrderVariant[]): TbOrderVariant[] {
  const out: TbOrderVariant[] = []
  for (const v of variants) {
    const color = v.color.trim()
    const sizes: Record<string, number> = {}
    for (const [k, raw] of Object.entries(v.sizes ?? {})) {
      const size = k.trim().toUpperCase()
      const qty = Math.trunc(Number(raw))
      if (size && Number.isFinite(qty) && qty > 0) sizes[size] = qty
    }
    if (color || Object.keys(sizes).length > 0) {
      out.push({ color: color || 'Mặc định', sizes })
    }
  }
  return out
}

export function sumOrderVariants(variants: TbOrderVariant[]): number {
  let total = 0
  for (const v of variants) {
    for (const qty of Object.values(v.sizes ?? {})) {
      const n = Math.trunc(Number(qty))
      if (Number.isFinite(n) && n > 0) total += n
    }
  }
  return total
}

// Số lượng cắt tự lấy theo tổng màu/size; khi xoá hết size thì xoá luôn số đã tự điền
export function syncPlannedQty(prevVariants: TbOrderVariant[], nextVariants: TbOrderVariant[], prevPlanned: string): string {
  const nextSum = sumOrderVariants(nextVariants)
  if (nextSum > 0) return String(nextSum)
  return sumOrderVariants(prevVariants) > 0 ? '' : prevPlanned
}

export function formatVariantLine(variant: TbOrderVariant): string {
  const entries = Object.entries(variant.sizes ?? {}).filter(([, q]) => q > 0)
  const subtotal = entries.reduce((s, [, q]) => s + q, 0)
  if (entries.length === 0) return variant.color
  const parts = entries.map(([size, qty]) => `${size} ${qty}`).join(' · ')
  return `${variant.color}: ${parts} (${subtotal})`
}

export function calcOrderLoss(cutQty: number, deliveredQty: number): {
  cut: number
  delivered: number
  dropped: number
  extra: number
} {
  const cut = Math.max(0, Math.trunc(cutQty))
  const delivered = Math.max(0, Math.trunc(deliveredQty))
  return {
    cut,
    delivered,
    dropped: Math.max(0, cut - delivered),
    extra: Math.max(0, delivered - cut),
  }
}
