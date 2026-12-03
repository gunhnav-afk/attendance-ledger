import { useEffect, useState } from 'react'
import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { errorMessage } from '../lib/format'
import { tbSupabase } from '../lib/supabase'
import type { TbStaffRow, TbWorkshopShift } from '../lib/types'
import { DailyAttendanceTab } from './attendance/DailyAttendanceTab'
import { ShiftsManagerTab } from './attendance/ShiftsManagerTab'
import { TimesheetSummaryTab } from './attendance/TimesheetSummaryTab'

export function AttendanceAdminPage() {
  const [staff, setStaff] = useState<TbStaffRow[]>([])
  const [shifts, setShifts] = useState<TbWorkshopShift[]>([])
  const [shiftVer, setShiftVer] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    tbSupabase.rpc('workshop_list_staff').then(({ data, error }) => {
      if (cancelled) return
      if (error) setLoadError(`Không tải được danh sách nhân viên: ${errorMessage(error)}`)
      else setStaff(data ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [shiftVer])

  useEffect(() => {
    let cancelled = false
    tbSupabase
      .from('workshop_shifts')
      .select('*')
      .order('is_default', { ascending: false })
      .order('start_time', { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setLoadError(`Không tải được danh sách ca: ${errorMessage(error)}`)
        else setShifts(data ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [shiftVer])

  return (
    <section>
      <div className="tb-page-head">
        <div className="tb-page-title-group">
          <h1>Bảng chấm công</h1>
          <p className="tb-page-sub">Ca làm trong ngày, tăng ca và tổng hợp giờ công tháng</p>
        </div>
        <nav className="tb-segmented" aria-label="Chế độ xem chấm công">
          <NavLink to="/attendance/today">
            <Icon name="calendar" size={15} />
            <span>Theo ngày</span>
          </NavLink>
          <NavLink to="/attendance/timesheet">
            <Icon name="report" size={15} />
            <span>Tổng hợp tháng</span>
          </NavLink>
          <NavLink to="/attendance/shifts">
            <Icon name="manage" size={15} />
            <span>Ca làm việc</span>
          </NavLink>
        </nav>
      </div>

      {loadError && <p className="error">{loadError}</p>}

      <Routes>
        <Route index element={<Navigate to="today" replace />} />
        <Route path="today" element={<DailyAttendanceTab staff={staff} shifts={shifts} />} />
        <Route path="timesheet" element={<TimesheetSummaryTab staff={staff} />} />
        <Route
          path="shifts"
          element={<ShiftsManagerTab shifts={shifts} onChanged={() => setShiftVer((v) => v + 1)} />}
        />
        <Route path="qr-map" element={<Navigate to="/qr-setup" replace />} />
      </Routes>
    </section>
  )
}
