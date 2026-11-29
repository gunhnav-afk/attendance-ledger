import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { addDays, monthStart, todayVN } from '../lib/format'
import { LANGUAGES, useI18n } from '../lib/i18n'
import { Icon } from './Icon'

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`)

function useDateFormat() {
  const { lang } = useI18n()
  const locale = LANGUAGES.find((l) => l.code === lang)?.locale ?? 'vi-VN'
  return (iso: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(asDate(iso))
}

// Bộ chọn ngày theo giao diện của app (thay lịch gốc của trình duyệt).
// Giá trị dạng 'YYYY-MM-DD'; tuần bắt đầu thứ Hai; tên tháng / thứ theo ngôn ngữ đang chọn.
export function DatePicker({
  value,
  onChange,
  max,
  min,
  label,
  invalid,
  align = 'auto',
  placeholder,
  clearable = false,
}: {
  value: string
  onChange: (value: string) => void
  max?: string
  min?: string
  label: string
  invalid?: boolean
  align?: 'left' | 'right' | 'auto'
  placeholder?: string
  clearable?: boolean
}) {
  const { t } = useI18n()
  const fmt = useDateFormat()
  const [open, setOpen] = useState(false)
  const [isAlignRight, setIsAlignRight] = useState(align === 'right')
  // Độ lệch (px) khi căn trái hay phải đều tràn: dịch popover vào trong màn hình
  const [shiftLeft, setShiftLeft] = useState<number | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  // align chỉ là ưu tiên: đo vị trí thật, phía nào tràn màn hình thì lật sang phía còn lại.
  useLayoutEffect(() => {
    if (!open) return
    const updateAlign = () => {
      if (!ref.current) return
      const rect = ref.current.getBoundingClientRect()
      const gutter = 12
      const popoverWidth = Math.min(300, window.innerWidth - 2 * gutter)
      const fitsLeft = rect.left + popoverWidth <= window.innerWidth - gutter
      const fitsRight = rect.right - popoverWidth >= gutter
      let right = align === 'right' || (align === 'auto' && rect.left > window.innerWidth / 2)
      if (right && !fitsRight && fitsLeft) right = false
      if (!right && !fitsLeft && fitsRight) right = true
      setIsAlignRight(right)
      setShiftLeft(fitsLeft || fitsRight ? null : window.innerWidth - gutter - popoverWidth - rect.left)
    }
    updateAlign()
    window.addEventListener('resize', updateAlign)
    return () => window.removeEventListener('resize', updateAlign)
  }, [open, align])

  // Bấm ra ngoài hoặc Esc thì đóng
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

  return (
    <div className="date-picker" ref={ref}>
      <button
        type="button"
        className={`date-field${invalid ? ' invalid' : ''}`}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="calendar" size={18} />
        <span className={value ? undefined : 'date-field-placeholder'}>
          {value
            ? fmt(value, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
            : (placeholder ?? t('Chọn ngày'))}
        </span>
      </button>
      {open && (
        <div
          className={`date-popover${isAlignRight && shiftLeft === null ? ' align-right' : ''}`}
          style={shiftLeft === null ? undefined : { left: shiftLeft, right: 'auto' }}
          role="dialog"
          aria-label={label}
        >
          <Calendar
            value={value}
            max={max}
            min={min}
            onChange={(iso) => {
              onChange(iso)
              setOpen(false)
            }}
            onClear={
              clearable && value
                ? () => {
                    onChange('')
                    setOpen(false)
                  }
                : undefined
            }
          />
        </div>
      )}
    </div>
  )
}

// Lịch tháng hiển thị tại chỗ (dùng trong popover của DatePicker hoặc trong hộp thoại).
// Mở ở tháng của ngày đang chọn (hoặc hôm nay); bấm ngày / "Hôm nay" thì gọi onChange.
export function Calendar({
  value,
  onChange,
  max,
  min,
  onClear,
}: {
  value: string
  onChange: (value: string) => void
  max?: string
  min?: string
  onClear?: () => void
}) {
  const { t } = useI18n()
  const fmt = useDateFormat()
  const today = todayVN()
  const [month, setMonth] = useState(() => monthStart(value || today))
  const ref = useRef<HTMLDivElement>(null)

  const disabled = (iso: string) => (!!max && iso > max) || (!!min && iso < min)

  // Bàn phím: mũi tên di chuyển giữa các ngày (sang tháng khác nếu cần), Enter để chọn
  const onGridKey = (e: ReactKeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
    const current = (document.activeElement as HTMLElement | null)?.dataset.date
    if (!step || !current) return
    e.preventDefault()
    const next = addDays(current, step)
    if (next.slice(0, 7) !== month.slice(0, 7)) setMonth(monthStart(next))
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-date="${next}"]`)?.focus())
  }
  const choose = (iso: string) => {
    if (!disabled(iso)) onChange(iso)
  }

  // Lưới 6 tuần, bắt đầu từ thứ Hai trước (hoặc bằng) ngày 1 của tháng
  const firstWeekday = (asDate(month).getUTCDay() + 6) % 7
  const gridStart = addDays(month, -firstWeekday)
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  const weekdays = cells.slice(0, 7).map((d) => fmt(d, { weekday: 'narrow' }))
  const monthIndex = month.slice(0, 7)

  return (
    <div className="date-calendar" ref={ref}>
      <div className="date-head">
        <button type="button" className="date-nav" aria-label={t('Tháng trước')} onClick={() => setMonth(monthStart(month, -1))}>
          ‹
        </button>
        <strong>{fmt(month, { month: 'long', year: 'numeric' })}</strong>
        <button
          type="button"
          className="date-nav"
          aria-label={t('Tháng sau')}
          disabled={!!max && monthStart(month, 1) > max}
          onClick={() => setMonth(monthStart(month, 1))}
        >
          ›
        </button>
      </div>
      <div className="date-grid" onKeyDown={onGridKey}>
        {weekdays.map((w, i) => (
          <span key={i} className="date-weekday">
            {w}
          </span>
        ))}
        {cells.map((iso) => {
          const classes = [
            'date-day',
            iso.slice(0, 7) !== monthIndex ? 'outside' : '',
            iso === today ? 'today' : '',
            iso === value ? 'selected' : '',
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <button
              key={iso}
              type="button"
              className={classes}
              disabled={disabled(iso)}
              aria-pressed={iso === value}
              data-date={iso}
              aria-label={fmt(iso, { dateStyle: 'full' })}
              onClick={() => choose(iso)}
            >
              {Number(iso.slice(8))}
            </button>
          )
        })}
      </div>
      <div className={`date-foot${onClear ? ' has-clear' : ''}`}>
        {onClear && (
          <button type="button" className="link" onClick={onClear}>
            Bỏ chọn ngày
          </button>
        )}
        <button type="button" className="link" disabled={disabled(today)} onClick={() => choose(today)}>
          {t('Hôm nay')}
        </button>
      </div>
    </div>
  )
}
