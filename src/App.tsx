import { Suspense, lazy, useState, type ReactNode } from 'react'
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { AppLayout } from './components/AppLayout'
import { BrandLogo } from './components/BrandLogo'
import { ErrorPage } from './components/ErrorPage'
import { isValidPhoneVN, needsWorkerProfileCompletion, normalizePhoneVN } from './lib/attendanceUtils'
import { useTbAuth } from './lib/auth'
import { APP_BRAND, savePendingReturnUrl } from './lib/brand'
import { errorMessage } from './lib/format'
import { useToast } from './lib/toast'
import type { TbProfile } from './lib/types'
import { useWorkshop } from './lib/workshop'
import { tbSupabase } from './lib/supabase'
import { LoginPage } from './pages/LoginPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { AuthProvider } from './providers/AuthProvider'
import { WorkshopProvider } from './providers/WorkshopContext'

const AccountPage = lazy(() => import('./pages/AccountPage').then((m) => ({ default: m.AccountPage })))
const CheckinPage = lazy(() => import('./pages/CheckinPage').then((m) => ({ default: m.CheckinPage })))
const QrSetupPage = lazy(() => import('./pages/QrSetupPage').then((m) => ({ default: m.QrSetupPage })))
const AttendanceAdminPage = lazy(() =>
  import('./pages/AttendanceAdminPage').then((m) => ({ default: m.AttendanceAdminPage })),
)
const OrdersPage = lazy(() => import('./pages/OrdersPage').then((m) => ({ default: m.OrdersPage })))
const WorkersPage = lazy(() => import('./pages/WorkersPage').then((m) => ({ default: m.WorkersPage })))

// Màn hình bắt buộc nhân viên nhập Họ tên + SĐT lần đầu trước khi được phép vào hệ thống
function CompleteProfileScreen({
  profile,
  onSaved,
  onSignOut,
}: {
  profile: TbProfile
  onSaved: () => void
  onSignOut: () => Promise<void>
}) {
  const toast = useToast()
  const [fullName, setFullName] = useState(profile.full_name ?? '')
  const [phone, setPhone] = useState(profile.phone ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const cleanName = fullName.trim()
    const cleanPhone = normalizePhoneVN(phone)

    if (!cleanName) {
      const msg = 'Vui lòng nhập đầy đủ Họ và tên để tiếp tục'
      toast.error(msg)
      return setError(msg)
    }
    if (!isValidPhoneVN(cleanPhone)) {
      const msg = 'Vui lòng nhập Số điện thoại hợp lệ (9–11 chữ số) để tiếp tục'
      toast.error(msg)
      return setError(msg)
    }

    setSaving(true)
    const { error: upErr } = await tbSupabase
      .from('profiles')
      .update({ full_name: cleanName, phone: cleanPhone })
      .eq('id', profile.id)
    setSaving(false)

    if (upErr) {
      const msg = errorMessage(upErr)
      toast.error(msg)
      return setError(msg)
    }

    toast.success('Đã lưu thông tin nhân viên')
    onSaved()
  }

  return (
    <main className="tb-login">
      <div className="card tb-login-card">
        <div className="tb-login-brand">
          <BrandLogo size={42} />
          <div>
            <h1>{APP_BRAND}</h1>
            <p>Bổ sung thông tin lần đầu</p>
          </div>
        </div>

        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Vui lòng nhập đầy đủ <strong>Họ và tên</strong> và <strong>Số điện thoại</strong> để hoàn tất đăng ký vào xưởng.
        </p>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="form" noValidate>
          <label>
            <span className="tb-field-label">Email</span>
            <input type="email" value={profile.email ?? ''} disabled />
          </label>
          <label>
            <span className="tb-field-label">Họ và tên *</span>
            <input
              type="text"
              placeholder="Nguyễn Văn A"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </label>
          <label>
            <span className="tb-field-label">Số điện thoại *</span>
            <input
              type="tel"
              inputMode="tel"
              placeholder="09xx xxx xxx"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <button type="submit" className="primary tb-big-btn" disabled={saving}>
            {saving ? 'Đang lưu…' : 'Lưu và tiếp tục'}
          </button>
        </form>

        <div style={{ textAlign: 'center' }}>
          <button type="button" className="tb-ghost" onClick={() => void onSignOut()}>
            Đăng xuất tài khoản khác
          </button>
        </div>
      </div>
    </main>
  )
}

function RequireAppAuth() {
  const { session, profile, loading, profileError, refreshProfile, signOut } = useTbAuth()
  const location = useLocation()

  if (loading) return <p className="center muted">Đang tải…</p>
  if (!session) {
    const fullTarget = location.pathname + location.search
    savePendingReturnUrl(fullTarget)
    if (location.pathname === '/' || location.pathname === '/checkin') {
      return <Navigate to="/login" state={{ from: fullTarget }} replace />
    }
    return (
      <div className="error-screen">
        <ErrorPage code={401} title="Bạn chưa đăng nhập" message={`Vui lòng đăng nhập vào ${APP_BRAND} để tiếp tục.`}>
          <Link to="/login" state={{ from: fullTarget }} className="button primary">
            Đăng nhập
          </Link>
        </ErrorPage>
      </div>
    )
  }

  if (profileError) {
    return (
      <div className="error-screen">
        <ErrorPage code={403} title="Không tải được hồ sơ nhân viên" message="Vui lòng thử tải lại.">
          <button type="button" className="primary" onClick={refreshProfile}>
            Tải lại
          </button>
        </ErrorPage>
      </div>
    )
  }

  if (profile && needsWorkerProfileCompletion(profile)) {
    return <CompleteProfileScreen key={profile.id} profile={profile} onSaved={refreshProfile} onSignOut={signOut} />
  }

  if (!profile || profile.status === 'pending') {
    return (
      <div className="error-screen">
        <ErrorPage
          code={403}
          title="Tài khoản đang chờ duyệt"
          message="Tài khoản của bạn đã được ghi nhận và đang chờ Quản lý phê duyệt."
        >
          <button type="button" onClick={() => signOut()}>
            Đăng xuất
          </button>
        </ErrorPage>
      </div>
    )
  }

  if (profile.status === 'rejected') {
    return (
      <div className="error-screen">
        <ErrorPage
          code={403}
          title="Tài khoản đã khoá"
          message="Tài khoản này hiện không còn quyền truy cập hệ thống chấm công."
        >
          <button type="button" onClick={() => signOut()}>
            Đăng xuất
          </button>
        </ErrorPage>
      </div>
    )
  }

  return <Outlet />
}

function WorkshopScope() {
  const { session } = useTbAuth()
  return (
    <WorkshopProvider key={session?.user.id}>
      <AppLayout />
    </WorkshopProvider>
  )
}

function HomeRedirect() {
  const { isManager, config } = useWorkshop()
  if (isManager) {
    const hasGps = config?.latitude != null && config?.longitude != null
    return <Navigate to={hasGps ? '/attendance' : '/qr-setup'} replace />
  }
  return <Navigate to="/checkin" replace />
}

function RequireManager({ children }: { children: ReactNode }) {
  const { isManager } = useWorkshop()
  if (!isManager) {
    return (
      <ErrorPage
        code={403}
        title="Trang chỉ dành cho Quản lý"
        message="Tài khoản nhân viên chỉ sử dụng chức năng Quét QR chấm công."
      />
    )
  }
  return children
}

export default function App() {
  return (
    <AuthProvider>
      <div className="tb-root">
        <Suspense fallback={<p className="center muted">Đang tải…</p>}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<RequireAppAuth />}>
              <Route element={<WorkshopScope />}>
                <Route index element={<HomeRedirect />} />
                <Route path="checkin" element={<CheckinPage />} />
                <Route
                  path="qr-setup"
                  element={
                    <RequireManager>
                      <QrSetupPage />
                    </RequireManager>
                  }
                />
                <Route
                  path="attendance/*"
                  element={
                    <RequireManager>
                      <AttendanceAdminPage />
                    </RequireManager>
                  }
                />
                <Route
                  path="orders"
                  element={
                    <RequireManager>
                      <OrdersPage />
                    </RequireManager>
                  }
                />
                <Route
                  path="workers"
                  element={
                    <RequireManager>
                      <WorkersPage />
                    </RequireManager>
                  }
                />
                <Route path="account" element={<AccountPage />} />
              </Route>
            </Route>
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </div>
    </AuthProvider>
  )
}
