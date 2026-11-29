import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Icon'

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))
const POPOVER_WIDTH = 296

function addMinutes(hh: string, mm: string, delta: number): string {
  const total = (((Number(hh) * 60 + Number(mm) + delta) % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Bộ chọn giờ 24h dạng bảng (giờ + phút), cùng phong cách với DatePicker; giá trị 'HH:MM' hoặc '' khi allowEmpty. */
export function TimeInput24h({
  value,
  onChange,
  allowEmpty = false,
  disabled = false,
  label,
  placeholder = '--:--',
}: {
  value: string
  onChange: (next: string) => void
  allowEmpty?: boolean
  disabled?: boolean
  label?: string
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [alignRight, setAlignRight] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const match = /^(\d{2}):(\d{2})/.exec(value)
  const hour = match?.[1] ?? ''
  const minute = match?.[2] ?? ''

  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      if (!ref.current) return
      const rect = ref.current.getBoundingClientRect()
      setAlignRight(rect.left + Math.min(POPOVER_WIDTH, window.innerWidth - 24) > window.innerWidth - 12)
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pickHour = (h: string) => onChange(`${h}:${minute || '00'}`)
  const pickMinute = (m: string) => {
    onChange(`${hour || '00'}:${m}`)
    setOpen(false)
  }
  const nudge = (delta: number) => onChange(addMinutes(hour || '00', minute || '00', delta))

  return (
    <div className="time-picker" ref={ref}>
      <button
        type="button"
        className="time-field"
        aria-label={label ? `${label}: ${value || 'chưa chọn'}` : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="clock" size={16} />
        <span className={match ? 'time-field-value' : 'time-field-value is-empty'}>
          {match ? `${hour}:${minute}` : placeholder}
        </span>
      </button>
      {open && (
        <div className={`date-popover time-popover${alignRight ? ' align-right' : ''}`} role="dialog" aria-label={label}>
          <div className="time-section">
            <span className="time-section-label">Giờ</span>
            <div className="time-grid">
              {HOURS.map((h) => (
                <button
                  key={h}
                  type="button"
                  className={`time-cell${h === hour ? ' selected' : ''}`}
                  aria-pressed={h === hour}
                  onClick={() => pickHour(h)}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
          <div className="time-section">
            <span className="time-section-label">Phút</span>
            <div className="time-grid">
              {MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`time-cell${m === minute ? ' selected' : ''}`}
                  aria-pressed={m === minute}
                  onClick={() => pickMinute(m)}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div className="date-foot time-foot">
            <div className="time-nudge">
              <button type="button" className="link" onClick={() => nudge(-1)} aria-label="Bớt 1 phút">
                −1 phút
              </button>
              <button type="button" className="link" onClick={() => nudge(1)} aria-label="Thêm 1 phút">
                +1 phút
              </button>
            </div>
            {allowEmpty && value ? (
              <button
                type="button"
                className="link"
                onClick={() => {
                  onChange('')
                  setOpen(false)
                }}
              >
                Bỏ trống
              </button>
            ) : (
              <button type="button" className="link" onClick={() => setOpen(false)}>
                Xong
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
