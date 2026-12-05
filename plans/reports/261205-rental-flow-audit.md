---
title: "Rà soát luồng thuê RentLoop"
date: "2026-12-05"
baseline: "b3fa02a"
---

# Rà soát luồng thuê RentLoop

Luồng chính chạy được trên PostgreSQL khi schema khớp với Prisma. Trên một cơ sở dữ liệu mới chỉ áp dụng 11 migration trong repo, API đặt thuê trả HTTP 500. Hai nhánh xử lý tiền cũng cho kết quả sai trong kiểm tra tích hợp. Đây là những lỗi cần xử lý trước khi triển khai mới hoặc nhận tiền thật.

## Phát hiện theo mức ưu tiên

| Mức | Phát hiện | Kết quả cần đạt |
| --- | --- | --- |
| P0 | Sau khi chạy đủ migration hiện có, `POST /rentals` lỗi vì thiếu bảng `asset_passports`. Đối chiếu Prisma còn thấy enum `RoleName` thiếu `PARTNER`. [Deploy production](../../docker-compose.production.yml#L64) · [Truy vấn đơn thuê](../../apps/api/src/rentals/rentals.service.ts#L2347) | Bổ sung migration tiến về phía trước. Chạy `migrate deploy` trên PostgreSQL trắng và đặt thuê thành công. |
| P1 | Hủy đơn sau khi mở màn thanh toán nhưng chưa chuyển tiền đổi payment từ `PENDING` thành `REFUNDED` và tạo refund `COMPLETED`. [Xử lý hủy đơn](../../apps/api/src/rentals/rentals.service.ts#L554) | Tính hoàn tiền trên số tiền thực nhận và ghi hoàn tất khi đã xác nhận hoàn tiền. |
| P1 | Sau lần chuyển sai số tiền, lần chuyển đúng bị bỏ qua và đơn vẫn `AWAITING_PAYMENT`. Nhánh đối soát ghi đè mã dùng để tìm payment intent. [Tra cứu giao dịch](../../apps/api/src/payment/payment.service.ts#L79) · [Lưu giao dịch cần đối soát](../../apps/api/src/payment/payment.service.ts#L177) | Giữ định danh payment intent ổn định, lưu riêng giao dịch ngân hàng và kiểm tra cả luồng chuyển lại đúng lẫn webhook lặp. |
| P1 | Admin chuyển tranh chấp sang `RESOLVED` trước khi xác nhận trả, nhưng đơn vẫn `DISPUTED` và chi trả vẫn `BLOCKED`. Màn hình chỉ mở bước hoàn trả ở `RETURN_PENDING`. [Kết luận tranh chấp](../../apps/api/src/disputes/disputes.service.ts#L1063) · [Chi tiết đơn](../../apps/mobile/src/app/rental/%5Bid%5D.tsx#L300) | Chuyển đơn sang trạng thái phù hợp với kết luận, cho phép tiếp tục trả tài sản hoặc kết thúc giao dịch theo kết quả xử lý. |
| P1 | Trên web, chấp nhận, từ chối và hủy đơn dựa vào callback của `Alert.alert`. Phiên bản React Native Web trong repo không gọi callback đó. [Hành động trên chi tiết đơn](../../apps/mobile/src/app/rental/%5Bid%5D.tsx#L153) | Cung cấp hộp thoại xác nhận trên web và kiểm tra mỗi thao tác gọi đúng API. |
| P1 | Ảnh bằng chứng tranh chấp dùng API upload ảnh bài đăng và được lưu với `isPublic: true`. [Upload bằng chứng](../../apps/mobile/src/app/rental/%5Bid%5D/dispute.tsx#L56) · [Storage](../../apps/api/src/storage/storage.service.ts#L24) | Lưu bằng chứng ở chế độ riêng tư, kiểm tra quyền theo tranh chấp trước khi cấp quyền xem và giữ khả năng đọc ảnh phục vụ xét duyệt. |
| P2 | Luồng nhắc hạn và đánh dấu `OVERDUE` chỉ được nối qua endpoint admin trong repo. API cho người thuê yêu cầu trả ở `OVERDUE`, còn app chỉ hiện nút ở `ONGOING`. Đơn chờ thanh toán hết hạn có thể chặn lượt đặt mới cho đến khi một luồng khác đổi trạng thái. [Job nhắc hạn](../../apps/api/src/notifications/notifications.controller.ts#L40) · [Kiểm tra trùng lịch](../../apps/api/src/rentals/rentals.service.ts#L130) · [Nút trả tài sản](../../apps/mobile/src/app/rental/%5Bid%5D.tsx#L300) | Xử lý đơn hết hạn và quá hạn theo lịch, giải phóng lượt giữ chỗ hết hạn và cho phép người thuê bắt đầu trả khi quá hạn. |
| P2 | API tạo đánh giá hoạt động, nhưng app thiếu điểm vào để hai bên gửi đánh giá. Khi bấm thông báo tranh chấp, app chỉ đánh dấu đã đọc. [API đánh giá](../../apps/api/src/reviews/reviews.controller.ts#L13) · [Màn thông báo](../../apps/mobile/src/app/notifications.tsx#L54) | Thêm hành động đánh giá sau hoàn tất và mở đúng tranh chấp khi bấm thông báo. |

## Kết quả xác minh

- PostgreSQL trắng áp dụng đủ 11 migration. Đăng ký, đăng nhập, refresh, tải ảnh và duyệt KYC, đăng và duyệt tin chạy được qua HTTP trước khi đặt thuê gặp lỗi thiếu bảng.
- Cơ sở dữ liệu thử nghiệm thứ hai được đồng bộ schema để kiểm tra tiếp. Đặt thuê, duyệt đơn, nhận webhook SePay mô phỏng, tải PDF, ký hai bên, giao và trả bằng QR qua API, ghi nhận chi trả, đánh giá, chat và đánh dấu thông báo đã đọc đều chạy được. Lượt kiểm tra này cũng xác nhận ba lỗi về hủy đơn, đối soát và đóng tranh chấp trong bảng trên.
- Test hiện có pass toàn bộ, gồm 140 API unit, 15 API HTTP e2e và 62 mobile. Hai bộ HTTP e2e sẵn có dùng persistence giả lập, còn lượt kiểm tra bổ sung dùng PostgreSQL thật.
- API build, API ESLint, mobile TypeScript và Expo web export đều pass. Mobile ESLint báo 2 lỗi ở màn tin nhắn và danh sách tranh chấp admin, cùng 9 cảnh báo.
- Chuyển khoản thật, camera trên thiết bị và gọi Gemini thật nằm ngoài phạm vi xác minh thực tế của lượt chạy này.
