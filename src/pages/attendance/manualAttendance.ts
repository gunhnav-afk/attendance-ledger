import { isOvernightShift } from '../../lib/shifts'
import type { TbWorkshopShift } from '../../lib/types'

export const OVERTIME_PRESETS = [
  { label: '0p', value: 0 },
  { label: '+30p', value: 30 },
  { label: '+1h', value: 60 },
  { label: '+1h30p', value: 90 },
  { label: '+2h', value: 120 },
]

export const MAX_OVERTIME_MINUTES = 1440
export const DEFAULT_CHECK_IN = '07:30'
export const DEFAULT_CHECK_OUT = '17:00'

// Tổ May theo ca mặc định chấm theo giờ chuẩn 08:00–17:00 (khớp uses_standard_sewing_hours trong DB)
const STANDARD_SEWING = { department: 'May', checkIn: '08:00', checkOut: '17:00' }

export function manualShiftTimes(department: string | undefined, shift: TbWorkshopShift | null | undefined) {
  if (department === STANDARD_SEWING.department && (!shift || shift.is_default)) {
    return { checkIn: STANDARD_SEWING.checkIn, checkOut: STANDARD_SEWING.checkOut, checkOutNextDay: false }
  }
  return {
    checkIn: shift?.start_time.slice(0, 5) ?? DEFAULT_CHECK_IN,
    checkOut: shift?.end_time.slice(0, 5) ?? DEFAULT_CHECK_OUT,
    checkOutNextDay: isOvernightShift(shift),
  }
}
