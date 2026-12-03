import { totalAttendanceMinutes } from './attendanceUtils'
import type { TbAttendanceLog } from './types'

export type TimesheetRow = {
  userId: string
  days: Set<string>
  sessions: number
  openSessions: number
  regularMinutes: number
  overtimeMinutes: number
  totalMinutes: number
}

// Gộp lượt chấm công theo nhân viên, sắp xếp giảm dần theo tổng giờ công
export function summarizeTimesheet(
  logs: Pick<TbAttendanceLog, 'user_id' | 'work_date' | 'check_out_at' | 'worked_minutes' | 'overtime_minutes'>[],
): TimesheetRow[] {
  const byUser = new Map<string, TimesheetRow>()
  for (const r of logs) {
    let entry = byUser.get(r.user_id)
    if (!entry) {
      entry = {
        userId: r.user_id,
        days: new Set(),
        sessions: 0,
        openSessions: 0,
        regularMinutes: 0,
        overtimeMinutes: 0,
        totalMinutes: 0,
      }
      byUser.set(r.user_id, entry)
    }
    entry.days.add(r.work_date)
    entry.sessions += 1
    if (!r.check_out_at) entry.openSessions += 1
    entry.regularMinutes += r.worked_minutes || 0
    entry.overtimeMinutes += r.overtime_minutes || 0
    entry.totalMinutes += totalAttendanceMinutes(r)
  }
  return [...byUser.values()].sort((a, b) => b.totalMinutes - a.totalMinutes)
}
