import { formatWorkedMinutes } from './attendanceUtils'
import { formatTimeVN } from './format'
import type { TbQrAttendanceResult } from './types'

export type ScanFeedback = { tone: 'ok' | 'info' | 'error'; text: string }

// Vào/tan ca là thành công; đã vào ca / đã xong ca chỉ là thông tin, không phải lỗi
export function describeScanResult(r: TbQrAttendanceResult): ScanFeedback {
  const at = formatTimeVN(r.timestamp)
  switch (r.action) {
    case 'check_in':
      return { tone: 'ok', text: r.is_overtime ? `Đã vào tăng ca lúc ${at}` : `Đã chấm công vào ca lúc ${at}` }
    case 'check_out': {
      const worked = formatWorkedMinutes(r.worked_minutes ?? 0)
      const label = r.is_overtime ? 'Đã kết thúc tăng ca' : r.left_early ? 'Đã tan ca sớm' : 'Đã chấm công tan ca'
      if (!r.is_overtime && r.overtime_minutes) {
        return { tone: 'ok', text: `${label} lúc ${at} · ${worked} ca chính + ${formatWorkedMinutes(r.overtime_minutes)} tăng ca` }
      }
      return { tone: 'ok', text: `${label} lúc ${at} · Ghi nhận ${worked}` }
    }
    case 'already_in':
      return { tone: 'info', text: `Bạn đã vào ca lúc ${at}. Khi tan ca hãy quét lại mã QR.` }
    case 'completed':
      return {
        tone: 'info',
        text: 'Bạn đã hoàn thành ca hôm nay. Chỉ quét tiếp khi quản lý phân công ca mới hoặc tăng ca.',
      }
    default:
      return { tone: 'info', text: 'Đã ghi nhận' }
  }
}
