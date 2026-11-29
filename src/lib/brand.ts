export const APP_BRAND = (import.meta.env.VITE_APP_NAME || 'Quản lý chấm công').trim()
export const APP_SUBTITLE = (import.meta.env.VITE_APP_SUBTITLE || 'Điểm danh QR & GPS').trim()
export const DEFAULT_MASTER_ADMIN_EMAIL = 'hungng28900@gmail.com'

const RETURN_URL_KEY = 'attendance-ledger.return-to'

export function getAppOrigin(): string {
  const configured = import.meta.env.VITE_APP_ORIGIN
  if (typeof configured === 'string' && configured.trim()) return configured.trim().replace(/\/+$/, '')
  if (typeof window !== 'undefined' && window.location.origin) return window.location.origin
  return 'https://attendance-ledger.vercel.app'
}

// Giữ nguyên đường dẫn có query (vd: /checkin?k=...) qua bước đăng nhập Google OAuth hoặc Email
export function savePendingReturnUrl(pathWithSearch: string): void {
  if (!pathWithSearch || pathWithSearch === '/' || pathWithSearch.startsWith('/login')) return
  try {
    window.sessionStorage.setItem(RETURN_URL_KEY, pathWithSearch)
  } catch {
    // Bỏ qua khi trình duyệt khoá sessionStorage
  }
}

export function consumePendingReturnUrl(): string | null {
  try {
    const saved = window.sessionStorage.getItem(RETURN_URL_KEY)
    if (!saved) return null
    window.sessionStorage.removeItem(RETURN_URL_KEY)
    return saved.startsWith('/') && !saved.startsWith('//') ? saved : null
  } catch {
    return null
  }
}
