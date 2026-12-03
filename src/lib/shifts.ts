import type { TbShiftBreak, TbWorkshopShift } from './types'

const MINUTES_PER_DAY = 1440

type ShiftTimes = Pick<TbWorkshopShift, 'start_time' | 'end_time'>

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : Number.NaN
}

// Phút tính từ giờ vào ca, xoay vòng qua nửa đêm cho ca đêm
function offsetFromStart(hhmm: string, start: string): number {
  return (toMinutes(hhmm) - toMinutes(start) + MINUTES_PER_DAY) % MINUTES_PER_DAY
}

export function formatShiftLabel(shift: Pick<TbWorkshopShift, 'name'> & ShiftTimes): string {
  return `${shift.name} (${shift.start_time.slice(0, 5)}–${shift.end_time.slice(0, 5)})`
}

export function isOvernightShift(shift: ShiftTimes | null | undefined): boolean {
  return Boolean(shift && shift.end_time <= shift.start_time)
}

export function shiftDurationMinutes(start: string, end: string): number {
  return offsetFromStart(end, start) || MINUTES_PER_DAY
}

export function shiftBreaksOf(sh: Pick<TbWorkshopShift, 'breaks' | 'break_start' | 'break_end'>): TbShiftBreak[] {
  if (Array.isArray(sh.breaks) && sh.breaks.length > 0) {
    return sh.breaks
      .filter((b) => b?.start && b?.end)
      .map((b) => ({ start: b.start.slice(0, 5), end: b.end.slice(0, 5) }))
  }
  if (sh.break_start && sh.break_end) {
    return [{ start: sh.break_start.slice(0, 5), end: sh.break_end.slice(0, 5) }]
  }
  return []
}

export function breakMinutes(b: TbShiftBreak): number {
  const minutes = toMinutes(b.end) - toMinutes(b.start)
  return Number.isFinite(minutes) ? Math.max(0, minutes) : 0
}

// Sắp xếp giờ nghỉ theo thứ tự trong ca và kiểm tra hợp lệ; trả về thông báo lỗi nếu sai
export function normalizeShiftBreaks(
  start: string,
  end: string,
  breaks: TbShiftBreak[],
): { ok: true; breaks: TbShiftBreak[] } | { ok: false; error: string } {
  const duration = shiftDurationMinutes(start, end)
  const sorted = [...breaks].sort((a, b) => offsetFromStart(a.start, start) - offsetFromStart(b.start, start))
  for (let i = 0; i < sorted.length; i += 1) {
    const b = sorted[i]
    if (!b.start || !b.end || b.end <= b.start) {
      return { ok: false, error: 'Giờ kết thúc nghỉ phải sau giờ bắt đầu nghỉ' }
    }
    if (offsetFromStart(b.start, start) + breakMinutes(b) > duration) {
      return { ok: false, error: `Giờ nghỉ ${b.start}–${b.end} phải nằm trong giờ làm của ca` }
    }
    const prev = sorted[i - 1]
    if (prev && offsetFromStart(b.start, start) < offsetFromStart(prev.start, start) + breakMinutes(prev)) {
      return { ok: false, error: 'Các khung giờ nghỉ không được chồng lên nhau' }
    }
  }
  return { ok: true, breaks: sorted }
}
