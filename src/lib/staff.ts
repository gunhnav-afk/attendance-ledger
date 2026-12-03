import type { TbStaffRow } from './types'

// Tên hiển thị của nhân viên: họ tên → email → mã rút gọn
export function staffDisplayName(staff: Pick<TbStaffRow, 'full_name' | 'email'> | null | undefined, userId: string): string {
  return staff?.full_name || staff?.email || userId.slice(0, 8)
}
