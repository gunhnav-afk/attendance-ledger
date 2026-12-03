const plainNumber = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 })

// Số tiền không kèm ký hiệu ₫ (dùng khi tiêu đề cột đã ghi đơn vị)
export function formatAmount(value: number): string {
  return plainNumber.format(value)
}

// Ngày hôm nay theo giờ Việt Nam, dạng 'YYYY-MM-DD' (khớp mặc định trong DB)
export function todayVN(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())
}

// Lấy thông báo lỗi đọc được từ lỗi Supabase / PostgREST
export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message)
  }
  return 'Đã có lỗi xảy ra'
}

// 'YYYY-MM-DD' → 'dd/mm/yyyy'
export function formatDate(iso: string): string {
  return iso.split('-').reverse().join('/')
}

// Ngày tháng: làm việc trên chuỗi 'YYYY-MM-DD' theo UTC để không lệch múi giờ
function toISO(time: number): string {
  return new Date(time).toISOString().slice(0, 10)
}

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split('-').map(Number)
  return [y, m - 1, d]
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = parts(iso)
  return toISO(Date.UTC(y, m, d + days))
}

// Ngày đầu / cuối tháng, lệch `offset` tháng so với tháng chứa `iso`
export function monthStart(iso: string, offset = 0): string {
  const [y, m] = parts(iso)
  return toISO(Date.UTC(y, m + offset, 1))
}

export function monthEnd(iso: string, offset = 0): string {
  const [y, m] = parts(iso)
  return toISO(Date.UTC(y, m + offset + 1, 0))
}

// Giờ:phút theo giờ Việt Nam từ timestamp ISO
export function formatTimeVN(iso: string | null | undefined, empty = '—'): string {
  if (!iso) return empty
  return new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

// Ghép ngày 'YYYY-MM-DD' + 'HH:mm' thành ISO theo giờ Việt Nam
export function buildVnIso(dateStr: string, hhmm: string): string {
  return `${dateStr}T${hhmm}:00+07:00`
}
