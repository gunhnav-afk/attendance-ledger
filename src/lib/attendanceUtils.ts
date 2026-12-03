// Xử lý toạ độ Google Maps, tính khoảng cách GPS Haversine và tính giờ công cho xưởng Thiên Bảo Clothes

export type GeoPoint = { lat: number; lng: number }

const EARTH_RADIUS_M = 6_371_000

const toRad = (deg: number) => (deg * Math.PI) / 180

export function isValidLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

// Khoảng cách đường chim bay (mét) khớp với hàm public.haversine_meters trong Postgres
export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return EARTH_RADIUS_M * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}

// Đọc vĩ độ / kinh độ từ chuỗi dán vào:
//  - Toạ độ trực tiếp: "10.762622, 106.660172"
//  - Link Google Maps có pin thật: "...!3d10.762622!4d106.660172" (ưu tiên vì @lat,lng đôi khi chỉ là tâm khung nhìn)
//  - Link query / tâm map: "?q=10.762622,106.660172", "ll=10.762622,106.660172", "@10.762622,106.660172,18z"
export function parseGoogleMapInput(raw: string): { ok: true; point: GeoPoint } | { ok: false; error: string } {
  const text = raw.trim()
  if (!text) return { ok: false, error: 'Dán link Google Maps hoặc toạ độ vĩ độ, kinh độ' }
  if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(text)) {
    return {
      ok: false,
      error: 'Link rút gọn chưa chứa toạ độ. Hãy mở link trên trình duyệt rồi chép thanh địa chỉ đầy đủ hoặc bấm chuột phải chọn toạ độ.',
    }
  }

  let decoded = text
  try {
    decoded = decodeURIComponent(text)
  } catch {
    // Giữ nguyên nếu chuỗi không mã hoá URL
  }

  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll|center)=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
    /^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/,
  ]

  for (const re of patterns) {
    const m = decoded.match(re)
    if (!m) continue
    const lat = Number(m[1])
    const lng = Number(m[2])
    if (isValidLatLng(lat, lng)) {
      return { ok: true, point: roundGeoPoint(lat, lng) }
    }
  }

  return {
    ok: false,
    error: 'Không tìm thấy toạ độ hợp lệ. Ví dụ đúng: 10.762622, 106.660172 hoặc link Google Maps có @vĩ_độ,kinh_độ.',
  }
}

export function googleMapsExternalUrl(point?: GeoPoint | null): string {
  if (!point) return 'https://www.google.com/maps'
  return `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lng}`
}

// Tạo danh sách truy vấn thu gọn dần theo dấu phẩy khi địa chỉ chi tiết (số nhà/ấp) không có trên OSM
export function buildAddressFallbackQueries(query: string): string[] {
  const parts = query
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length <= 1) return parts
  const queries: string[] = []
  for (let i = 0; i < parts.length - 1; i += 1) {
    const candidate = parts.slice(i).join(', ')
    if (candidate) queries.push(candidate)
  }
  return queries
}

// Đổi phút tổng sang chuỗi dễ đọc: 510 -> "8h30p", 480 -> "8h", 45 -> "45p"
export function formatWorkedMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes))
  const h = Math.floor(safe / 60)
  const m = safe % 60
  if (h === 0) return `${m}p`
  if (m === 0) return `${h}h`
  return `${h}h${String(m).padStart(2, '0')}p`
}

// Số giờ dạng thập phân 2 chữ số để tổng hợp / xuất Excel: 510 -> 8.5
// Tổng phút công của một lượt chấm công (giờ ca + tăng ca)
export function totalAttendanceMinutes(r: { worked_minutes: number | null; overtime_minutes: number | null }): number {
  return (r.worked_minutes || 0) + (r.overtime_minutes || 0)
}

// Làm tròn toạ độ về 6 chữ số thập phân (~0,1m) trước khi lưu / hiển thị
export function roundGeoPoint(lat: number, lng: number): GeoPoint {
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
}

export function minutesToHours(minutes: number): number {
  return Math.round((Math.max(0, minutes) / 60) * 100) / 100
}

// Bóc mã token từ nội dung quét QR (chấp nhận cả URL đầy đủ /checkin?k=... hoặc chuỗi token trần)
export function extractQrToken(scanned: string): string | null {
  const raw = scanned.trim()
  if (!raw) return null
  try {
    const u = new URL(raw)
    const k = u.searchParams.get('k')?.trim()
    if (k) return k
  } catch {
    // Không phải URL tuyệt đối thì thử đường dẫn tương đối hoặc token trần
  }
  const relMatch = raw.match(/[?&]k=([a-zA-Z0-9_-]+)/)
  if (relMatch?.[1]) return relMatch[1]
  if (/^[a-zA-Z0-9_-]{16,128}$/.test(raw)) return raw
  return null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isShiftId(value: string): boolean {
  return UUID_RE.test(value)
}

export function extractQrShiftId(scanned: string): string | null {
  const raw = scanned.trim()
  if (!raw) return null
  try {
    const u = new URL(raw)
    const s = u.searchParams.get('s')?.trim()
    if (s && UUID_RE.test(s)) return s
  } catch {
    // Thử đường dẫn tương đối
  }
  const m = raw.match(/[?&]s=([0-9a-f-]{36})/i)
  return m?.[1] && UUID_RE.test(m[1]) ? m[1] : null
}

export function currentIsoTimestamp(): string {
  return new Date().toISOString()
}

export const OUT_OF_AREA_MESSAGE = 'Bạn không thể chấm công tại khu vực này'

// Đánh giá vị trí hiện tại có nằm trong phạm vi chấm công hợp lệ của xưởng hay không
export function evaluateCheckinZone(
  workshop: GeoPoint,
  current: GeoPoint,
  accuracyMeters: number,
  allowedRadiusM: number,
  maxAccuracyM: number,
): { allowed: boolean; meters: number; reason: 'ok' | 'out_of_area' } {
  const distance = haversineMeters(workshop, current)
  const allowed = distance <= allowedRadiusM && accuracyMeters >= 0 && accuracyMeters <= maxAccuracyM
  return {
    allowed,
    meters: Math.round(distance),
    reason: allowed ? 'ok' : 'out_of_area',
  }
}

// Chuẩn hoá thông báo lỗi định vị từ backend thành thông báo thống nhất trên UI
export function mapAttendanceErrorMessage(raw: string): string {
  if (/vị trí không hợp lệ|tín hiệu định vị|toạ độ gps|tọa độ gps|không thể chấm công/i.test(raw)) {
    return OUT_OF_AREA_MESSAGE
  }
  return raw
}

export function normalizePhoneVN(raw: string): string {
  return raw.replace(/[\s.\-()]/g, '').trim()
}

export function isValidPhoneVN(raw: string): boolean {
  return /^(?:\+?84|0)\d{8,10}$/.test(normalizePhoneVN(raw))
}

export function needsWorkerProfileCompletion(
  profile: { full_name?: string | null; phone?: string | null; role?: string | null; status?: string | null } | null,
): boolean {
  if (!profile) return false
  if (profile.status === 'rejected' || profile.role === 'super_admin') return false
  return !profile.full_name?.trim() || !isValidPhoneVN(profile.phone ?? '')
}
