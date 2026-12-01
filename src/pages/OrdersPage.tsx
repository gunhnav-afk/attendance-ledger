import { useEffect, useMemo, useState } from 'react'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { DatePicker } from '../components/DatePicker'
import { errorMessage, formatAmount, formatDate, todayVN } from '../lib/format'
import { currentIsoTimestamp } from '../lib/attendanceUtils'
import {
  calcOrderLoss,
  DEFAULT_ORDER_SIZES,
  formatVariantLine,
  normalizeOrderVariants,
  sumOrderVariants,
} from '../lib/orderVariants'
import { tbSupabase } from '../lib/supabase'
import { useWorkshop } from '../lib/workshop'
import { fetchAllRows } from '../lib/fetchAllRows'
import type { TbOrderStatus, TbOrderVariant, TbProductionOrder } from '../lib/types'

const STATUS_META: Record<TbOrderStatus, { label: string; badge: string }> = {
  pending: { label: 'Chờ vải', badge: 'badge-low' },
  cutting: { label: 'Đang cắt', badge: 'badge-low' },
  sewing: { label: 'Đang may', badge: 'badge-ok' },
  finishing: { label: 'Ủi & Đóng gói', badge: 'badge-ok' },
  completed: { label: 'Hoàn thành', badge: 'badge-ok' },
  cancelled: { label: 'Đã huỷ', badge: 'badge-out' },
}

const STATUS_KEYS: TbOrderStatus[] = ['pending', 'cutting', 'sewing', 'finishing', 'completed', 'cancelled']

type OrderDraft = {
  orderCode: string
  styleName: string
  customerName: string
  plannedQty: string
  completedQty: string
  variants: TbOrderVariant[]
  status: TbOrderStatus
  receivedDate: string
  dueDate: string
  note: string
}

const emptyVariant = (): TbOrderVariant => ({ color: '', sizes: {} })

const emptyDraft = (): OrderDraft => ({
  orderCode: '',
  styleName: '',
  customerName: '',
  plannedQty: '',
  completedQty: '0',
  variants: [emptyVariant()],
  status: 'cutting',
  receivedDate: todayVN(),
  dueDate: '',
  note: '',
})

export function OrdersPage() {
  const { isManager } = useWorkshop()
  const toast = useToast()
  const confirm = useConfirm()

  const [orders, setOrders] = useState<{ rows: TbProductionOrder[]; error: string | null } | null>(null)
  const [version, setVersion] = useState(0)
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | TbOrderStatus>('active')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<TbProductionOrder | null>(null)
  const [draft, setDraft] = useState<OrderDraft>(emptyDraft)
  const [customSizes, setCustomSizes] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchAllRows((from, to) => tbSupabase
      .from('production_orders')
      .select('*')
      .order('received_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to))
      .then(({ data, error }) => {
        if (!cancelled) setOrders({ rows: data ?? [], error: error ? errorMessage(error) : null })
      })
    return () => {
      cancelled = true
    }
  }, [version])

  const filtered = useMemo(() => {
    const all = orders?.rows ?? []
    if (statusFilter === 'all') return all
    if (statusFilter === 'active') return all.filter((o) => o.status !== 'completed' && o.status !== 'cancelled')
    return all.filter((o) => o.status === statusFilter)
  }, [orders, statusFilter])

  const stats = useMemo(() => {
    const all = orders?.rows ?? []
    const active = all.filter((o) => o.status !== 'completed' && o.status !== 'cancelled')
    const completed = all.filter((o) => o.status === 'completed').length
    const totalCut = active.reduce((s, o) => s + o.planned_qty, 0)
    const totalDelivered = active.reduce((s, o) => s + o.completed_qty, 0)
    return { activeCount: active.length, completed, totalCut, totalDelivered }
  }, [orders])

  const sizeColumns = useMemo(() => {
    const set = new Set<string>([...DEFAULT_ORDER_SIZES, ...customSizes])
    for (const v of draft.variants) {
      for (const s of Object.keys(v.sizes ?? {})) set.add(s)
    }
    return Array.from(set)
  }, [customSizes, draft.variants])

  const variantTotal = useMemo(() => sumOrderVariants(draft.variants), [draft.variants])

  const draftLoss = useMemo(() => {
    const cut = variantTotal > 0 ? variantTotal : Number(draft.plannedQty || '0')
    const delivered = Number(draft.completedQty || '0')
    return calcOrderLoss(Number.isFinite(cut) ? cut : 0, Number.isFinite(delivered) ? delivered : 0)
  }, [variantTotal, draft.plannedQty, draft.completedQty])

  const openCreate = () => {
    setEditing(null)
    setFormError(null)
    setCustomSizes([])
    setDraft(emptyDraft())
    setFormOpen(true)
  }

  const openEdit = (row: TbProductionOrder) => {
    setEditing(row)
    setFormError(null)
    const rowVariants = Array.isArray(row.variants) && row.variants.length > 0 ? row.variants : [emptyVariant()]
    setCustomSizes([])
    setDraft({
      orderCode: row.order_code,
      styleName: row.style_name,
      customerName: row.customer_name ?? '',
      plannedQty: String(row.planned_qty),
      completedQty: String(row.completed_qty),
      variants: rowVariants,
      status: row.status,
      receivedDate: row.received_date,
      dueDate: row.due_date ?? '',
      note: row.note ?? '',
    })
    setFormOpen(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const updateVariantColor = (index: number, color: string) => {
    setDraft((prev) => ({
      ...prev,
      variants: prev.variants.map((v, i) => (i === index ? { ...v, color } : v)),
    }))
  }

  const updateVariantSize = (index: number, size: string, rawVal: string) => {
    const qty = Math.max(0, Math.trunc(Number(rawVal || '0')))
    setDraft((prev) => {
      const nextVariants = prev.variants.map((v, i) => {
        if (i !== index) return v
        const nextSizes = { ...v.sizes }
        if (qty > 0) nextSizes[size] = qty
        else delete nextSizes[size]
        return { ...v, sizes: nextSizes }
      })
      const sum = sumOrderVariants(nextVariants)
      return {
        ...prev,
        variants: nextVariants,
        plannedQty: sum > 0 ? String(sum) : prev.plannedQty,
      }
    })
  }

  const removeVariantRow = (index: number) => {
    setDraft((prev) => {
      const remaining = prev.variants.filter((_, i) => i !== index)
      const nextVariants = remaining.length > 0 ? remaining : [emptyVariant()]
      const sum = sumOrderVariants(nextVariants)
      return {
        ...prev,
        variants: nextVariants,
        plannedQty: sum > 0 ? String(sum) : prev.plannedQty,
      }
    })
  }

  const addCustomSize = () => {
    const raw = window.prompt('Nhập tên size mới (ví dụ: 2XL, Freesize):')
    const name = raw?.trim().toUpperCase()
    if (!name) return
    setCustomSizes((prev) => (prev.includes(name) ? prev : [...prev, name]))
  }

  const saveOrder = async () => {
    setFormError(null)
    const code = draft.orderCode.trim().toUpperCase()
    const style = draft.styleName.trim()
    const cleanedVariants = normalizeOrderVariants(draft.variants)
    const variantSum = sumOrderVariants(cleanedVariants)
    const cutQty = variantSum > 0 ? variantSum : Number(draft.plannedQty)
    const deliveredQty = Number(draft.completedQty || '0')

    if (!code) return setFormError('Nhập mã hàng (ví dụ: LR-0112)')
    if (!style) return setFormError('Nhập tên mẫu quần áo (ví dụ: Lá rừng)')
    if (!Number.isInteger(cutQty) || cutQty <= 0 || cutQty > 1_000_000) {
      return setFormError('Số lượng cắt phải là số nguyên lớn hơn 0')
    }
    if (!Number.isInteger(deliveredQty) || deliveredQty < 0 || deliveredQty > 1_000_000) {
      return setFormError('Số lượng thực tế giao không hợp lệ')
    }

    setSaving(true)
    const payload = {
      order_code: code,
      style_name: style,
      customer_name: draft.customerName.trim() || null,
      planned_qty: cutQty,
      completed_qty: deliveredQty,
      variants: cleanedVariants,
      status: draft.status,
      received_date: draft.receivedDate,
      due_date: draft.dueDate || null,
      note: draft.note.trim() || null,
    }

    const { error } = editing
      ? await tbSupabase
          .from('production_orders')
          .update({ ...payload, updated_at: currentIsoTimestamp() })
          .eq('id', editing.id)
      : await tbSupabase.from('production_orders').insert(payload)

    setSaving(false)
    if (error) {
      setFormError(/duplicate|unique/i.test(error.message) ? `Mã hàng "${code}" đã tồn tại` : errorMessage(error))
      return
    }

    toast.success(editing ? `Đã cập nhật mã hàng ${code}` : `Đã thêm mã hàng ${code}`)
    setFormOpen(false)
    setEditing(null)
    setVersion((v) => v + 1)
  }

  const quickStatusChange = async (row: TbProductionOrder, nextStatus: TbOrderStatus) => {
    const patch: { status: TbOrderStatus; completed_qty?: number; updated_at: string } = {
      status: nextStatus,
      updated_at: currentIsoTimestamp(),
    }
    if (nextStatus === 'completed' && row.completed_qty === 0) {
      patch.completed_qty = row.planned_qty
    }
    const { error } = await tbSupabase.from('production_orders').update(patch).eq('id', row.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`Đã chuyển ${row.order_code} sang "${STATUS_META[nextStatus].label}"`)
    setVersion((v) => v + 1)
  }

  const removeOrder = async (row: TbProductionOrder) => {
    const ok = await confirm({
      title: 'Xoá mã hàng',
      message: `Xoá mã hàng ${row.order_code} (${row.style_name})?`,
      confirmText: 'Xoá',
      cancelText: 'Đóng',
      danger: true,
    })
    if (!ok) return
    const { error } = await tbSupabase.from('production_orders').delete().eq('id', row.id)
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    toast.success(`Đã xoá mã hàng ${row.order_code}`)
    setVersion((v) => v + 1)
  }

  return (
    <section>
      <div className="tb-page-head">
        <div className="tb-page-title-group">
          <h1>Mã hàng xưởng may</h1>
          <p className="tb-page-sub">Số lượng cắt theo màu/size, thực tế giao và số rớt</p>
        </div>
        {isManager && (
          <button type="button" className="primary" onClick={openCreate}>
            <span>Thêm mã hàng</span>
          </button>
        )}
      </div>

      <div className="tb-stats">
        <div className="tb-stat">
          <span className="tb-stat-label">Mã hàng đang chạy</span>
          <span className="tb-stat-value">{stats.activeCount} mã</span>
        </div>
        <div className="tb-stat">
          <span className="tb-stat-label">Thực giao / Tổng cắt</span>
          <span className="tb-stat-value">
            {formatAmount(stats.totalDelivered)} / {formatAmount(stats.totalCut)}
          </span>
        </div>
        <div className="tb-stat">
          <span className="tb-stat-label">Mã hàng đã hoàn thành</span>
          <span className="tb-stat-value">{stats.completed} mã</span>
        </div>
      </div>

      {isManager && formOpen && (
        <div className="card form" style={{ marginBottom: 20 }}>
          <div className="tb-toolbar" style={{ marginBottom: 0 }}>
            <h2>{editing ? `Sửa mã hàng ${editing.order_code}` : 'Tạo mã hàng mới'}</h2>
            <button type="button" className="tb-ghost" onClick={() => setFormOpen(false)}>
              Đóng
            </button>
          </div>

          <div className="tb-grid-3">
            <label>
              <span className="tb-field-label">Mã hàng</span>
              <input
                type="text"
                placeholder="LR-0112"
                value={draft.orderCode}
                onChange={(e) => setDraft({ ...draft, orderCode: e.target.value })}
              />
            </label>
            <label>
              <span className="tb-field-label">Tên mẫu / Lô hàng</span>
              <input
                type="text"
                placeholder="Lá rừng"
                value={draft.styleName}
                onChange={(e) => setDraft({ ...draft, styleName: e.target.value })}
              />
            </label>
            <label>
              <span className="tb-field-label">Khách đặt / Nhãn hàng</span>
              <input
                type="text"
                placeholder="Hàng nội bộ / Khách sỉ"
                value={draft.customerName}
                onChange={(e) => setDraft({ ...draft, customerName: e.target.value })}
              />
            </label>
          </div>

          <div className="tb-field">
            <div className="tb-toolbar" style={{ marginBottom: 4 }}>
              <span className="tb-field-label">Chi tiết cắt theo màu & size (tự cộng tổng cắt)</span>
              <div className="tb-inline-actions">
                <button type="button" className="tb-ghost" onClick={addCustomSize}>
                  + Size
                </button>
                <button
                  type="button"
                  className="tb-ghost"
                  onClick={() => setDraft((prev) => ({ ...prev, variants: [...prev.variants, emptyVariant()] }))}
                >
                  + Thêm màu
                </button>
              </div>
            </div>
            <div className="tb-variants-box">
              {draft.variants.map((variant, idx) => {
                const subtotal = Object.values(variant.sizes ?? {}).reduce((s, n) => s + (Number(n) || 0), 0)
                return (
                  <div key={idx} className="tb-variant-row">
                    <input
                      type="text"
                      className="tb-variant-color"
                      placeholder={idx === 0 ? 'Lá rừng nhạt' : 'Lá rừng xám'}
                      value={variant.color}
                      onChange={(e) => updateVariantColor(idx, e.target.value)}
                    />
                    <div className="tb-variant-sizes">
                      {sizeColumns.map((size) => (
                        <label key={size} className="tb-size-chip">
                          <span>{size}</span>
                          <input
                            type="number"
                            min={0}
                            placeholder="0"
                            value={variant.sizes[size] ? String(variant.sizes[size]) : ''}
                            onChange={(e) => updateVariantSize(idx, size, e.target.value)}
                          />
                        </label>
                      ))}
                    </div>
                    <span className="tb-variant-total">{formatAmount(subtotal)}</span>
                    <button
                      type="button"
                      className="link danger"
                      onClick={() => removeVariantRow(idx)}
                      aria-label="Xoá dòng màu"
                    >
                      Xoá
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="tb-grid-3">
            <label>
              <span className="tb-field-label">Số lượng cắt</span>
              <input
                type="number"
                min={1}
                readOnly={variantTotal > 0}
                value={variantTotal > 0 ? String(variantTotal) : draft.plannedQty}
                onChange={(e) => setDraft({ ...draft, plannedQty: e.target.value })}
              />
            </label>
            <label>
              <span className="tb-field-label">Thực tế giao</span>
              <input
                type="number"
                min={0}
                value={draft.completedQty}
                onChange={(e) => setDraft({ ...draft, completedQty: e.target.value })}
              />
              {draftLoss.cut > 0 && Number(draft.completedQty || '0') > 0 && (
                <small className="muted">
                  {draftLoss.dropped > 0
                    ? `Rớt: ${formatAmount(draftLoss.dropped)}`
                    : draftLoss.extra > 0
                      ? `Dư: ${formatAmount(draftLoss.extra)}`
                      : 'Đủ hàng (rớt 0)'}
                </small>
              )}
            </label>
            <label>
              <span className="tb-field-label">Khâu hiện tại</span>
              <select
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as TbOrderStatus })}
              >
                {STATUS_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {STATUS_META[k].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="tb-grid-2">
            <div className="tb-field">
              <span className="tb-field-label">Ngày nhận lệnh</span>
              <DatePicker
                label="Ngày nhận lệnh"
                value={draft.receivedDate}
                onChange={(v) => setDraft({ ...draft, receivedDate: v })}
              />
            </div>
            <div className="tb-field">
              <span className="tb-field-label">Hạn giao hàng</span>
              <DatePicker
                label="Hạn giao hàng"
                placeholder="Chưa đặt hạn giao"
                clearable
                min={draft.receivedDate || undefined}
                value={draft.dueDate}
                onChange={(v) => setDraft({ ...draft, dueDate: v })}
              />
            </div>
          </div>

          <label>
            <span className="tb-field-label">Ghi chú may / chất liệu</span>
            <input
              type="text"
              placeholder="Vải nỉ lá rừng · Bo tay đen"
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </label>

          {formError && <p className="error">{formError}</p>}
          <div className="tb-inline-actions">
            <button type="button" className="primary" disabled={saving} onClick={saveOrder}>
              {saving ? 'Đang lưu…' : editing ? 'Lưu thay đổi' : 'Tạo mã hàng'}
            </button>
            <button type="button" onClick={() => setFormOpen(false)}>
              Huỷ
            </button>
          </div>
        </div>
      )}

      <div className="tb-toolbar">
        <label className="tb-inline-field">
          <span>Trạng thái</span>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
            <option value="active">Đang sản xuất</option>
            <option value="all">Tất cả mã hàng</option>
            {STATUS_KEYS.map((k) => (
              <option key={k} value={k}>
                {STATUS_META[k].label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!orders ? (
        <div className="tb-empty">Đang tải danh sách mã hàng…</div>
      ) : orders.error ? (
        <p className="error">{orders.error}</p>
      ) : filtered.length === 0 ? (
        <div className="tb-empty">Chưa có mã hàng nào trong bộ lọc này</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Mã & Mẫu hàng</th>
                <th>Khách / Lô</th>
                <th>Cắt / Thực giao / Rớt</th>
                <th>Khâu hiện tại</th>
                <th>Hạn giao</th>
                {isManager && <th aria-label="Thao tác" />}
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const ratio = Math.min(1, row.planned_qty > 0 ? row.completed_qty / row.planned_qty : 0)
                const loss = calcOrderLoss(row.planned_qty, row.completed_qty)
                const showLoss = row.completed_qty > 0 || row.status === 'completed'
                const rowVariants = Array.isArray(row.variants) ? row.variants : []
                return (
                  <tr key={row.id}>
                    <td className="tb-cell-wrap">
                      <strong>{row.order_code}</strong> {row.style_name}
                      {rowVariants.map((v, i) => (
                        <div key={i}>
                          <small className="muted">{formatVariantLine(v)}</small>
                        </div>
                      ))}
                      {row.note && (
                        <div>
                          <small className="muted">{row.note}</small>
                        </div>
                      )}
                    </td>
                    <td>{row.customer_name || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span>
                          <strong>{formatAmount(row.completed_qty)}</strong> / {formatAmount(row.planned_qty)}
                        </span>
                        {showLoss && loss.dropped > 0 && (
                          <span className="badge badge-out">Rớt {formatAmount(loss.dropped)}</span>
                        )}
                        {showLoss && loss.dropped === 0 && (
                          <span className="badge badge-ok">
                            {loss.extra > 0 ? `Dư ${formatAmount(loss.extra)}` : 'Đủ hàng'}
                          </span>
                        )}
                      </div>
                      <div className="tb-progress" style={{ marginTop: 6 }}>
                        <div className="tb-progress-fill" style={{ transform: `scaleX(${ratio})` }} />
                      </div>
                    </td>
                    <td>
                      {isManager ? (
                        <select
                          aria-label={`Khâu của ${row.order_code}`}
                          value={row.status}
                          onChange={(e) => quickStatusChange(row, e.target.value as TbOrderStatus)}
                        >
                          {STATUS_KEYS.map((k) => (
                            <option key={k} value={k}>
                              {STATUS_META[k].label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={`badge ${STATUS_META[row.status].badge}`}>{STATUS_META[row.status].label}</span>
                      )}
                    </td>
                    <td>{row.due_date ? formatDate(row.due_date) : '—'}</td>
                    {isManager && (
                      <td className="actions">
                        <button type="button" className="link" onClick={() => openEdit(row)}>
                          Sửa
                        </button>
                        <button type="button" className="link danger" onClick={() => removeOrder(row)}>
                          Xoá
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
