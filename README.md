# Attendance Ledger

Hệ thống quản lý chấm công QR định vị GPS, phân ca làm việc, nhân sự và theo dõi đơn hàng sản xuất.

## Tính năng chính

- **Quét QR chấm công tự động**: Xác thực GPS theo bán kính xưởng đã ghim trên bản đồ, tự động ghi nhận Vào ca / Tan ca.
- **Quản lý ca & Tăng ca**: Hỗ trợ nhiều ca làm việc riêng, gán ca mặc định theo nhân viên và cấu hình ca tăng ca.
- **Nhân sự & Phê duyệt**: Đăng ký Email / Google OAuth kèm xác thực Họ tên + SĐT, duyệt nhân viên, đổi vai trò/bộ phận.
- **Bảng công & Xuất Excel**: Tổng hợp ngày làm, số giờ, xuất file `.xlsx`.

## Giờ công tổ May

Thợ may dùng ca mặc định được tính giờ chính từ 08:00 đến 17:00, nghỉ trưa 11:30–12:30. Hai khoảng tăng ca là 17:00–17:30 và 18:00–21:00. Công được tính theo thời gian có mặt trong từng khoảng, đến phút hiển thị trên bảng công. Quét ra lúc 21:00 sau khi vào ca lúc 08:00 ghi 8 giờ chính và 3 giờ 30 phút tăng ca.

Khi quản lý cấp lượt tăng ca riêng, giờ tăng ca tính theo thời gian thực tế của lượt đó và trừ phần trùng giờ ăn tối. Khi sửa công, để trống số phút tăng ca để tính tự động, hoặc nhập số phút để chốt thủ công. Quy tắc áp dụng khi chốt hoặc sửa công sau triển khai. Các bản ghi đã chốt giữ số liệu đang lưu cho đến khi quản lý chỉnh sửa.

## Phát triển & Build

```bash
yarn install
yarn dev
yarn tsc -b && yarn lint && yarn test && yarn build
```

## Giữ Supabase hoạt động

Supabase Cron chạy job `attendance-supabase-keepalive` lúc 00:17, 08:17 và 16:17 theo giờ Việt Nam. Mỗi lần chạy gọi RPC `attendance_keepalive` qua Data API bằng khóa publishable. RPC chỉ thực hiện truy vấn đọc và trả về `true`.

1. Khi cài đặt trên project mới, áp dụng migration tạo RPC `attendance_keepalive`.
2. Thay URL và khóa publishable trong `supabase/operations/schedule-keepalive.sql`, rồi chạy script trong SQL Editor của cùng project. Script đăng ký hoặc cập nhật job theo tên.
3. Kiểm tra **Integrations → Cron** để xem lịch sử chạy. Trong SQL Editor, bảng `net._http_response` lưu mã HTTP của các truy vấn đã gửi gần đây. HTTP `200` và nội dung `true` xác nhận Data API đã trả lời.

Supabase có thể pause project Free khi hoạt động thấp. Cron giúp duy trì hoạt động và gói trả phí loại trừ việc pause do không hoạt động. Nếu project đã bị pause, dùng **Resume project** trên Supabase Dashboard. [Tài liệu về tạm dừng](https://supabase.com/docs/guides/platform/free-project-pausing) và [tài liệu Supabase Cron](https://supabase.com/docs/guides/cron)

## Khởi tạo chủ xưởng trên database mới

Tài khoản đăng ký luôn ở trạng thái chờ duyệt. Sau khi xác minh tài khoản chủ xưởng trong **Authentication → Users**, chạy lệnh sau trong SQL Editor với UUID đã xác minh. Migration giữ nguyên vai trò của các tài khoản hiện có.

```sql
update public.profiles
set role = 'super_admin', status = 'approved', department = 'Quản lý'
where id = '<UUID tài khoản chủ xưởng>'::uuid;
```
