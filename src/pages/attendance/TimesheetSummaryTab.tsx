import { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { MonthInput } from '../../components/MonthInput'
import { Icon } from '../../components/Icon'
import { errorMessage, formatDate, formatTimeVN, monthEnd, todayVN } from '../../lib/format'
import { fetchAllRows } from '../../lib/fetchAllRows'
import { formatWorkedMinutes, minutesToHours, totalAttendanceMinutes } from '../../lib/attendanceUtils'
import { staffDisplayName } from '../../lib/staff'
import { summarizeTimesheet } from '../../lib/timesheet'
import { tbSupabase } from '../../lib/supabase'
import type { TbAttendanceLog, TbStaffRow } from '../../lib/types'

export function TimesheetSummaryTab({ staff }: { staff: TbStaffRow[] }) {
  const [month, setMonth] = useState(() => todayVN().slice(0, 7))
  const [data, setData] = useState<{ list: TbAttendanceLog[]; error: string | null } | null>(null)

  const from = `${month}-01`
  const to = monthEnd(`${month}-01`)
  const staffMap = useMemo(() => new Map(staff.map((s) => [s.user_id, s])), [staff])

  useEffect(() => {
    let cancelled = false
    fetchAllRows((start, end) => tbSupabase
      .from('attendance_logs')
      .select('*')
      .gte('work_date', from)
      .lte('work_date', to)
      .order('work_date', { ascending: true })
      .order('check_in_at', { ascending: true })
      .order('id', { ascending: true })
      .range(start, end))
      .then(({ data: rows, error }) => {
        if (!cancelled) setData({ list: rows ?? [], error: error ? errorMessage(error) : null })
      })
    return () => {
      cancelled = true
    }
  }, [from, to])

  const summary = useMemo(() => summarizeTimesheet(data?.list ?? []), [data])

  const exportExcel = () => {
    const summarySheet = summary.map((row) => {
      const s = staffMap.get(row.userId)
      return {
        'Mã NV': s?.worker_code ?? '',
        'Họ tên': s?.full_name || s?.email || row.userId,
        'Tổ / Bộ phận': s?.department ?? '',
        'Ca mặc định': s?.shift_name ?? 'Ca chuẩn',
        'Số ngày đi làm': row.days.size,
        'Số ca chưa tan': row.openSessions,
        'Giờ ca chính (giờ)': minutesToHours(row.regularMinutes),
        'Giờ tăng ca (giờ)': minutesToHours(row.overtimeMinutes),
        'Tổng giờ công (giờ)': minutesToHours(row.totalMinutes),
        'Hiển thị giờ phút': formatWorkedMinutes(row.totalMinutes),
      }
    })

    const detailSheet = (data?.list ?? []).map((r) => {
      const s = staffMap.get(r.user_id)
      return {
        Ngày: formatDate(r.work_date),
        'Mã NV': s?.worker_code ?? '',
        'Họ tên': s?.full_name || s?.email || r.user_id,
        Tổ: s?.department ?? '',
        'Ca làm': r.shift_name || s?.shift_name || 'Ca chuẩn',
        'Vào ca': formatTimeVN(r.check_in_at, ''),
        'Tan ca': formatTimeVN(r.check_out_at, ''),
        'Giờ ca (giờ)': minutesToHours(r.worked_minutes),
        'Tăng ca (giờ)': minutesToHours(r.overtime_minutes),
        'Tổng giờ (giờ)': minutesToHours(totalAttendanceMinutes(r)),
        Nguồn: r.source === 'manual' ? 'Thủ công' : 'QR + GPS',
        'Ghi chú': r.note ?? '',
      }
    })

    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheet), 'Tong_hop_gio_cong')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailSheet), 'Chi_tiet_ngay')
    XLSX.writeFile(wb, `bang-gio-cong-${month}.xlsx`)
  }

  return (
    <div>
      <div className="tb-toolbar">
        <MonthInput label="Tháng chấm công" value={month} max={todayVN().slice(0, 7)} onChange={(value) => {
          if (value === month) return
          setData(null)
          setMonth(value)
        }} />
        <button type="button" className="primary" disabled={summary.length === 0} onClick={exportExcel}>
          <Icon name="download" size={16} />
          <span>Xuất Excel (.xlsx)</span>
        </button>
      </div>

      {!data ? (
        <div className="tb-empty">Đang tổng hợp bảng giờ công…</div>
      ) : data.error ? (
        <p className="error">{data.error}</p>
      ) : summary.length === 0 ? (
        <div className="tb-empty">Chưa có dữ liệu chấm công trong tháng {month}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nhân viên</th>
                <th>Tổ & Ca</th>
                <th>Số ngày làm</th>
                <th>Giờ ca</th>
                <th>Tăng ca</th>
                <th>Tổng giờ công</th>
                <th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((row) => {
                const s = staffMap.get(row.userId)
                return (
                  <tr key={row.userId}>
                    <td>
                      <strong>{staffDisplayName(s, row.userId)}</strong>
                      {s?.worker_code && <span className="muted"> · {s.worker_code}</span>}
                    </td>
                    <td>
                      {s?.department ?? '—'}
                      {s?.shift_name && <span className="muted"> · {s.shift_name}</span>}
                    </td>
                    <td>{row.days.size} ngày</td>
                    <td>{formatWorkedMinutes(row.regularMinutes)}</td>
                    <td>
                      {row.overtimeMinutes > 0 ? (
                        <span className="badge badge-ok">+{formatWorkedMinutes(row.overtimeMinutes)}</span>
                      ) : (
                        <span className="muted">0p</span>
                      )}
                    </td>
                    <td>
                      <strong>{formatWorkedMinutes(row.totalMinutes)}</strong>{' '}
                      <span className="muted">({minutesToHours(row.totalMinutes)}h)</span>
                    </td>
                    <td>
                      {row.openSessions > 0 ? (
                        <span className="badge badge-low">{row.openSessions} ca thiếu giờ ra</span>
                      ) : (
                        <span className="badge badge-ok">Đầy đủ</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
