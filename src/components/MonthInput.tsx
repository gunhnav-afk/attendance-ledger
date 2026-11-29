import { Icon } from './Icon'

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Chọn tháng dạng 'YYYY-MM' bằng nút lùi/tiến, hiển thị "Tháng 11/2026" thay cho input month của trình duyệt. */
export function MonthInput({
  value,
  onChange,
  max,
  label = 'Tháng',
}: {
  value: string
  onChange: (next: string) => void
  max?: string
  label?: string
}) {
  const [y, m] = value.split('-')
  const next = shiftMonth(value, 1)
  return (
    <div className="tb-month" role="group" aria-label={label}>
      <button type="button" aria-label="Tháng trước" onClick={() => onChange(shiftMonth(value, -1))}>
        <Icon name="chevronLeft" size={16} />
      </button>
      <span className="tb-month-label" aria-live="polite">
        Tháng {Number(m)}/{y}
      </span>
      <button
        type="button"
        aria-label="Tháng sau"
        disabled={Boolean(max) && next > (max as string)}
        onClick={() => onChange(next)}
      >
        <Icon name="chevronRight" size={16} />
      </button>
    </div>
  )
}
