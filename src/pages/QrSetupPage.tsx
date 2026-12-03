import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { Icon } from '../components/Icon'
import { APP_BRAND, getAppOrigin } from '../lib/brand'
import { errorMessage } from '../lib/format'
import {
  buildAddressFallbackQueries,
  isValidLatLng,
  parseGoogleMapInput,
  roundGeoPoint,
  type GeoPoint,
} from '../lib/attendanceUtils'
import { formatShiftLabel, shiftBreaksOf } from '../lib/shifts'
import { tbSupabase } from '../lib/supabase'
import { useWorkshop } from '../lib/workshop'
import { printQrPoster, renderQrPosterPng } from '../lib/qrPoster'
import { InteractiveMapPicker } from '../components/InteractiveMapPicker'
import { TimeInput24h } from '../components/TimeInput24h'
import type { TbWorkshopSettings, TbWorkshopShift } from '../lib/types'

type SearchPlace = { display_name: string; lat: string; lon: string }
type ShiftTimes = Pick<TbWorkshopShift, 'start_time' | 'end_time' | 'break_start' | 'break_end'>
type ShiftOption = Pick<
  TbWorkshopShift,
  'id' | 'name' | 'start_time' | 'end_time' | 'break_start' | 'break_end' | 'breaks' | 'is_default'
>

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search?format=json&countrycodes=vn&limit=5&accept-language=vi&q='

const MIN_RADIUS_METERS = 10
const MAX_RADIUS_METERS = 2000
const RADIUS_PRESETS = [String(MIN_RADIUS_METERS), '20', '50', '100', '150', '200', '300', '500']

export function QrSetupPage() {
  const { config, reload } = useWorkshop()
  const toast = useToast()
  const confirm = useConfirm()

  const [settings, setSettings] = useState<TbWorkshopSettings | null>(null)
  const [shifts, setShifts] = useState<ShiftOption[]>([])
  const [selectedShiftId, setSelectedShiftId] = useState('')
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [address, setAddress] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState<SearchPlace[]>([])
  const [point, setPointState] = useState<GeoPoint | null>(null)
  const [radius, setRadius] = useState(String(MIN_RADIUS_METERS))
  const [shiftStart, setShiftStart] = useState('07:30')
  const [shiftEnd, setShiftEnd] = useState('17:00')
  const [breakStart, setBreakStart] = useState('11:30')
  const [breakEnd, setBreakEnd] = useState('12:30')

  const [qrImgUrl, setQrImgUrl] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [locating, setLocating] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const applyRow = useCallback((row: TbWorkshopSettings, shift?: ShiftTimes | null) => {
    setSettings(row)
    setAddress(row.workshop_address ?? '')
    if (row.latitude != null && row.longitude != null && isValidLatLng(row.latitude, row.longitude)) {
      setPointState({ lat: row.latitude, lng: row.longitude })
    } else {
      setPointState(null)
    }
    setRadius(String(row.allowed_radius_m))
    setShiftStart((shift?.start_time ?? row.shift_start).slice(0, 5))
    setShiftEnd((shift?.end_time ?? row.shift_end).slice(0, 5))
    setBreakStart((shift ? shift.break_start : row.break_start)?.slice(0, 5) ?? '')
    setBreakEnd((shift ? shift.break_end : row.break_end)?.slice(0, 5) ?? '')
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      tbSupabase.from('workshop_settings').select('*').eq('id', 1).maybeSingle(),
      tbSupabase
        .from('workshop_shifts')
        .select('id,name,start_time,end_time,break_start,break_end,breaks,is_default')
        .order('is_default', { ascending: false })
        .order('created_at')
        .order('id'),
    ]).then(([{ data, error }, { data: shiftRows, error: shiftError }]) => {
      if (cancelled) return
      if (error || shiftError) setLoadError(errorMessage(error || shiftError))
      else {
        const list = (shiftRows ?? []) as ShiftOption[]
        setShifts(list)
        const def = list.find((s) => s.is_default) ?? list[0] ?? null
        if (data) applyRow(data, def)
      }
      setLoadedOnce(true)
    })
    return () => {
      cancelled = true
    }
  }, [applyRow])

  const selectedShift = useMemo(
    () => shifts.find((s) => s.id === selectedShiftId) ?? null,
    [shifts, selectedShiftId],
  )

  const selectedShiftLabel = selectedShift ? formatShiftLabel(selectedShift) : null
  const defaultShiftBreakCount = useMemo(() => {
    const def = shifts.find((s) => s.is_default)
    return def ? shiftBreaksOf(def).length : 0
  }, [shifts])


  const checkinUrl = useMemo(
    () =>
      settings
        ? `${getAppOrigin()}/checkin?k=${settings.qr_token}${selectedShiftId ? `&s=${selectedShiftId}` : ''}`
        : '',
    [settings, selectedShiftId],
  )

  // Bảng in dùng cấu hình đã lưu, không lấy giá trị đang sửa dở trên form
  const posterOptions = useMemo(
    () =>
      checkinUrl && settings
        ? {
            checkinUrl,
            address: settings.workshop_address || APP_BRAND,
            radiusMeters: settings.allowed_radius_m,
            title: settings.workshop_address || APP_BRAND,
            shiftLabel: selectedShiftLabel,
          }
        : null,
    [checkinUrl, settings, selectedShiftLabel],
  )

  useEffect(() => {
    if (!checkinUrl) return
    let cancelled = false
    QRCode.toDataURL(checkinUrl, {
      width: 340,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#141518', light: '#ffffff' },
    }).then((url) => {
      if (!cancelled) setQrImgUrl(url)
    })
    return () => {
      cancelled = true
    }
  }, [checkinUrl])

  const setPoint = useCallback((pt: GeoPoint) => {
    setPointState(pt)
    setMsg(null)
  }, [])

  const radiusOptions = useMemo(
    () => (RADIUS_PRESETS.includes(radius) ? RADIUS_PRESETS : [...RADIUS_PRESETS, radius].sort((a, b) => Number(a) - Number(b))),
    [radius],
  )

  const pickPlace = (place: SearchPlace) => {
    setPoint(roundGeoPoint(Number(place.lat), Number(place.lon)))
    if (!address.trim()) setAddress(place.display_name.split(',').slice(0, 3).join(',').trim())
  }

  const handleSearchOrPaste = async () => {
    const q = searchQuery.trim()
    if (!q || searching) return
    setMsg(null)
    setSearchResults([])

    const parsed = parseGoogleMapInput(q)
    if (parsed.ok) {
      setPoint(parsed.point)
      setSearchQuery('')
      toast.success('Đã ghim vị trí trên bản đồ')
      return
    }
    if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(q)) {
      setMsg({ ok: false, text: parsed.error })
      return
    }

    setSearching(true)
    try {
      const queries = buildAddressFallbackQueries(q)
      let items: SearchPlace[] = []
      let matchedFallback = false

      for (let i = 0; i < queries.length; i += 1) {
        const resp = await fetch(`${NOMINATIM_SEARCH_URL}${encodeURIComponent(queries[i])}`)
        if (!resp.ok) throw new Error(`Nominatim ${resp.status}`)
        const data = (await resp.json()) as SearchPlace[]
        if (Array.isArray(data) && data.length > 0) {
          items = data
          matchedFallback = i > 0
          break
        }
      }

      if (items.length === 0) {
        setMsg({
          ok: false,
          text: 'Không tìm thấy địa chỉ này. Hãy thử gõ tên đường kèm quận/huyện, dán link Google Maps hoặc bấm trực tiếp lên bản đồ.',
        })
      } else if (items.length === 1) {
        pickPlace(items[0])
        if (matchedFallback) {
          setMsg({
            ok: true,
            text: 'Không thấy số nhà chính xác; đã đưa bản đồ về khu vực gần nhất. Hãy kéo ghim hoặc dán link Google Maps để chính xác hơn.',
          })
        }
      } else {
        setSearchResults(items)
        if (matchedFallback) {
          setMsg({
            ok: true,
            text: 'Không thấy số nhà chính xác; hãy chọn khu vực gần nhất bên dưới rồi kéo ghim hoặc dán link Google Maps.',
          })
        }
      }
    } catch {
      setMsg({ ok: false, text: 'Không tra cứu được tự động. Bạn hãy kéo và bấm trực tiếp lên bản đồ bên dưới.' })
    } finally {
      setSearching(false)
    }
  }

  const useCurrentGps = () => {
    if (!navigator.geolocation) {
      setMsg({ ok: false, text: 'Trình duyệt không hỗ trợ định vị GPS' })
      return
    }
    setMsg(null)
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false)
        setPoint(roundGeoPoint(pos.coords.latitude, pos.coords.longitude))
        toast.success('Đã ghim theo vị trí hiện tại')
      },
      () => {
        setLocating(false)
        setMsg({ ok: false, text: 'Không lấy được vị trí hiện tại. Bạn có thể bấm trực tiếp trên bản đồ để ghim.' })
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    )
  }

  const saveSettings = async () => {
    setMsg(null)
    if (!point || !isValidLatLng(point.lat, point.lng)) {
      setMsg({ ok: false, text: 'Vui lòng bấm chọn vị trí xưởng trên bản đồ trước khi lưu' })
      return
    }
    const r = Number(radius)
    if (!Number.isInteger(r) || r < MIN_RADIUS_METERS || r > MAX_RADIUS_METERS) {
      setMsg({ ok: false, text: `Bán kính chấm công phải từ ${MIN_RADIUS_METERS} đến ${MAX_RADIUS_METERS} m` })
      return
    }
    if (Boolean(breakStart) !== Boolean(breakEnd) || (breakStart && breakEnd <= breakStart)) {
      setMsg({ ok: false, text: 'Nhập đủ hai mốc giờ nghỉ và giờ kết thúc phải sau giờ bắt đầu' })
      return
    }

    setSaving(true)
    const { data, error } = await tbSupabase.rpc('save_workshop_settings', {
      p_address: address.trim() || config?.workshop_address || APP_BRAND,
      p_latitude: point.lat,
      p_longitude: point.lng,
      p_radius: r,
      p_shift_start: shiftStart,
      p_shift_end: shiftEnd,
      p_break_start: breakStart || null,
      p_break_end: breakEnd || null,
    })
    setSaving(false)

    if (error) {
      setMsg({ ok: false, text: errorMessage(error) })
      return
    }
    applyRow(data, {
      start_time: shiftStart,
      end_time: shiftEnd,
      break_start: breakStart || null,
      break_end: breakEnd || null,
    })
    reload()
    toast.success('Đã lưu vị trí xưởng và giờ làm việc')
  }

  const handlePrintNow = async () => {
    if (!posterOptions) return
    setPrinting(true)
    try {
      await printQrPoster(posterOptions)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setPrinting(false)
    }
  }

  const downloadPoster = async () => {
    if (!posterOptions) return
    try {
      const pngUrl = await renderQrPosterPng(posterOptions)
      const a = document.createElement('a')
      a.href = pngUrl
      const slug = selectedShift
        ? '-' + selectedShift.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
        : ''
      a.download = `qr-cham-cong${slug}.png`
      a.click()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const copyLink = async () => {
    if (!checkinUrl) return
    try {
      await navigator.clipboard.writeText(checkinUrl)
      toast.success('Đã sao chép liên kết chấm công')
    } catch {
      toast.error('Trình duyệt chặn sao chép. Hãy chép thủ công: ' + checkinUrl)
    }
  }

  const rotateQr = async () => {
    const ok = await confirm({
      title: 'Tạo mã QR mới',
      message: 'Sau khi đổi, bản in mã QR cũ dán tại xưởng sẽ ngừng hiệu lực và bạn cần in lại bảng mới. Tiếp tục?',
      confirmText: 'Đổi mã mới',
      cancelText: 'Giữ mã hiện tại',
      danger: true,
    })
    if (!ok) return
    const { data: newToken, error } = await tbSupabase.rpc('rotate_workshop_qr')
    if (error) {
      toast.error(errorMessage(error))
      return
    }
    if (settings && newToken) {
      setSettings({ ...settings, qr_token: newToken })
      toast.success('Đã tạo mã QR mới')
    }
  }

  if (!loadedOnce) return <div className="tb-empty">Đang tải cấu hình mã QR & bản đồ…</div>
  if (loadError) return <p className="error">{loadError}</p>

  return (
    <section>
      <div className="tb-page-head">
        <div className="tb-page-title-group">
          <h1>Mã QR & Vị trí xưởng</h1>
          <p className="tb-page-sub">Bảng mã QR cố định và phạm vi chấm công</p>
        </div>
      </div>

      <div className="tb-qr-grid">
        {/* Cột trái: Bảng mã QR cố định */}
        <div className="card tb-qr-card">
          <div className="tb-card-head">
            <div>
              <h2>Mã QR tại xưởng</h2>
              <p className="tb-card-desc">In khổ A4 dán tại cửa xưởng để nhân viên quét vào ca và tan ca</p>
            </div>
          </div>

          <label className="tb-field" style={{ marginBottom: 12 }}>
            <span className="tb-field-label">Ca áp dụng khi in / quét QR</span>
            <select value={selectedShiftId} onChange={(e) => setSelectedShiftId(e.target.value)}>
              <option value="">Mặc định (theo ca của từng nhân viên)</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatShiftLabel(s)}
                </option>
              ))}
            </select>
          </label>

          <div className="tb-qr-stage">
            {qrImgUrl && <img src={qrImgUrl} alt="Mã QR chấm công Thiên Bảo Clothes" className="tb-qr-img" />}
            <span className="tb-qr-caption">Quét bằng Camera điện thoại hoặc Zalo</span>
          </div>

          <div className="tb-btn-pair">
            <button type="button" className="primary" disabled={printing} onClick={handlePrintNow}>
              <Icon name="printer" size={16} />
              <span>{printing ? 'Đang chuẩn bị…' : 'In bảng QR'}</span>
            </button>
            <button type="button" onClick={downloadPoster}>
              <Icon name="download" size={16} />
              <span>Tải ảnh PNG</span>
            </button>
          </div>

          <div className="tb-card-foot">
            <button type="button" className="tb-ghost" onClick={copyLink}>
              <Icon name="copy" size={15} />
              <span>Sao chép link</span>
            </button>
            <button type="button" className="tb-quiet-danger" onClick={rotateQr}>
              Đổi mã mới
            </button>
          </div>
        </div>

        {/* Cột phải: Bản đồ chọn điểm ghim tối giản + Giờ ca */}
        <div className="card tb-qr-card">
          <div className="tb-card-head">
            <div>
              <h2>Vị trí xưởng & Giờ ca</h2>
              <p className="tb-card-desc">Nhân viên cần đứng trong vòng bán kính quanh điểm ghim mới chấm được công</p>
            </div>
          </div>

          <div className="form" style={{ flex: 1 }}>
            <div className="tb-map-search">
              <input
                type="text"
                aria-label="Tìm địa chỉ xưởng hoặc dán link Google Maps"
                placeholder="Tìm địa chỉ xưởng hoặc dán link Google Maps…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleSearchOrPaste()
                  }
                }}
              />
              <button type="button" disabled={searching} onClick={handleSearchOrPaste}>
                {searching ? 'Đang tìm…' : 'Tìm'}
              </button>
              <button type="button" className="tb-gps-locate-btn" disabled={locating} onClick={useCurrentGps}>
                {locating ? 'Đang định vị…' : 'Vị trí hiện tại'}
              </button>
            </div>

            {searchResults.length > 0 && (
              <div className="tb-search-list">
                {searchResults.map((item, idx) => (
                  <button
                    key={`${item.lat}-${item.lon}-${idx}`}
                    type="button"
                    className="tb-search-item"
                    onClick={() => {
                      pickPlace(item)
                      setSearchResults([])
                    }}
                  >
                    {item.display_name}
                  </button>
                ))}
              </div>
            )}

            <InteractiveMapPicker point={point} radiusMeters={Number(radius)} onPick={setPoint} />

            <div className="tb-grid-addr">
              <label>
                <span className="tb-field-label">Tên / Địa chỉ xưởng (in trên bảng QR)</span>
                <input
                  type="text"
                  placeholder="Xưởng may Thiên Bảo Clothes"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </label>
              <label>
                <span className="tb-field-label">Bán kính cho phép</span>
                <select value={radius} onChange={(e) => setRadius(e.target.value)}>
                  {radiusOptions.map((val) => (
                    <option key={val} value={val}>
                      {val} mét
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="tb-grid-4">
              <div className="tb-field">
                <span className="tb-field-label">Vào ca mặc định</span>
                <TimeInput24h label="Vào ca mặc định" value={shiftStart} onChange={setShiftStart} />
              </div>
              <div className="tb-field">
                <span className="tb-field-label">Tan ca mặc định</span>
                <TimeInput24h label="Tan ca mặc định" value={shiftEnd} onChange={setShiftEnd} />
              </div>
              <div className="tb-field">
                <span className="tb-field-label">Giờ nghỉ từ</span>
                <TimeInput24h label="Giờ nghỉ từ" value={breakStart} onChange={setBreakStart} allowEmpty />
              </div>
              <div className="tb-field">
                <span className="tb-field-label">Giờ nghỉ đến</span>
                <TimeInput24h label="Giờ nghỉ đến" value={breakEnd} onChange={setBreakEnd} allowEmpty />
              </div>
            </div>

            {defaultShiftBreakCount > 1 && (
              <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                Ca mặc định có {defaultShiftBreakCount} khung nghỉ; ô trên chỉ chỉnh khung nghỉ đầu tiên. Các khung còn lại sửa trong Quản lý danh sách ca.
              </p>
            )}

            <div className="tb-inline-actions" style={{ justifyContent: 'space-between' }}>
              <span className="muted" style={{ fontSize: 12.5 }}>
                Cần thêm ca riêng (Ca sáng, Ca tối…)?
              </span>
              <Link to="/attendance/shifts" style={{ fontSize: 13 }}>
                Quản lý danh sách ca
              </Link>
            </div>

            {msg && <p className={msg.ok ? 'success' : 'error'}>{msg.text}</p>}
          </div>

          <div className="tb-card-foot">
            <span className="muted" style={{ fontSize: 13 }}>
              {point ? `Phạm vi hợp lệ ${radius}m quanh điểm ghim` : 'Chưa ghim vị trí xưởng'}
            </span>
            <button type="button" className="primary" disabled={saving} onClick={saveSettings}>
              <Icon name="check" size={16} />
              <span>{saving ? 'Đang lưu…' : 'Lưu cài đặt'}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
