import { useState } from 'react'
import { useToast } from '../../lib/toast'
import { useConfirm } from '../../lib/confirm'
import { TimeInput24h } from '../../components/TimeInput24h'
import { errorMessage } from '../../lib/format'
import { formatWorkedMinutes } from '../../lib/attendanceUtils'
import { breakMinutes, normalizeShiftBreaks, shiftBreaksOf } from '../../lib/shifts'
import { tbSupabase } from '../../lib/supabase'
import { useWorkshop } from '../../lib/workshop'
import type { TbShiftBreak, TbWorkshopShift } from '../../lib/types'
import { DEFAULT_CHECK_IN, DEFAULT_CHECK_OUT } from './manualAttendance'

export function ShiftsManagerTab({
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
  const [startTime, setStartTime] = useState(DEFAULT_CHECK_IN)
  const [endTime, setEndTime] = useState(DEFAULT_CHECK_OUT)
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
    if (startTime === endTime) return setErr('Giờ tan ca phải khác giờ vào ca')

    const checked = normalizeShiftBreaks(startTime, endTime, breaks)
    if (!checked.ok) return setErr(checked.error)
    const sortedBreaks = checked.breaks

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
