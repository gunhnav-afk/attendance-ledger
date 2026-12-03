import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useToast } from '../../lib/toast'
import { useConfirm } from '../../lib/confirm'
import { DatePicker } from '../../components/DatePicker'
import { Icon } from '../../components/Icon'
import { TimeInput24h } from '../../components/TimeInput24h'
import { addDays, buildVnIso, errorMessage, formatDate, formatTimeVN, todayVN } from '../../lib/format'
import { fetchAllRows } from '../../lib/fetchAllRows'
import { formatWorkedMinutes, totalAttendanceMinutes } from '../../lib/attendanceUtils'
import { formatShiftLabel } from '../../lib/shifts'
import { staffDisplayName } from '../../lib/staff'
import { tbSupabase } from '../../lib/supabase'
import { useWorkshop } from '../../lib/workshop'
import type { TbAttendanceGrant, TbAttendanceLog, TbStaffRow, TbWorkshopShift } from '../../lib/types'
import {
  DEFAULT_CHECK_IN,
  DEFAULT_CHECK_OUT,
  manualShiftTimes,
  MAX_OVERTIME_MINUTES,
  OVERTIME_PRESETS,
} from './manualAttendance'

export function DailyAttendanceTab({ staff, shifts }: { staff: TbStaffRow[]; shifts: TbWorkshopShift[] }) {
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
    checkIn: DEFAULT_CHECK_IN,
    checkOut: DEFAULT_CHECK_OUT,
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
      .then(({ data, error }) => {
        if (cancelled) return
        setGrants(data ?? [])
        if (error) toast.error(`Không tải được phân công: ${errorMessage(error)}`)
      })
    return () => {
      cancelled = true
    }
  }, [date, version, toast])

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
    const working = new Set(list.filter((r) => !r.check_out_at).map((r) => r.user_id)).size
    const done = list.filter((r) => Boolean(r.check_out_at)).length
    const totalMinutes = list.reduce((sum, r) => sum + totalAttendanceMinutes(r), 0)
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
      checkIn: formatTimeVN(r.check_in_at, '') || DEFAULT_CHECK_IN,
      checkOut: formatTimeVN(r.check_out_at, ''),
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

    const checkInIso = editingRow && form.checkIn === formatTimeVN(editingRow.check_in_at, '')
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
    if (otMin !== null && (!Number.isInteger(otMin) || otMin < 0 || otMin > MAX_OVERTIME_MINUTES)) {
      return setFormError(`Nhập số phút tăng ca từ 0 đến ${MAX_OVERTIME_MINUTES}`)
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
              if (value === date) return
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
                  return <option key={sh.id} value={sh.id}>{formatShiftLabel({ name: sh.name, start_time: checkIn, end_time: checkOut })}</option>
                })}
              </select>
            </label>
            <div className="tb-field">
              <span className="tb-field-label">Giờ vào ca</span>
              <TimeInput24h
                label="Giờ vào ca"
                value={form.checkIn}
                onChange={(checkIn) => setForm((prev) => ({ ...prev, checkIn }))}
              />
            </div>
            <div className="tb-field">
              <span className="tb-field-label">Giờ tan ca</span>
              <TimeInput24h
                label="Giờ tan ca"
                allowEmpty
                placeholder="Chưa tan ca"
                value={form.checkOut}
                onChange={(checkOut) => setForm((prev) => ({ ...prev, checkOut }))}
              />
              <label className="tb-check-inline">
                <input
                  type="checkbox"
                  checked={form.checkOutNextDay}
                  onChange={(e) => setForm((prev) => ({ ...prev, checkOutNextDay: e.target.checked }))}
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
                  max={MAX_OVERTIME_MINUTES}
                  step={1}
                  placeholder="Tự tính"
                  style={{ width: 100 }}
                  value={form.overtimeMinutes}
                  onChange={(e) => setForm((prev) => ({ ...prev, overtimeMinutes: e.target.value }))}
                />
                {OVERTIME_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    className={form.overtimeMinutes === String(p.value) ? 'primary' : undefined}
                    onClick={() => setForm((prev) => ({ ...prev, overtimeMinutes: String(p.value) }))}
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
                onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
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
                    {formatShiftLabel(sh)}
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
                      {staffDisplayName(person, g.user_id)}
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
                const totalMin = totalAttendanceMinutes(r)
                return (
                  <tr key={r.id}>
                    <td>
                      <strong>{staffDisplayName(info, r.user_id)}</strong>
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
                    <td>{formatTimeVN(r.check_in_at, '')}</td>
                    <td>
                      {r.check_out_at ? (
                        <>
                          {formatTimeVN(r.check_out_at, '')}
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
