import { describe, expect, it } from 'vitest'
import {
  buildAddressFallbackQueries,
  evaluateCheckinZone,
  extractQrShiftId,
  extractQrToken,
  formatWorkedMinutes,
  haversineMeters,
  isValidPhoneVN,
  mapAttendanceErrorMessage,
  minutesToHours,
  needsWorkerProfileCompletion,
  OUT_OF_AREA_MESSAGE,
  parseGoogleMapInput,
} from './attendanceUtils'

describe('parseGoogleMapInput', () => {
  it('đọc toạ độ trực tiếp vĩ độ, kinh độ', () => {
    const res = parseGoogleMapInput('10.762622, 106.660172')
    expect(res).toEqual({ ok: true, point: { lat: 10.762622, lng: 106.660172 } })
  })

  it('ưu tiên toạ độ ghim thật !3d...!4d... trên URL Google Maps đầy đủ', () => {
    const url =
      'https://www.google.com/maps/place/Thien+Bao/@10.762000,106.659000,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d10.762622!4d106.660172'
    const res = parseGoogleMapInput(url)
    expect(res).toEqual({ ok: true, point: { lat: 10.762622, lng: 106.660172 } })
  })

  it('đọc link Google Maps dạng ?q=lat,lng và @lat,lng', () => {
    expect(parseGoogleMapInput('https://maps.google.com/?q=10.775844,106.701756')).toEqual({
      ok: true,
      point: { lat: 10.775844, lng: 106.701756 },
    })
    expect(parseGoogleMapInput('https://www.google.com/maps/@10.775844,106.701756,19z')).toEqual({
      ok: true,
      point: { lat: 10.775844, lng: 106.701756 },
    })
  })

  it('từ chối link rút gọn maps.app.goo.gl và chuỗi sai định dạng', () => {
    const shortRes = parseGoogleMapInput('https://maps.app.goo.gl/abcXYZ')
    expect(shortRes.ok).toBe(false)
    const badRes = parseGoogleMapInput('không phải toạ độ')
    expect(badRes.ok).toBe(false)
  })
})

describe('haversineMeters & giờ công', () => {
  it('tính khoảng cách 0m cho cùng điểm và ~111m cho lệch 0.001 độ vĩ', () => {
    const a = { lat: 10.762622, lng: 106.660172 }
    expect(haversineMeters(a, a)).toBeCloseTo(0, 3)
    const b = { lat: 10.763622, lng: 106.660172 }
    const dist = haversineMeters(a, b)
    expect(dist).toBeGreaterThan(108)
    expect(dist).toBeLessThan(115)
  })

  it('định dạng số phút làm việc và đổi sang giờ thập phân', () => {
    expect(formatWorkedMinutes(510)).toBe('8h30p')
    expect(formatWorkedMinutes(480)).toBe('8h')
    expect(formatWorkedMinutes(45)).toBe('45p')
    expect(minutesToHours(510)).toBe(8.5)
  })

  it('bóc token từ URL QR tĩnh hoặc chuỗi token', () => {
    expect(extractQrToken('https://thienbaoclothes.vercel.app/checkin?k=abc1234567890def1234')).toBe(
      'abc1234567890def1234',
    )
    expect(extractQrToken('/checkin?k=token_9876543210_xyz')).toBe('token_9876543210_xyz')
    expect(extractQrToken('rawtoken1234567890abcdef')).toBe('rawtoken1234567890abcdef')
    expect(extractQrToken('ngan')).toBeNull()
  })

  it('kiểm tra phạm vi chấm công và chuẩn hoá thông báo ngoài khu vực', () => {
    const workshop = { lat: 10.762622, lng: 106.660172 }
    const inside = { lat: 10.7629, lng: 106.6602 }
    const outside = { lat: 10.765, lng: 106.6602 }

    expect(evaluateCheckinZone(workshop, inside, 30, 100, 200)).toMatchObject({ allowed: true, reason: 'ok' })
    expect(evaluateCheckinZone(workshop, outside, 30, 100, 200)).toMatchObject({
      allowed: false,
      reason: 'out_of_area',
    })
    expect(evaluateCheckinZone(workshop, inside, 350, 100, 200)).toMatchObject({
      allowed: false,
      reason: 'out_of_area',
    })

    expect(mapAttendanceErrorMessage('Vị trí không hợp lệ: bạn đang cách xưởng 320m')).toBe(OUT_OF_AREA_MESSAGE)
    expect(mapAttendanceErrorMessage('Tín hiệu định vị đang sai số quá lớn (±350m)')).toBe(OUT_OF_AREA_MESSAGE)
    expect(mapAttendanceErrorMessage('Bạn vừa chấm công xong, vui lòng đợi ít nhất 2 phút trước khi quét tiếp')).toContain(
      '2 phút',
    )
  })

  it('kiểm tra bán kính 10m trước khi làm tròn khoảng cách hiển thị', () => {
    const workshop = { lat: 10, lng: 106 }
    const pointAt = (meters: number) => ({ ...workshop, lat: workshop.lat + meters / 111_195 })
    expect(evaluateCheckinZone(workshop, pointAt(9.9), 3, 10, 200)).toMatchObject({ meters: 10, allowed: true })
    expect(evaluateCheckinZone(workshop, pointAt(10.1), 3, 10, 200)).toMatchObject({ meters: 10, allowed: false })
  })

  it('tách mã QR token và shift id từ URL quét', () => {
    const sid = '140d8cdd-4204-4e9e-b946-e4ee31e8efeb'
    expect(extractQrToken(`https://example.com/checkin?k=abc_123_token_456&s=${sid}`)).toBe('abc_123_token_456')
    expect(extractQrShiftId(`https://example.com/checkin?k=abc_123_token_456&s=${sid}`)).toBe(sid)
    expect(extractQrShiftId('https://example.com/checkin?k=abc_123_token_456')).toBeNull()
  })

  it('tạo danh sách truy vấn thu gọn dần cho địa chỉ chi tiết', () => {
    expect(buildAddressFallbackQueries('13/4 ấp Đông Lân, Bà Điểm, Hóc Môn, Hồ Chí Minh, Việt Nam')).toEqual([
      '13/4 ấp Đông Lân, Bà Điểm, Hóc Môn, Hồ Chí Minh, Việt Nam',
      'Bà Điểm, Hóc Môn, Hồ Chí Minh, Việt Nam',
      'Hóc Môn, Hồ Chí Minh, Việt Nam',
      'Hồ Chí Minh, Việt Nam',
    ])
  })

  it('kiểm tra SĐT hợp lệ và điều kiện bắt buộc bổ sung hồ sơ nhân viên', () => {
    expect(isValidPhoneVN('0901 234 567')).toBe(true)
    expect(isValidPhoneVN('+84901234567')).toBe(true)
    expect(isValidPhoneVN('1234')).toBe(false)

    expect(needsWorkerProfileCompletion({ role: 'staff', status: 'pending', full_name: 'Nguyễn Văn A', phone: '' })).toBe(
      true,
    )
    expect(
      needsWorkerProfileCompletion({ role: 'staff', status: 'pending', full_name: '', phone: '0901234567' }),
    ).toBe(true)
    expect(
      needsWorkerProfileCompletion({
        role: 'staff',
        status: 'pending',
        full_name: 'Nguyễn Văn A',
        phone: '0901234567',
      }),
    ).toBe(false)
    expect(needsWorkerProfileCompletion({ role: 'super_admin', status: 'approved', full_name: 'Chủ xưởng', phone: null })).toBe(
      false,
    )
  })
})
