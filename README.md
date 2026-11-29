# Attendance Ledger

Hệ thống quản lý chấm công QR định vị GPS, phân ca làm việc, nhân sự và theo dõi đơn hàng sản xuất.

## Tính năng chính

- **Quét QR chấm công tự động**: Xác thực GPS theo bán kính xưởng đã ghim trên bản đồ, tự động ghi nhận Vào ca / Tan ca.
- **Quản lý ca & Tăng ca**: Hỗ trợ nhiều ca làm việc riêng, gán ca mặc định theo nhân viên và cấu hình ca tăng ca.
- **Nhân sự & Phê duyệt**: Đăng ký Email / Google OAuth kèm xác thực Họ tên + SĐT, duyệt nhân viên, đổi vai trò/bộ phận.
- **Bảng công & Xuất Excel**: Tổng hợp ngày làm, số giờ, xuất file `.xlsx`.

## Phát triển & Build

```bash
yarn install
yarn dev
yarn tsc -b && yarn lint && yarn test && yarn build
```
