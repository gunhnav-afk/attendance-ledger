import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, Route, Routes, Navigate } from 'react-router-dom'
import * as XLSX from 'xlsx'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { DatePicker } from '../components/DatePicker'
import { MonthInput } from '../components/MonthInput'
import { Icon } from '../components/Icon'
import { TimeInput24h } from '../components/TimeInput24h'
import { addDays, errorMessage, formatDate, monthEnd, monthStart, todayVN } from '../lib/format'
import { fetchAllRows } from '../lib/fetchAllRows'
import { formatWorkedMinutes, minutesToHours } from '../lib/attendanceUtils'
import { tbSupabase } from '../lib/supabase'
import { useWorkshop } from '../lib/workshop'
import type { TbAttendanceGrant, TbAttendanceLog, TbShiftBreak, TbStaffRow, TbWorkshopShift } from '../lib/types'

const OVERTIME_PRESETS = [
  { label: '0p', value: 0 },
  { label: '+30p', value: 30 },
  { label: '+1h', value: 60 },
  { label: '+1h30p', value: 90 },
  { label: '+2h', value: 120 },
]

function formatTimeInputVN(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function buildVnIso(dateStr: string, hhmm: string): string {
  return `${dateStr}T${hhmm}:00+07:00`
}

const isOvernight = (shift: TbWorkshopShift | null | undefined) =>
  Boolean(shift && shift.end_time <= shift.start_time)

function manualShiftTimes(department: string | undefined, shift: TbWorkshopShift | null | undefined) {
  if (department === 'May' && (!shift || shift.is_default)) {
    return { checkIn: '08:00', checkOut: '17:00', checkOutNextDay: false }
  }
  return {
    checkIn: shift?.start_time.slice(0, 5) ?? '07:30',
    checkOut: shift?.end_time.slice(0, 5) ?? '17:00',
    checkOutNextDay: isOvernight(shift),
  }
}

function DailyAttendanceTab({ staff, shifts }: { staff: TbStaffRow[]; shifts: TbWorkshopShift[] }) {
  const toast = useToast()
  const confirm = useConfirm()
  const { config } = useWorkshop()
  const [date, setDate] = useState(todayVN())
  const [rows, setRows] = useState<{ list: TbAttendanceLog[]; error: string | null } | null>(null)
  const [version, setVersion] = useState(0)
  const [showManual, setShowManual] = useState(false)
  const [editingRow, setEditingRow] = useState<TbAttendanceLog | null>(null)
  const editingId = editingRow?.id ?? null
  const [form, setForm] = useState({
    userId: '',
    shiftId: '',
    checkIn: '07:30',
    checkOut: '17:00',
    checkOutNextDay: false,
    overtimeMinutes: '',
    note: '',
  })
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [grants, setGrants] = useState<TbAttendanceGrant[]>([])
  const [grantForm, setGrantForm] = useState<{ userId: string; kind: string; note: string } | null>(null)
  const [grantSaving, setGrantSaving] = useState(false)

  const staffMap = useMemo(() => new Map(staff.map((s) => [s.user_id, s])), [staff])
  const approvedStaff = useMemo(() => staff.filter((s) => s.status === 'approved'), [staff])
  const defaultShift = useMemo(() => shifts.find((s) => s.is_default) ?? null, [shifts])

  useEffect(() => {
    let cancelled = false
    fetchAllRows((from, to) => tbSupabase
      .from('attendance_logs')
      .select('*')
      .eq('work_date', date)
      .order('check_in_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to))
      .then(({ data, error }) => {
        if (!cancelled) setRows({ list: data ?? [], error: error ? errorMessage(error) : null })
      })
    return () => {
      cancelled = true
    }
  }, [date, version])

  useEffect(() => {
    let cancelled = false
    fetchAllRows((from, to) => tbSupabase
      .from('attendance_grants')
      .select('*')
      .eq('work_date', date)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to))
      .then(({ data }) => {
        if (!cancelled) setGrants(data ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [date, version])

  const canGrant = date >= todayVN()
  const shiftNameById = useMemo(() => new Map(shifts.map((sh) => [sh.id, sh.name])), [shifts])

  const saveGrant = async () => {
    if (!grantForm?.userId) return
    setGrantSaving(true)
    const isOvertime = grantForm.kind === 'overtime'
    const { error } = await tbSupabase.rpc('workshop_grant_attendance', {
      p_user_id: grantForm.userId,
      p_work_date: date,
      p_kind: isOvertime ? 'overtime' : 'shift',
      p_shift_id: isOvertime ? null : grantForm.kind,
      p_note: grantForm.note.trim() || null,
    })
    setGrantSaving(false)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    const person = staffMap.get(grantForm.userId)?.full_name || 'nhân viên'
    toast.success(`Đã phân công ${isOvertime ? 'tăng ca' : shiftNameById.get(grantForm.kind)} cho ${person}`)
    setGrantForm(null)
    setVersion((v) => v + 1)
  }

  const revokeGrant = async (g: TbAttendanceGrant) => {
    const { error } = await tbSupabase.rpc('workshop_revoke_attendance_grant', { p_grant_id: g.id })
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success('Đã huỷ phân công')
    setVersion((v) => v + 1)
  }

  const stats = useMemo(() => {
    const list = rows?.list ?? []
    const working = list.filter((r) => !r.check_out_at).length
    const done = list.filter((r) => Boolean(r.check_out_at)).length
    const totalMinutes = list.reduce((sum, r) => sum + (r.worked_minutes || 0) + (r.overtime_minutes || 0), 0)
    return { working, done, totalMinutes }
  }, [rows])

  const startNewManual = () => {
    const firstWorker = approvedStaff[0]
    const shift = shifts.find((s) => s.id === firstWorker?.shift_id) ?? defaultShift
    setEditingRow(null)
    setFormError(null)
    setForm({
      userId: firstWorker?.user_id ?? '',
      shiftId: shift?.id ?? '',
      ...manualShiftTimes(firstWorker?.department, shift),
      overtimeMinutes: '',
      note: '',
    })
    setShowManual(true)
  }

  const startEditRow = (r: TbAttendanceLog, focusOvertime = false) => {
    const personShiftId = r.shift_id ?? staffMap.get(r.user_id)?.shift_id ?? defaultShift?.id ?? ''
    const savedOvertime = r.sewing_standard ? r.overtime_override_minutes : r.overtime_minutes || null
    const overtimeMinutes = focusOvertime ? r.overtime_minutes || 60 : savedOvertime
    setEditingRow(r)
    setFormError(null)
    setForm({
      userId: r.user_id,
      shiftId: personShiftId,
      checkIn: formatTimeInputVN(r.check_in_at) || '07:30',
      checkOut: formatTimeInputVN(r.check_out_at),
      checkOutNextDay: Boolean(r.check_out_at && new Date(r.check_out_at) >= new Date(buildVnIso(addDays(r.work_date, 1), '00:00'))),
      overtimeMinutes: String(overtimeMinutes ?? ''),
      note: r.note ?? '',
    })
    setShowManual(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const onSelectWorker = (userId: string) => {
    const worker = staffMap.get(userId)
    const shift = shifts.find((s) => s.id === worker?.shift_id) ?? defaultShift
    setForm((prev) => ({
      ...prev,
      userId,
      shiftId: shift?.id ?? '',
      ...(editingId ? {} : manualShiftTimes(worker?.department, shift)),
    }))
  }

  const onSelectShift = (shiftId: string) => {
    const worker = staffMap.get(form.userId)
    const shift = shifts.find((s) => s.id === (shiftId || worker?.shift_id)) ?? defaultShift
    setForm((prev) => ({
      ...prev,
      shiftId,
      ...(editingId ? {} : manualShiftTimes(worker?.department, shift)),
    }))
  }

  const saveManual = async () => {
    setFormError(null)
    if (!form.userId) return setFormError('Chọn nhân viên cần ghi công')
    if (!form.checkIn) return setFormError('Nhập giờ vào ca')

    const checkInIso = editingRow && form.checkIn === formatTimeInputVN(editingRow.check_in_at)
      ? editingRow.check_in_at
      : buildVnIso(date, form.checkIn)
    const checkOutDate = form.checkOutNextDay ? addDays(date, 1) : date
    let checkOutIso = form.checkOut ? buildVnIso(checkOutDate, form.checkOut) : null
    if (editingRow?.check_out_at && checkOutIso
      && Math.floor(Date.parse(checkOutIso) / 60_000) === Math.floor(Date.parse(editingRow.check_out_at) / 60_000)) {
      checkOutIso = editingRow.check_out_at
    }
    if (checkOutIso && Date.parse(checkOutIso) <= Date.parse(checkInIso)) {
      return setFormError('Giờ tan ca phải sau giờ vào ca')
    }
    const otMin = form.overtimeMinutes === '' ? null : Number(form.overtimeMinutes)
    if (otMin !== null && (!Number.isInteger(otMin) || otMin < 0 || otMin > 1440)) {
      return setFormError('Nhập số phút tăng ca từ 0 đến 1440')
    }

    setSaving(true)
    const { error } = await tbSupabase.rpc('admin_upsert_attendance', {
      p_attendance_id: editingId,
      p_user_id: form.userId,
      p_work_date: date,
      p_check_in_at: checkInIso,
      p_check_out_at: checkOutIso,
      p_note: form.note.trim() || null,
      p_shift_id: form.shiftId || null,
      p_overtime_minutes: otMin,
    })
    setSaving(false)
    if (error) return setFormError(errorMessage(error))

    toast.success(editingId ? 'Đã cập nhật giờ công và tăng ca' : 'Đã thêm chấm công bù')
    setShowManual(false)
    setEditingRow(null)
    setVersion((v) => v + 1)
  }

  const removeRow = async (r: TbAttendanceLog) => {
    const person = staffMap.get(r.user_id)?.full_name || staffMap.get(r.user_id)?.email || 'nhân viên'
    const ok = await confirm({
      title: 'Xoá lượt chấm công',
      message: `Xoá lượt chấm công ngày ${formatDate(r.work_date)} của ${person}?`,
      confirmText: 'Xoá',
      cancelText: 'Đóng',
      danger: true,
    })
    if (!ok) return
    const { error } = await tbSupabase.rpc('admin_delete_attendance', { p_attendance_id: r.id })
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success('Đã xoá lượt chấm công')
    setVersion((v) => v + 1)
  }

  const hasGps = config?.latitude != null && config?.longitude != null

  return (
    <div>
      {!hasGps && (
        <div className="tb-gps-status warn" style={{ marginBottom: 16 }}>
          <span>Chưa ghim vị trí GPS của xưởng để mở quét QR chấm công</span>
          <Link to="/qr-setup" className="tb-btn">
            <Icon name="qr" size={16} />
            <span>Cài đặt vị trí & Mã QR</span>
          </Link>
        </div>
      )}

      <div className="tb-stats">
        <div className="tb-stat">
          <span className="tb-stat-label">Đang trong ca</span>
          <span className="tb-stat-value">{stats.working} người</span>
        </div>
        <div className="tb-stat">
          <span className="tb-stat-label">Đã tan ca</span>
          <span className="tb-stat-value">{stats.done} lượt</span>
        </div>
        <div className="tb-stat">
          <span className="tb-stat-label">Tổng giờ công (gồm tăng ca)</span>
          <span className="tb-stat-value">{formatWorkedMinutes(stats.totalMinutes)}</span>
        </div>
      </div>

      <div className="tb-toolbar">
        <div className="tb-inline-actions">
          <div style={{ width: 210 }}>
            <DatePicker label="Ngày chấm công" value={date} onChange={(value) => {
              setDate(value)
              setRows(null)
              setGrants([])
              setShowManual(false)
              setEditingRow(null)
              setGrantForm(null)
            }} />
          </div>
          <button type="button" onClick={() => setVersion((v) => v + 1)}>
            Làm mới
          </button>
        </div>
        <div className="tb-inline-actions">
          <Link to="/qr-setup" className="tb-btn">
            <Icon name="printer" size={16} />
            <span>In bảng QR</span>
          </Link>
          {canGrant && (
            <button
              type="button"
              onClick={() => setGrantForm({ userId: approvedStaff[0]?.user_id ?? '', kind: 'overtime', note: '' })}
            >
              <span>Phân công ca / Tăng ca</span>
            </button>
          )}
          <button type="button" className="primary" onClick={startNewManual} disabled={date > todayVN()}>
            <span>Chấm công bù / Tăng ca</span>
          </button>
        </div>
      </div>

      {showManual && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <div className="tb-toolbar" style={{ marginBottom: 0 }}>
            <h2>
              {editingId ? 'Sửa giờ công & Tăng ca' : 'Chấm công bù'} · {formatDate(date)}
            </h2>
            <button type="button" className="tb-ghost" onClick={() => setShowManual(false)}>
              Đóng
            </button>
          </div>
          <div className="tb-grid-4">
            <label>
              <span className="tb-field-label">Nhân viên</span>
              <select value={form.userId} disabled={Boolean(editingRow?.grant_id)} onChange={(e) => onSelectWorker(e.target.value)}>
                <option value="">Chọn nhân viên</option>
                {approvedStaff.map((s) => (
                  <option key={s.user_id} value={s.user_id}>
                    {s.full_name || s.email} ({s.department})
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="tb-field-label">Ca làm việc</span>
              <select value={form.shiftId} disabled={Boolean(editingRow?.is_overtime)} onChange={(e) => onSelectShift(e.target.value)}>
                <option value="">Ca mặc định</option>
                {shifts.map((sh) => {
                  const { checkIn, checkOut } = manualShiftTimes(staffMap.get(form.userId)?.department, sh)
                  return <option key={sh.id} value={sh.id}>{sh.name} ({checkIn}–{checkOut})</option>
                })}
              </select>
            </label>
            <div className="tb-field">
              <span className="tb-field-label">Giờ vào ca</span>
              <TimeInput24h
                label="Giờ vào ca"
                value={form.checkIn}
                onChange={(checkIn) => setForm({ ...form, checkIn })}
              />
            </div>
            <div className="tb-field">
              <span className="tb-field-label">Giờ tan ca</span>
              <TimeInput24h
                label="Giờ tan ca"
                allowEmpty
                placeholder="Chưa tan ca"
                value={form.checkOut}
                onChange={(checkOut) => setForm({ ...form, checkOut })}
              />
              <label className="tb-check-inline">
                <input
                  type="checkbox"
                  checked={form.checkOutNextDay}
                  onChange={(e) => setForm({ ...form, checkOutNextDay: e.target.checked })}
                />
                <span>Ngày hôm sau</span>
              </label>
            </div>
          </div>

          <div className="tb-grid-2">
            <div className="tb-field">
              <span className="tb-field-label">Tăng ca (phút)</span>
              <div className="tb-inline-actions">
                <input
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  placeholder="Tự tính"
                  style={{ width: 100 }}
                  value={form.overtimeMinutes}
                  onChange={(e) => setForm({ ...form, overtimeMinutes: e.target.value })}
                />
                {OVERTIME_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    className={form.overtimeMinutes === String(p.value) ? 'primary' : undefined}
                    onClick={() => setForm({ ...form, overtimeMinutes: String(p.value) })}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <label>
              <span className="tb-field-label">Ghi chú tăng ca / điều chỉnh</span>
              <input
                type="text"
                placeholder="Ở lại tăng ca hàng gấp, quên quét lúc về…"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </label>
          </div>

          {formError && <p className="error">{formError}</p>}
          <div className="tb-inline-actions">
            <button type="button" className="primary" disabled={saving} onClick={saveManual}>
              {saving ? 'Đang lưu…' : 'Lưu giờ công'}
            </button>
            <button type="button" onClick={() => setShowManual(false)}>
              Huỷ
            </button>
          </div>
        </div>
      )}

      {grantForm && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <div className="tb-toolbar" style={{ marginBottom: 0 }}>
            <h2>Phân công quét thêm · {formatDate(date)}</h2>
            <button type="button" className="tb-ghost" onClick={() => setGrantForm(null)}>
              Đóng
            </button>
          </div>
          <p className="tb-card-desc" style={{ margin: 0 }}>
            Nhân viên đã tan ca chỉ quét QR tiếp được khi có phân công này
          </p>
          <div className="tb-grid-4">
            <label className="tb-span-2">
              <span className="tb-field-label">Nhân viên</span>
              <select
                value={grantForm.userId}
                onChange={(e) => setGrantForm({ ...grantForm, userId: e.target.value })}
              >
                {approvedStaff.map((st) => (
                  <option key={st.user_id} value={st.user_id}>
                    {st.full_name || st.email} ({st.department})
                  </option>
                ))}
              </select>
            </label>
            <label className="tb-span-2">
              <span className="tb-field-label">Phân công</span>
              <select value={grantForm.kind} onChange={(e) => setGrantForm({ ...grantForm, kind: e.target.value })}>
                <option value="overtime">Tăng ca (tính giờ tăng ca)</option>
                {shifts.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.name} ({sh.start_time.slice(0, 5)}–{sh.end_time.slice(0, 5)})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            <span className="tb-field-label">Ghi chú</span>
            <input
              type="text"
              placeholder="Tăng ca hàng gấp, thay ca tối…"
              value={grantForm.note}
              onChange={(e) => setGrantForm({ ...grantForm, note: e.target.value })}
            />
          </label>
          <div className="tb-inline-actions">
            <button type="button" className="primary" disabled={grantSaving} onClick={saveGrant}>
              {grantSaving ? 'Đang lưu…' : 'Lưu phân công'}
            </button>
            <button type="button" onClick={() => setGrantForm(null)}>
              Huỷ
            </button>
          </div>
        </div>
      )}

      {grants.length > 0 && (
        <div className="tb-approval-box">
          <h2>
            Phân công quét thêm
            <span className="badge badge-low">{grants.length}</span>
          </h2>
          <div className="tb-approval-list">
            {grants.map((g) => {
              const person = staffMap.get(g.user_id)
              return (
                <div key={g.id} className="tb-approval-row">
                  <div>
                    <strong style={{ display: 'block', color: 'var(--text-h)' }}>
                      {person?.full_name || person?.email || g.user_id.slice(0, 8)}
                    </strong>
                    <span className="muted" style={{ fontSize: 12.5 }}>
                      {g.kind === 'overtime' ? 'Tăng ca' : (shiftNameById.get(g.shift_id ?? '') ?? 'Ca phân công')}
                      {g.note ? ` · ${g.note}` : ''}
                    </span>
                  </div>
                  {g.used_attendance_id ? (
                    <span className="badge badge-ok">Đã quét</span>
                  ) : (
                    <div className="tb-inline-actions">
                      <span className="badge badge-low">Chờ quét</span>
                      <button type="button" className="link danger" onClick={() => revokeGrant(g)}>
                        Huỷ
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {!rows ? (
        <div className="tb-empty">Đang tải danh sách chấm công…</div>
      ) : rows.error ? (
        <p className="error">{rows.error}</p>
      ) : rows.list.length === 0 ? (
        <div className="tb-empty">Chưa có lượt chấm công nào trong ngày {formatDate(date)}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nhân viên</th>
                <th>Tổ</th>
                <th>Ca làm</th>
                <th>Vào ca</th>
                <th>Tan ca</th>
                <th>Giờ công</th>
                <th>Tăng ca</th>
                <th>Ghi chú</th>
                <th aria-label="Thao tác" />
              </tr>
            </thead>
            <tbody>
              {rows.list.map((r) => {
                const info = staffMap.get(r.user_id)
                const totalMin = (r.worked_minutes || 0) + (r.overtime_minutes || 0)
                return (
                  <tr key={r.id}>
                    <td>
                      <strong>{info?.full_name || info?.email || r.user_id.slice(0, 8)}</strong>
                      {info?.worker_code && <span className="muted"> · {info.worker_code}</span>}
                    </td>
                    <td>{info?.department ?? '—'}</td>
                    <td className="muted">
                      {r.shift_name || info?.shift_name || 'Ca chuẩn'}
                      {r.is_overtime && (
                        <span className="badge badge-ok" style={{ marginLeft: 8 }}>
                          Tăng ca QR
                        </span>
                      )}
                    </td>
                    <td>{formatTimeInputVN(r.check_in_at)}</td>
                    <td>
                      {r.check_out_at ? (
                        <>
                          {formatTimeInputVN(r.check_out_at)}
                          {r.left_early && (
                            <span className="badge badge-out" style={{ marginLeft: 8 }}>
                              Về sớm
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="badge badge-low">Đang làm</span>
                      )}
                    </td>
                    <td>
                      <strong>{r.check_out_at || r.overtime_minutes > 0 ? formatWorkedMinutes(totalMin) : '—'}</strong>
                    </td>
                    <td>
                      {r.overtime_minutes > 0 ? (
                        <span className="badge badge-ok">+{formatWorkedMinutes(r.overtime_minutes)}</span>
                      ) : (
                        <span className="muted">0p</span>
                      )}
                    </td>
                    <td className="muted tb-cell-wrap">{r.note ?? ''}</td>
                    <td className="actions">
                      {canGrant && r.check_out_at && (
                        <button
                          type="button"
                          className="link"
                          onClick={() => {
                            setGrantForm({ userId: r.user_id, kind: 'overtime', note: '' })
                            window.scrollTo({ top: 0, behavior: 'smooth' })
                          }}
                        >
                          Phân công
                        </button>
                      )}
                      <button type="button" className="link" onClick={() => startEditRow(r, true)}>
                        + Tăng ca
                      </button>
                      <button type="button" className="link" onClick={() => startEditRow(r, false)}>
                        Sửa
                      </button>
                      <button type="button" className="link danger" onClick={() => removeRow(r)}>
                        Xoá
                      </button>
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

function TimesheetSummaryTab({ staff }: { staff: TbStaffRow[] }) {
  const [month, setMonth] = useState(() => todayVN().slice(0, 7))
  const [data, setData] = useState<{ list: TbAttendanceLog[]; error: string | null } | null>(null)

  const from = monthStart(`${month}-01`)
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

  const summary = useMemo(() => {
    const byUser = new Map<
      string,
      {
        userId: string
        days: Set<string>
        sessions: number
        openSessions: number
        regularMinutes: number
        overtimeMinutes: number
        totalMinutes: number
      }
    >()
    for (const r of data?.list ?? []) {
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
      entry.totalMinutes += (r.worked_minutes || 0) + (r.overtime_minutes || 0)
    }
    return [...byUser.values()].sort((a, b) => b.totalMinutes - a.totalMinutes)
  }, [data])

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
        'Ca làm': r.shift_name ?? s?.shift_name ?? 'Ca chuẩn',
        'Vào ca': formatTimeInputVN(r.check_in_at),
        'Tan ca': formatTimeInputVN(r.check_out_at),
        'Giờ ca (giờ)': minutesToHours(r.worked_minutes),
        'Tăng ca (giờ)': minutesToHours(r.overtime_minutes),
        'Tổng giờ (giờ)': minutesToHours((r.worked_minutes || 0) + (r.overtime_minutes || 0)),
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
                      <strong>{s?.full_name || s?.email || row.userId.slice(0, 8)}</strong>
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

function shiftBreaksOf(sh: Pick<TbWorkshopShift, 'breaks' | 'break_start' | 'break_end'>): TbShiftBreak[] {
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

function breakMinutes(b: TbShiftBreak): number {
  const [sh, sm] = b.start.split(':').map(Number)
  const [eh, em] = b.end.split(':').map(Number)
  if (!Number.isFinite(sh) || !Number.isFinite(sm) || !Number.isFinite(eh) || !Number.isFinite(em)) return 0
  return Math.max(0, eh * 60 + em - (sh * 60 + sm))
}

function ShiftsManagerTab({
  shifts,
  onChanged,
}: {
  shifts: TbWorkshopShift[]
  onChanged: () => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const { reload: reloadConfig } = useWorkshop()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [name, setName] = useState('')
  const [startTime, setStartTime] = useState('07:30')
  const [endTime, setEndTime] = useState('17:00')
  const [breaks, setBreaks] = useState<TbShiftBreak[]>([])
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const openCreate = () => {
    setEditingId(null)
    setErr(null)
    setName('')
    setStartTime('16:00')
    setEndTime('21:00')
    setBreaks([{ start: '17:30', end: '18:00' }])
    setFormOpen(true)
  }

  const openEdit = (sh: TbWorkshopShift) => {
    setEditingId(sh.id)
    setErr(null)
    setName(sh.name)
    setStartTime(sh.start_time.slice(0, 5))
    setEndTime(sh.end_time.slice(0, 5))
    setBreaks(shiftBreaksOf(sh))
    setFormOpen(true)
  }

  const addBreakRow = () => {
    setBreaks((prev) => [
      ...prev,
      prev.length === 0 ? { start: '12:00', end: '13:00' } : { start: '17:30', end: '18:00' },
    ])
  }

  const updateBreakRow = (index: number, patch: Partial<TbShiftBreak>) => {
    setBreaks((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)))
  }

  const removeBreakRow = (index: number) => {
    setBreaks((prev) => prev.filter((_, i) => i !== index))
  }

  const saveShift = async () => {
    setErr(null)
    const cleanName = name.trim()
    if (!cleanName) return setErr('Nhập tên ca làm việc (ví dụ: Ca sáng, Ca ngoài giờ)')
    if (!startTime || !endTime) return setErr('Nhập giờ vào ca và giờ tan ca')

    const sortedBreaks = [...breaks].sort((a, b) => a.start.localeCompare(b.start))
    for (let i = 0; i < sortedBreaks.length; i += 1) {
      const b = sortedBreaks[i]
      if (!b.start || !b.end || b.end <= b.start) {
        return setErr('Giờ kết thúc nghỉ phải sau giờ bắt đầu nghỉ')
      }
      if (i > 0 && b.start < sortedBreaks[i - 1].end) {
        return setErr('Các khung giờ nghỉ không được chồng lên nhau')
      }
    }

    const payload = {
      name: cleanName,
      start_time: startTime,
      end_time: endTime,
      breaks: sortedBreaks,
      break_start: sortedBreaks[0]?.start ?? null,
      break_end: sortedBreaks[0]?.end ?? null,
    }

    setSaving(true)
    const { error } = editingId
      ? await tbSupabase.from('workshop_shifts').update(payload).eq('id', editingId)
      : await tbSupabase.from('workshop_shifts').insert(payload)
    setSaving(false)

    if (error) {
      setErr(/duplicate|unique/i.test(error.message) ? `Ca "${cleanName}" đã tồn tại` : errorMessage(error))
      return
    }

    toast.success(editingId ? `Đã cập nhật ${cleanName}` : `Đã thêm ${cleanName}`)
    setFormOpen(false)
    setEditingId(null)
    onChanged()
    reloadConfig()
  }

  const setDefaultShift = async (sh: TbWorkshopShift) => {
    const { error } = await tbSupabase.rpc('workshop_set_default_shift', { p_shift_id: sh.id })
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`Đã đặt "${sh.name}" làm ca mặc định của xưởng`)
    onChanged()
    reloadConfig()
  }

  const removeShift = async (sh: TbWorkshopShift) => {
    if (sh.is_default) {
      toast.error('Hãy chọn ca khác làm mặc định trước khi xoá ca này')
      return
    }
    const ok = await confirm({
      title: 'Xoá ca làm việc',
      message: `Xoá ca "${sh.name}"? Nhân viên đang gắn ca này sẽ quay về ca mặc định của xưởng.`,
      confirmText: 'Xoá ca',
      cancelText: 'Đóng',
      danger: true,
    })
    if (!ok) return
    const { error } = await tbSupabase.from('workshop_shifts').delete().eq('id', sh.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`Đã xoá ${sh.name}`)
    onChanged()
    reloadConfig()
  }

  return (
    <div>
      <div className="tb-toolbar">
        <p className="tb-toolbar-note">Thêm ca sáng, ca tối hoặc ca riêng và gán cho nhân viên trong mục Nhân sự</p>
        <button type="button" className="primary" onClick={openCreate}>
          <span>Thêm ca mới</span>
        </button>
      </div>

      {formOpen && (
        <div className="card form" style={{ marginBottom: 16 }}>
          <div className="tb-toolbar" style={{ marginBottom: 0 }}>
            <h2>{editingId ? 'Chỉnh ca làm việc' : 'Thêm ca làm việc'}</h2>
            <button type="button" className="tb-ghost" onClick={() => setFormOpen(false)}>
              Đóng
            </button>
          </div>
          <div className="tb-grid-4">
            <label className="tb-span-2">
              <span className="tb-field-label">Tên ca</span>
              <input
                type="text"
                placeholder="Ca sáng / Ca tối / Ca tăng cường"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="tb-field">
              <span className="tb-field-label">Giờ vào ca</span>
              <TimeInput24h label="Giờ vào ca" value={startTime} onChange={setStartTime} />
            </div>
            <div className="tb-field">
              <span className="tb-field-label">Giờ tan ca</span>
              <TimeInput24h label="Giờ tan ca" value={endTime} onChange={setEndTime} />
            </div>
          </div>

          <div className="tb-field">
            <div className="tb-toolbar" style={{ marginBottom: 4 }}>
              <span className="tb-field-label">Giờ nghỉ trong ca (tự trừ khỏi giờ công)</span>
              <button type="button" className="tb-ghost" onClick={addBreakRow}>
                + Thêm giờ nghỉ
              </button>
            </div>
            {breaks.length === 0 ? (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Không trừ giờ nghỉ (bấm "+ Thêm giờ nghỉ" nếu ca có nghỉ trưa hoặc nghỉ tối)
              </p>
            ) : (
              <div className="tb-variants-box">
                {breaks.map((b, idx) => (
                  <div key={idx} className="tb-variant-row">
                    <span className="muted" style={{ fontSize: 13, minWidth: 64 }}>
                      Nghỉ {idx + 1}
                    </span>
                    <div className="tb-variant-sizes">
                      <TimeInput24h
                        label={`Nghỉ ${idx + 1} từ`}
                        value={b.start}
                        onChange={(v) => updateBreakRow(idx, { start: v })}
                      />
                      <span className="muted">đến</span>
                      <TimeInput24h
                        label={`Nghỉ ${idx + 1} đến`}
                        value={b.end}
                        onChange={(v) => updateBreakRow(idx, { end: v })}
                      />
                    </div>
                    <span className="tb-variant-total">{formatWorkedMinutes(breakMinutes(b))}</span>
                    <button type="button" className="link danger" onClick={() => removeBreakRow(idx)}>
                      Xoá
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {err && <p className="error">{err}</p>}
          <div className="tb-inline-actions">
            <button type="button" className="primary" disabled={saving} onClick={saveShift}>
              {saving ? 'Đang lưu…' : 'Lưu ca làm việc'}
            </button>
            <button type="button" onClick={() => setFormOpen(false)}>
              Huỷ
            </button>
          </div>
        </div>
      )}

      {shifts.length === 0 ? (
        <div className="tb-empty">Chưa có ca làm việc nào</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tên ca</th>
                <th>Giờ làm</th>
                <th>Giờ nghỉ</th>
                <th>Mặc định</th>
                <th aria-label="Thao tác" />
              </tr>
            </thead>
            <tbody>
              {shifts.map((sh) => {
                const shBreaks = shiftBreaksOf(sh)
                return (
                <tr key={sh.id}>
                  <td>
                    <strong>{sh.name}</strong>
                  </td>
                  <td>
                    {sh.start_time.slice(0, 5)} đến {sh.end_time.slice(0, 5)}
                  </td>
                  <td className="muted">
                    {shBreaks.length > 0
                      ? shBreaks.map((b) => `${b.start}–${b.end}`).join(' · ')
                      : 'Không trừ'}
                  </td>
                  <td>
                    {sh.is_default ? (
                      <span className="badge badge-ok">Mặc định</span>
                    ) : (
                      <button type="button" className="link" onClick={() => setDefaultShift(sh)}>
                        Đặt mặc định
                      </button>
                    )}
                  </td>
                  <td className="actions">
                    <button type="button" className="link" onClick={() => openEdit(sh)}>
                      Sửa
                    </button>
                    <button
                      type="button"
                      className="link danger"
                      disabled={sh.is_default}
                      title={sh.is_default ? 'Đặt ca khác làm mặc định trước khi xoá ca này' : undefined}
                      onClick={() => removeShift(sh)}
                    >
                      Xoá
                    </button>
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

export function AttendanceAdminPage() {
  const [staff, setStaff] = useState<TbStaffRow[]>([])
  const [shifts, setShifts] = useState<TbWorkshopShift[]>([])
  const [shiftVer, setShiftVer] = useState(0)

  useEffect(() => {
    let cancelled = false
    tbSupabase.rpc('workshop_list_staff').then(({ data }) => {
      if (!cancelled && data) setStaff(data)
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
      .then(({ data }) => {
        if (!cancelled && data) setShifts(data)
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
