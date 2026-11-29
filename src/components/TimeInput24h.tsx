import { Icon } from './Icon'

const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'))

/** Bộ chọn giờ chuẩn 24h (00:00–23:59), tránh hiển thị AM/PM theo locale trình duyệt. */
export function TimeInput24h({
  value,
  onChange,
  allowEmpty = false,
  disabled = false,
  label,
}: {
  value: string
  onChange: (next: string) => void
  allowEmpty?: boolean
  disabled?: boolean
  label?: string
}) {
  const match = /^(\d{2}):(\d{2})/.exec(value)
  const hour = match ? match[1] : allowEmpty ? '' : '07'
  const minute = match ? match[2] : allowEmpty ? '' : '00'

  const updateHour = (nextHour: string) => {
    if (!nextHour) {
      onChange('')
      return
    }
    onChange(`${nextHour}:${minute || '00'}`)
  }

  const updateMinute = (nextMinute: string) => {
    if (!nextMinute) {
      onChange('')
      return
    }
    onChange(`${hour || '00'}:${nextMinute}`)
  }

  return (
    <div className={`tb-time24${disabled ? ' is-disabled' : ''}`} role="group" aria-label={label}>
      <select
        aria-label={label ? `${label} (giờ)` : 'Giờ'}
        value={hour}
        disabled={disabled}
        onChange={(e) => updateHour(e.target.value)}
      >
        {allowEmpty && <option value="">--</option>}
        {HOURS_24.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="tb-time24-sep" aria-hidden="true">
        :
      </span>
      <select
        aria-label={label ? `${label} (phút)` : 'Phút'}
        value={minute}
        disabled={disabled}
        onChange={(e) => updateMinute(e.target.value)}
      >
        {allowEmpty && <option value="">--</option>}
        {MINUTES_60.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <span className="tb-time24-icon" aria-hidden="true">
        <Icon name="clock" size={16} />
      </span>
    </div>
  )
}
