// Kiểu dữ liệu cơ sở dữ liệu độc lập 100% của Thiên Bảo Clothes (project zfawfaqqvfqzydnhrhkq)

export type TbRole = 'super_admin' | 'manager' | 'staff'
export type TbStatus = 'pending' | 'approved' | 'rejected'
export const DEPARTMENTS = ['Cắt', 'May', 'Ủi', 'Đóng gói', 'Phụ xưởng', 'Quản lý'] as const
export type TbDepartment = (typeof DEPARTMENTS)[number]

// Thứ tự khâu sản xuất; khớp check constraint production_orders_status_check
export const ORDER_STATUSES = ['pending', 'cutting', 'cut', 'sewing', 'finishing', 'completed', 'cancelled'] as const
export type TbOrderStatus = (typeof ORDER_STATUSES)[number]

export type TbShiftBreak = {
  start: string
  end: string
}

export type TbWorkshopShift = {
  id: string
  name: string
  start_time: string
  end_time: string
  break_start: string | null
  break_end: string | null
  breaks?: TbShiftBreak[] | null
  is_default: boolean
  created_at: string
}

export type TbProfile = {
  id: string
  email: string | null
  full_name: string | null
  role: TbRole
  status: TbStatus
  worker_code: string | null
  department: TbDepartment
  shift_id: string | null
  phone: string | null
  note: string | null
  created_at: string
}

export type TbWorkshopSettings = {
  id: number
  qr_token: string
  workshop_address: string | null
  latitude: number | null
  longitude: number | null
  allowed_radius_m: number
  max_gps_accuracy_m: number
  shift_start: string
  shift_end: string
  break_start: string
  break_end: string
  updated_at: string
}

export type TbPublicConfig = {
  workshop_address: string | null
  latitude: number | null
  longitude: number | null
  allowed_radius_m: number
  max_gps_accuracy_m: number
  shift_id: string | null
  shift_name: string | null
  shift_start: string
  shift_end: string
  break_start: string | null
  break_end: string | null
  is_manager: boolean
} | null

export type TbAttendanceLog = {
  id: string
  user_id: string
  work_date: string
  check_in_at: string
  check_out_at: string | null
  check_in_lat: number | null
  check_in_lng: number | null
  check_in_distance_m: number | null
  check_out_lat: number | null
  check_out_lng: number | null
  check_out_distance_m: number | null
  worked_minutes: number
  overtime_minutes: number
  shift_id: string | null
  shift_name: string | null
  source: 'qr_gps' | 'manual'
  note: string | null
  adjusted_by: string | null
  grant_id?: string | null
  is_overtime?: boolean
  sewing_standard?: boolean | null
  overtime_override_minutes?: number | null
  left_early?: boolean
  created_at: string
}

export type TbAttendanceGrant = {
  id: string
  user_id: string
  work_date: string
  kind: 'overtime' | 'shift'
  shift_id: string | null
  note: string | null
  granted_by: string | null
  used_attendance_id: string | null
  created_at: string
}

export type TbAttendanceToday =
  | { state: 'none' }
  | {
      state: 'in_shift'
      check_in_at: string
      shift_name: string | null
      shift_end: string | null
      shift_end_at: string | null
      is_overtime: boolean
    }
  | {
      state: 'completed'
      check_in_at: string
      check_out_at: string | null
      shift_name: string | null
      grant_kind: 'overtime' | 'shift' | null
      grant_shift_name: string | null
    }

export type TbOrderVariant = {
  color: string
  sizes: Record<string, number>
}

export type TbProductionOrder = {
  id: string
  order_code: string
  style_name: string
  customer_name: string | null
  planned_qty: number
  completed_qty: number
  variants?: TbOrderVariant[] | null
  status: TbOrderStatus
  received_date: string
  due_date: string | null
  note: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type TbStaffRow = {
  user_id: string
  email: string
  full_name: string | null
  role: TbRole
  status: TbStatus
  worker_code: string | null
  department: TbDepartment
  shift_id: string | null
  shift_name: string | null
  phone: string | null
  note: string | null
  last_sign_in_at: string | null
}

export type TbQrAttendanceResult = {
  id?: string
  attendance_id?: string
  action: 'check_in' | 'check_out' | 'already_in' | 'confirm_early' | 'completed'
  timestamp: string | null
  distance_m?: number
  worked_minutes?: number
  overtime_minutes?: number
  is_overtime?: boolean
  left_early?: boolean
  shift_name?: string | null
  shift_end?: string | null
  check_in_at?: string | null
}

export type ThienBaoDatabase = {
  public: {
    Tables: {
      profiles: {
        Row: TbProfile
        Insert: never
        Update: { full_name?: string | null; phone?: string | null }
        Relationships: []
      }
      workshop_settings: {
        Row: TbWorkshopSettings
        Insert: Partial<TbWorkshopSettings> & { id?: number }
        Update: Partial<TbWorkshopSettings>
        Relationships: []
      }
      workshop_shifts: {
        Row: TbWorkshopShift
        Insert: {
          name: string
          start_time: string
          end_time: string
          break_start?: string | null
          break_end?: string | null
          breaks?: TbShiftBreak[]
          is_default?: boolean
        }
        Update: {
          name?: string
          start_time?: string
          end_time?: string
          break_start?: string | null
          break_end?: string | null
          breaks?: TbShiftBreak[]
          is_default?: boolean
        }
        Relationships: []
      }
      attendance_logs: {
        Row: TbAttendanceLog
        Insert: never
        Update: never
        Relationships: []
      }
      attendance_grants: {
        Row: TbAttendanceGrant
        Insert: never
        Update: never
        Relationships: []
      }
      production_orders: {
        Row: TbProductionOrder
        Insert: {
          order_code: string
          style_name: string
          customer_name?: string | null
          planned_qty: number
          completed_qty?: number
          variants?: TbOrderVariant[]
          status?: TbOrderStatus
          received_date?: string
          due_date?: string | null
          note?: string | null
        }
        Update: Partial<Omit<TbProductionOrder, 'id' | 'created_at'>>
        Relationships: []
      }
    }
    Views: Record<never, never>
    Functions: {
      is_super_admin: { Args: Record<never, never>; Returns: boolean }
      is_manager: { Args: Record<never, never>; Returns: boolean }
      is_approved_member: { Args: Record<never, never>; Returns: boolean }
      get_workshop_public_config: { Args: Record<never, never>; Returns: TbPublicConfig }
      rotate_workshop_qr: { Args: Record<never, never>; Returns: string }
      save_workshop_settings: {
        Args: {
          p_address: string
          p_latitude: number
          p_longitude: number
          p_radius: number
          p_shift_start: string
          p_shift_end: string
          p_break_start: string | null
          p_break_end: string | null
        }
        Returns: TbWorkshopSettings
      }
      submit_qr_attendance: {
        Args: {
          p_qr_token: string
          p_lat: number
          p_lng: number
          p_accuracy_m?: number | null
          p_confirm_early?: boolean
          p_expected_attendance_id?: string
          p_shift_id?: string | null
        }
        Returns: TbQrAttendanceResult
      }
      get_my_attendance_today: { Args: Record<never, never>; Returns: TbAttendanceToday }
      workshop_grant_attendance: {
        Args: {
          p_user_id: string
          p_work_date: string
          p_kind: 'overtime' | 'shift'
          p_shift_id?: string | null
          p_note?: string | null
        }
        Returns: string
      }
      workshop_revoke_attendance_grant: { Args: { p_grant_id: string }; Returns: undefined }
      admin_upsert_attendance: {
        Args: {
          p_attendance_id: string | null
          p_user_id: string
          p_work_date: string
          p_check_in_at: string
          p_check_out_at: string | null
          p_note: string | null
          p_shift_id?: string | null
          p_overtime_minutes?: number | null
        }
        Returns: string
      }
      admin_delete_attendance: { Args: { p_attendance_id: string }; Returns: undefined }
      workshop_list_staff: { Args: Record<never, never>; Returns: TbStaffRow[] }
      workshop_approve_user: {
        Args: {
          p_user_id: string
          p_role?: TbRole
          p_department?: TbDepartment
          p_worker_code?: string | null
          p_phone?: string | null
          p_shift_id?: string | null
        }
        Returns: undefined
      }
      workshop_reject_user: { Args: { p_user_id: string }; Returns: undefined }
      workshop_update_worker: {
        Args: {
          p_user_id: string
          p_full_name: string | null
          p_role: TbRole
          p_worker_code: string | null
          p_department: TbDepartment
          p_phone: string | null
          p_note: string | null
          p_shift_id?: string | null
        }
        Returns: undefined
      }
      workshop_set_default_shift: { Args: { p_shift_id: string }; Returns: undefined }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
