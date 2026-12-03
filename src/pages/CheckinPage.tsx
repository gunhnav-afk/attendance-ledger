import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useConfirm } from '../lib/confirm'
import { errorMessage, formatDate, formatTimeVN, monthEnd, monthStart, todayVN } from '../lib/format'
import {
  currentIsoTimestamp,
  evaluateCheckinZone,
  extractQrShiftId,
  extractQrToken,
  formatWorkedMinutes,
  isShiftId,
  mapAttendanceErrorMessage,
  OUT_OF_AREA_MESSAGE,
} from '../lib/attendanceUtils'
import { Icon } from '../components/Icon'
import { MonthInput } from '../components/MonthInput'
import { tbSupabase } from '../lib/supabase'
import { useTbAuth } from '../lib/auth'
import { useWorkshop } from '../lib/workshop'
import { fetchAllRows } from '../lib/fetchAllRows'
import type { TbAttendanceLog, TbAttendanceToday } from '../lib/types'
import { describeScanResult, type ScanFeedback as Feedback } from '../lib/scanResult'
import { QrCameraScanner } from '../components/QrCameraScanner'

type PermState = 'unknown' | 'granted' | 'prompt' | 'denied'

type GpsErrorCode = 'denied' | 'timeout' | 'unavailable'

type GpsReady = { status: 'ready'; lat: number; lng: number; accuracy: number; updatedAt: number }

type GpsState =
  | { status: 'idle' }
  | { status: 'locating' }
  | GpsReady
  | { status: 'error'; code: GpsErrorCode; message: string }

const GPS_FRESH_MS = 20_000
const GPS_WATCHDOG_MS = 9500
const GPS_UNAVAILABLE_MESSAGE = 'Chưa lấy được vị trí hiện tại. Hãy bật Định vị trên điện thoại rồi bấm Kiểm tra lại.'

function currentTimestampMs(): number {
  return Date.now()
}

function positionToGps(pos: GeolocationPosition): GpsReady {
  return {
    status: 'ready',
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracy: Math.max(1, Math.round(pos.coords.accuracy)),
    updatedAt: currentTimestampMs(),
  }
}

function isFreshFix(fix: GpsReady): boolean {
  return currentTimestampMs() - fix.updatedAt < GPS_FRESH_MS
}

function getLocationUnlockHint(): string {
  if (typeof navigator === 'undefined') {
    return 'Hãy bật quyền Vị trí trong cài đặt trình duyệt rồi tải lại trang.'
  }
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return 'Trên iPhone: bấm biểu tượng bên trái thanh địa chỉ để cho phép Vị trí, hoặc vào Cài đặt → Quyền riêng tư & Bảo mật → Dịch vụ định vị → Trang web Safari → chọn "Khi dùng ứng dụng", rồi bấm Tải lại trang.'
  }
  if (/Android/i.test(ua)) {
    return 'Trên Android: bấm biểu tượng bên trái thanh địa chỉ → Quyền → Vị trí → Cho phép (và bật Định vị trên máy), rồi bấm Kiểm tra lại.'
  }
  return 'Bấm biểu tượng bên trái thanh địa chỉ trình duyệt → bật quyền Vị trí, rồi bấm Tải lại trang.'
}

// Lấy toạ độ GPS 2 tầng (GNSS chính xác -> fallback Wi-Fi/trạm phát sóng) kèm hẹn giờ cứng chống treo WebView
function acquireBrowserGps(onDone: (next: GpsState) => void): () => void {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onDone({
      status: 'error',
      code: 'unavailable',
      message: 'Thiết bị hoặc trình duyệt này không hỗ trợ định vị vị trí.',
    })
    return () => {}
  }

  let finished = false
  const finish = (next: GpsState) => {
    if (finished) return
    finished = true
    window.clearTimeout(watchdogId)
    onDone(next)
  }

  const watchdogId = window.setTimeout(() => {
    finish({ status: 'error', code: 'timeout', message: GPS_UNAVAILABLE_MESSAGE })
  }, GPS_WATCHDOG_MS)

  navigator.geolocation.getCurrentPosition(
    (pos) => finish(positionToGps(pos)),
    (err) => {
      if (finished) return
      if (err.code === err.PERMISSION_DENIED) {
        finish({
          status: 'error',
          code: 'denied',
          message: getLocationUnlockHint(),
        })
        return
      }
      // Tầng 2: hạ sang định vị mạng/Wi-Fi để không bị kẹt trong nhà xưởng hoặc trên PC
      navigator.geolocation.getCurrentPosition(
        (pos2) => finish(positionToGps(pos2)),
        (err2) => {
          if (err2.code === err2.PERMISSION_DENIED) {
            finish({
              status: 'error',
              code: 'denied',
              message: getLocationUnlockHint(),
            })
          } else {
            finish({ status: 'error', code: 'unavailable', message: GPS_UNAVAILABLE_MESSAGE })
          }
        },
        { enableHighAccuracy: false, timeout: 3500, maximumAge: 30_000 },
      )
    },
    { enableHighAccuracy: true, timeout: 5000, maximumAge: 15_000 },
  )

  return () => {
    finished = true
    window.clearTimeout(watchdogId)
  }
}

export function CheckinPage() {
  const { session } = useTbAuth()
  const { config, isManager } = useWorkshop()
  const confirm = useConfirm()
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQrToken = searchParams.get('k')?.trim() ?? ''
  const rawUrlShiftId = searchParams.get('s')?.trim() ?? ''
  const urlShiftId = isShiftId(rawUrlShiftId) ? rawUrlShiftId : ''

  const [permState, setPermState] = useState<PermState>('unknown')
  const [gps, setGps] = useState<GpsState>({ status: 'idle' })
  const [scannerOpen, setScannerOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [today, setToday] = useState<TbAttendanceToday | null>(null)
  const [month, setMonth] = useState(() => todayVN().slice(0, 7))
  const [logsState, setLogs] = useState<{ month: string; rows: TbAttendanceLog[]; error: string | null } | null>(null)
  const logs = logsState?.month === month ? logsState : null
  const [version, setVersion] = useState(0)

  const cancelLocateRef = useRef<(() => void) | null>(null)
  const gpsRef = useRef<GpsState>(gps)
  const submittingRef = useRef(false)
  const pendingTokenRef = useRef<string | null>(urlQrToken || null)
  const pendingShiftIdRef = useRef<string | null>(urlShiftId || null)
  const handledUrlTokenRef = useRef<string | null>(null)

  useEffect(() => {
    gpsRef.current = gps
  }, [gps])

  useEffect(() => {
    return () => {
      cancelLocateRef.current?.()
    }
  }, [])

  const locateNow = useCallback((opts?: { silentIfFresh?: boolean }) => {
    const current = gpsRef.current
    const hasFreshFix =
      opts?.silentIfFresh &&
      current.status === 'ready' &&
      isFreshFix(current)

    cancelLocateRef.current?.()
    if (!hasFreshFix) {
      setGps({ status: 'locating' })
    }

    cancelLocateRef.current = acquireBrowserGps((next) => {
      cancelLocateRef.current = null
      if (next.status === 'ready') {
        setPermState('granted')
        setGps(next)
      } else if (next.status === 'error' && (!hasFreshFix || next.code === 'denied')) {
        if (next.code === 'denied') setPermState('denied')
        setGps(next)
      }
    })
  }, [])

  // Theo dõi trạng thái quyền Vị trí của trình duyệt; nếu đã cấp quyền sẵn thì tự bắt sóng ngầm ngay
  useEffect(() => {
    if (typeof navigator === 'undefined') return
    let cancelled = false
    let watchId: number | null = null
    let permStatus: PermissionStatus | null = null

    const startLiveWatch = () => {
      if (!navigator.geolocation || watchId !== null) return
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (cancelled) return
          setPermState('granted')
          setGps(positionToGps(pos))
        },
        (err) => {
          if (cancelled || err.code !== err.PERMISSION_DENIED) return
          setPermState('denied')
          if (gpsRef.current.status !== 'ready') {
            setGps({ status: 'error', code: 'denied', message: getLocationUnlockHint() })
          }
        },
        { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10_000 },
      )
    }

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((status) => {
          if (cancelled) return
          permStatus = status
          setPermState(status.state)
          if (status.state === 'granted') {
            locateNow({ silentIfFresh: true })
            startLiveWatch()
          }
          status.onchange = () => {
            if (cancelled) return
            setPermState(status.state)
            if (status.state === 'granted') {
              locateNow({ silentIfFresh: true })
              startLiveWatch()
            }
          }
        })
        .catch(() => {
          if (!cancelled) setPermState('prompt')
        })
    }

    return () => {
      cancelled = true
      if (permStatus) permStatus.onchange = null
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId)
      }
    }
  }, [locateNow])

  const userId = session?.user.id ?? null

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const from = monthStart(`${month}-01`)
    const to = monthEnd(`${month}-01`)
    fetchAllRows((start, end) => tbSupabase
      .from('attendance_logs')
      .select('*')
      .eq('user_id', userId)
      .gte('work_date', from)
      .lte('work_date', to)
      .order('work_date', { ascending: false })
      .order('check_in_at', { ascending: false })
      .order('id', { ascending: false })
      .range(start, end))
      .then(({ data, error }) => {
        if (!cancelled) setLogs({ month, rows: data ?? [], error: error ? errorMessage(error) : null })
      })
    return () => {
      cancelled = true
    }
  }, [userId, month, version])

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    let requestNumber = 0
    const refreshToday = async () => {
      if (document.visibilityState !== 'visible') return
      const request = ++requestNumber
      const { data, error } = await tbSupabase.rpc('get_my_attendance_today')
      if (!cancelled && request === requestNumber && !error) setToday(data)
    }
    void refreshToday()
    const interval = window.setInterval(refreshToday, 60_000)
    document.addEventListener('visibilitychange', refreshToday)
    return () => {
      cancelled = true
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refreshToday)
    }
  }, [userId, version])

  const workshopPoint = useMemo(() => {
    if (!config || config.latitude == null || config.longitude == null) return null
    return { lat: config.latitude, lng: config.longitude }
  }, [config])

  const zoneStatus = useMemo(() => {
    if (gps.status !== 'ready' || !workshopPoint || !config) return null
    return evaluateCheckinZone(
      workshopPoint,
      { lat: gps.lat, lng: gps.lng },
      gps.accuracy,
      config.allowed_radius_m,
      config.max_gps_accuracy_m,
    )
  }, [gps, workshopPoint, config])

  const monthStats = useMemo(() => {
    const rows = logs?.rows ?? []
    const days = new Set(rows.map((r) => r.work_date)).size
    const regularMinutes = rows.reduce((sum, r) => sum + (r.worked_minutes || 0), 0)
    const overtimeMinutes = rows.reduce((sum, r) => sum + (r.overtime_minutes || 0), 0)
    return { days, regularMinutes, overtimeMinutes, totalMinutes: regularMinutes + overtimeMinutes }
  }, [logs])

  const clearUrlToken = useCallback(() => {
    if (!urlQrToken && !urlShiftId) return
    setSearchParams({}, { replace: true })
  }, [setSearchParams, urlQrToken, urlShiftId])

  // Tiếp nhận mã QR từ link mở ngoài (Camera điện thoại / Zalo)
  useEffect(() => {
    if (!urlQrToken) {
      handledUrlTokenRef.current = null
      return
    }
    const urlKey = `${urlQrToken}:${urlShiftId}`
    if (handledUrlTokenRef.current === urlKey) return
    handledUrlTokenRef.current = urlKey
    pendingTokenRef.current = urlQrToken
    pendingShiftIdRef.current = urlShiftId || null
    if (permState === 'granted') {
      locateNow({ silentIfFresh: true })
    }
  }, [locateNow, permState, urlQrToken, urlShiftId])

  const executeAutoAttendance = useCallback(
    async (token: string, fix: GpsReady, shiftId?: string | null) => {
      if (submittingRef.current) return
      if (!workshopPoint || !config) {
        pendingTokenRef.current = null
        pendingShiftIdRef.current = null
        clearUrlToken()
        setFeedback({ tone: 'error', text: 'Quản lý chưa cài đặt vị trí bản đồ cho xưởng' })
        return
      }

      const zone = evaluateCheckinZone(
        workshopPoint,
        { lat: fix.lat, lng: fix.lng },
        fix.accuracy,
        config.allowed_radius_m,
        config.max_gps_accuracy_m,
      )
      if (!zone.allowed) {
        pendingTokenRef.current = null
        pendingShiftIdRef.current = null
        clearUrlToken()
        setFeedback({ tone: 'error', text: OUT_OF_AREA_MESSAGE })
        return
      }

      const send = (attendanceId?: string) =>
        tbSupabase.rpc('submit_qr_attendance', {
          p_qr_token: token,
          p_lat: fix.lat,
          p_lng: fix.lng,
          p_accuracy_m: fix.accuracy,
          p_shift_id: shiftId || null,
          ...(attendanceId ? { p_confirm_early: true, p_expected_attendance_id: attendanceId } : {}),
        })

      submittingRef.current = true
      setSubmitting(true)
      try {
        let { data, error } = await send()
        pendingTokenRef.current = null
        pendingShiftIdRef.current = null
        clearUrlToken()

        if (!error && data?.action === 'confirm_early') {
          const ok = await confirm({
            title: 'Xác nhận về sớm',
            message: `${data.shift_name || 'Ca làm'} kết thúc lúc ${data.shift_end}. Bạn muốn tan ca sớm lúc ${formatTimeVN(currentIsoTimestamp())}?`,
            confirmText: 'Xác nhận về sớm',
            cancelText: 'Ở lại làm tiếp',
          })
          if (!ok) {
            setFeedback({ tone: 'info', text: 'Bạn vẫn đang trong ca. Quét lại mã QR khi tan ca.' })
            return
          }
          ;({ data, error } = await send(data.attendance_id))
        }

        if (error || !data) {
          setFeedback({ tone: 'error', text: mapAttendanceErrorMessage(errorMessage(error)) })
          return
        }

        setFeedback(describeScanResult(data))
        setVersion((v) => v + 1)
      } catch (error) {
        pendingTokenRef.current = null
        pendingShiftIdRef.current = null
        clearUrlToken()
        setFeedback({ tone: 'error', text: mapAttendanceErrorMessage(errorMessage(error)) })
      } finally {
        submittingRef.current = false
        setSubmitting(false)
      }
    },
    [clearUrlToken, config, confirm, workshopPoint],
  )

  // Tự động chấm công ngay khi có cả mã QR hợp lệ + vị trí GPS + cấu hình xưởng (không hỏi xác nhận thêm)
  useEffect(() => {
    const token = pendingTokenRef.current
    if (!token || !config || gps.status !== 'ready') return
    if (!isFreshFix(gps)) {
      locateNow({ silentIfFresh: false })
      return
    }
    const shiftId = pendingShiftIdRef.current
    const timer = window.setTimeout(() => {
      void executeAutoAttendance(token, gps, shiftId)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [config, executeAutoAttendance, gps, locateNow, urlQrToken, urlShiftId])

  const handleEnableGpsClick = () => {
    setFeedback(null)
    locateNow({ silentIfFresh: false })
  }

  const handleToggleScanner = () => {
    setFeedback(null)
    setScannerOpen((prev) => {
      const next = !prev
      if (next && permState === 'granted') {
        locateNow({ silentIfFresh: true })
      }
      return next
    })
  }

  const onScannedCode = useCallback(
    (rawValue: string) => {
      const parsed = extractQrToken(rawValue)
      const scannedShiftId = extractQrShiftId(rawValue)
      setScannerOpen(false)
      if (!parsed) {
        setFeedback({ tone: 'error', text: 'Mã QR vừa quét không thuộc xưởng Thiên Bảo Clothes' })
        return
      }
      setFeedback(null)

      const currentGps = gpsRef.current
      if (currentGps.status === 'ready' && isFreshFix(currentGps) && config && workshopPoint) {
        void executeAutoAttendance(parsed, currentGps, scannedShiftId)
        return
      }

      pendingTokenRef.current = parsed
      pendingShiftIdRef.current = scannedShiftId
      locateNow({ silentIfFresh: true })
    },
    [config, executeAutoAttendance, locateNow, workshopPoint],
  )

  // Chỉ coi là bị chặn khi trình duyệt thực sự từ chối trả vị trí (Permissions API trên iOS báo sai)
  const isGpsBlocked = gps.status === 'error' && gps.code === 'denied'
  const isDayDone = today?.state === 'completed' && !today.grant_kind
  const scanLabel =
    today?.state === 'in_shift'
      ? today.is_overtime
        ? 'Quét QR kết thúc tăng ca'
        : 'Quét QR tan ca'
      : today?.state === 'completed'
        ? `Quét QR vào ${today.grant_shift_name ?? 'ca mới'}`
        : 'Quét QR vào ca'
  const isGpsReady = gps.status === 'ready'
  const isOutOfZone = Boolean(zoneStatus && !zoneStatus.allowed)

  return (
    <section>
      <div className="tb-page-head">
        <div className="tb-page-title-group">
          <h1>Quét QR chấm công</h1>
          <p className="tb-page-sub">
            {config?.workshop_address || 'Xưởng may Thiên Bảo'} · {config?.shift_name || 'Ca làm'}{' '}
            {config?.shift_start?.slice(0, 5)} đến {config?.shift_end?.slice(0, 5)}
          </p>
        </div>
      </div>

      <div className="tb-checkin-grid">
        {/* Cột trái: Vị trí -> Quét QR -> Tự động chấm công */}
        <div className="card tb-qr-card">
          <div className="tb-card-head">
            <div>
              <h2>Chấm công tự động</h2>
              <p className="tb-card-desc">
                Bật Vị trí tại xưởng và quét mã QR để ghi nhận Vào ca / Tan ca ngay lập tức
              </p>
            </div>
          </div>

          <div className="form" style={{ flex: 1 }}>
            {!workshopPoint && (
              <div className="tb-gps-status warn">
                <span>Quản lý chưa ghim vị trí bản đồ cho xưởng</span>
                {isManager && (
                  <Link to="/qr-setup" className="tb-btn">
                    Cài đặt vị trí
                  </Link>
                )}
              </div>
            )}

            {/* Trạng thái ca hôm nay */}
            {today?.state === 'in_shift' && (
              <div className="tb-gps-status">
                <div>
                  <strong style={{ display: 'block', color: 'var(--text-h)' }}>
                    {today.is_overtime
                      ? `Đang tăng ca từ ${formatTimeVN(today.check_in_at)}`
                      : `Đã vào ${today.shift_name || 'ca'} lúc ${formatTimeVN(today.check_in_at)}`}
                  </strong>
                  <span style={{ fontSize: 12.5 }}>
                    {today.shift_end && !today.is_overtime
                      ? `Ca kết thúc lúc ${today.shift_end} · Quét lại mã QR khi tan ca`
                      : 'Quét lại mã QR khi kết thúc'}
                  </span>
                </div>
              </div>
            )}
            {today?.state === 'completed' && (
              <div className={`tb-gps-status${today.grant_kind ? ' warn' : ' ok'}`}>
                <div>
                  <strong style={{ display: 'block' }}>
                    {today.grant_kind
                      ? `Được phân công ${today.grant_shift_name ?? 'ca mới'} hôm nay`
                      : 'Đã hoàn thành ca hôm nay'}
                  </strong>
                  <span style={{ fontSize: 12.5 }}>
                    {today.grant_kind
                      ? 'Quét mã QR tại xưởng để bắt đầu'
                      : `${today.shift_name || 'Ca làm'} ${formatTimeVN(today.check_in_at)} – ${formatTimeVN(today.check_out_at)} · Chỉ quét tiếp khi quản lý phân công ca mới hoặc tăng ca`}
                  </span>
                </div>
              </div>
            )}

            {/* Trạng thái vị trí (ẩn khi đã xong ca và không có phân công) */}
            {isDayDone ? null : isGpsBlocked ? (
              <div className="tb-gps-status bad">
                <div style={{ width: '100%' }}>
                  <strong style={{ display: 'block', marginBottom: 4 }}>Trình duyệt đang tắt quyền Vị trí</strong>
                  <span style={{ fontSize: 13, lineHeight: 1.45, display: 'block' }}>{getLocationUnlockHint()}</span>
                </div>
                <div className="tb-inline-actions">
                  <button type="button" onClick={handleEnableGpsClick}>
                    Kiểm tra lại
                  </button>
                  <button type="button" className="primary" onClick={() => window.location.reload()}>
                    Tải lại trang
                  </button>
                </div>
              </div>
            ) : gps.status === 'locating' ? (
              <div className="tb-gps-status">
                <span>Đang kiểm tra vị trí hiện tại…</span>
              </div>
            ) : gps.status === 'error' ? (
              <div className="tb-gps-status bad">
                <span>{gps.message}</span>
                <button type="button" onClick={handleEnableGpsClick}>
                  Kiểm tra lại
                </button>
              </div>
            ) : isOutOfZone ? (
              <div className="tb-gps-status bad">
                <strong>{OUT_OF_AREA_MESSAGE}</strong>
                <button type="button" onClick={handleEnableGpsClick}>
                  Kiểm tra lại
                </button>
              </div>
            ) : gps.status === 'ready' ? (
              <div className="tb-gps-status ok">
                <div>
                  <strong style={{ display: 'block' }}>Đang trong khu vực xưởng</strong>
                  <span style={{ fontSize: 12.5 }}>
                    {zoneStatus ? `Cách xưởng ${zoneStatus.meters}m` : 'Vị trí hợp lệ'}
                  </span>
                </div>
                <button type="button" onClick={handleEnableGpsClick}>
                  Làm mới
                </button>
              </div>
            ) : (
              <div className="tb-gps-status warn">
                <div>
                  <strong style={{ display: 'block', marginBottom: 4 }}>Cho phép truy cập Vị trí để chấm công</strong>
                  <span style={{ fontSize: 12.5 }}>
                    Bấm nút bên dưới và chọn <strong>Cho phép</strong> khi điện thoại hỏi quyền Vị trí
                  </span>
                </div>
              </div>
            )}

            {!isDayDone && !isGpsReady && !isGpsBlocked && gps.status !== 'locating' && (
              <button type="button" className="primary tb-big-btn" onClick={handleEnableGpsClick}>
                <Icon name="check" size={16} />
                <span>Bật vị trí chấm công</span>
              </button>
            )}

            {!isDayDone && isGpsReady && !isOutOfZone && (
              <button
                type="button"
                className="primary tb-big-btn"
                disabled={submitting}
                onClick={handleToggleScanner}
              >
                <Icon name="qr" size={16} />
                <span>{submitting ? 'Đang chấm công…' : scanLabel}</span>
              </button>
            )}

            {scannerOpen && <QrCameraScanner onDetected={onScannedCode} onClose={() => setScannerOpen(false)} />}

            {feedback &&
              !(isOutOfZone && feedback.text === OUT_OF_AREA_MESSAGE) &&
              !(isDayDone && feedback.tone === 'info') &&
              (feedback.tone === 'info' ? (
                <p className="tb-gps-status" role="status" style={{ margin: 0 }}>
                  {feedback.text}
                </p>
              ) : (
                <p className={feedback.tone === 'ok' ? 'success' : 'error'} role={feedback.tone === 'ok' ? 'status' : 'alert'}>
                  {feedback.text}
                </p>
              ))}
          </div>
        </div>

        {/* Cột phải: Bảng giờ công cá nhân trong tháng */}
        <div className="card tb-qr-card">
          <div className="tb-card-head">
            <div>
              <h2>Giờ công của tôi</h2>
              <p className="tb-card-desc">Tổng hợp ngày đi làm và thời lượng ca đã chốt</p>
            </div>
            <MonthInput value={month} max={todayVN().slice(0, 7)} onChange={setMonth} />
          </div>

          <div className="tb-stats-2">
            <div className="tb-stat">
              <span className="tb-stat-label">Số ngày có mặt</span>
              <span className="tb-stat-value">{monthStats.days} ngày</span>
            </div>
            <div className="tb-stat">
              <span className="tb-stat-label">
                {monthStats.overtimeMinutes > 0
                  ? `Tổng giờ công (gồm ${formatWorkedMinutes(monthStats.overtimeMinutes)} tăng ca)`
                  : 'Tổng giờ công đã chốt'}
              </span>
              <span className="tb-stat-value">{formatWorkedMinutes(monthStats.totalMinutes)}</span>
            </div>
          </div>

          {!logs ? (
            <div className="tb-empty">Đang tải lịch sử chấm công…</div>
          ) : logs.error ? (
            <p className="error">{logs.error}</p>
          ) : logs.rows.length === 0 ? (
            <div className="tb-empty">Chưa có lượt chấm công nào trong tháng {month}</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Ca</th>
                    <th>Vào ca</th>
                    <th>Tan ca</th>
                    <th>Giờ công</th>
                    <th>Ghi chú</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.rows.map((r) => (
                    <tr key={r.id}>
                      <td>{formatDate(r.work_date)}</td>
                      <td className="muted">{r.shift_name || 'Ca chuẩn'}</td>
                      <td>{formatTimeVN(r.check_in_at)}</td>
                      <td>
                        {r.check_out_at ? (
                          formatTimeVN(r.check_out_at)
                        ) : (
                          <span className="badge badge-low">Đang làm</span>
                        )}
                      </td>
                      <td>
                        <strong>
                          {r.check_out_at || r.overtime_minutes > 0
                            ? formatWorkedMinutes((r.worked_minutes || 0) + (r.overtime_minutes || 0))
                            : '—'}
                        </strong>
                        {r.overtime_minutes > 0 && (
                          <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                            +{formatWorkedMinutes(r.overtime_minutes)} tăng ca
                          </span>
                        )}
                      </td>
                      <td className="muted tb-cell-wrap">{r.note ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
