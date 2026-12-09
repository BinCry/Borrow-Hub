# Vòng đời đơn thuê RentLoop

## Chuyển trạng thái trong app

| Trạng thái hiện tại | Sự kiện | Trạng thái tiếp theo | Tác động |
| --- | --- | --- | --- |
| Chưa tạo đơn | Người thuê đã KYC gửi yêu cầu cho một thiết bị | `PENDING_OWNER` | Kiểm tra lịch trống. Yêu cầu chờ duyệt chưa giữ lịch. |
| `PENDING_OWNER` | Chủ máy chấp nhận | `AWAITING_PAYMENT` | Giữ lịch thanh toán, mặc định 30 phút kể từ lúc duyệt. |
| `PENDING_OWNER` | Chủ máy từ chối | `DECLINED` | Kết thúc yêu cầu. |
| `AWAITING_PAYMENT` | Hết thời hạn | `EXPIRED` | Giải phóng giữ chỗ khi kiểm tra thanh toán hoặc có yêu cầu đặt/duyệt mới cho cùng thiết bị. |
| `AWAITING_PAYMENT` | Thanh toán được xác nhận đúng hạn | `AWAITING_SIGNATURE` | Tạo hợp đồng điện tử và khoản chi trả cho chủ máy. |
| `AWAITING_SIGNATURE` | Hai bên ký | `CONFIRMED` | Hợp đồng có hiệu lực. |
| `CONFIRMED` | Chủ máy bắt đầu giao | `READY_FOR_HANDOVER` | Mở phiên bàn giao. |
| `READY_FOR_HANDOVER` | Người thuê xác nhận trực tiếp hoặc bằng QR | `ONGOING` | Ghi nhận đã giao. |
| `ONGOING` | Quá hạn, tác vụ nhắc hạn đánh dấu | `OVERDUE` | Giữ khả năng yêu cầu trả qua API. |
| `ONGOING` hoặc `OVERDUE` | Người thuê yêu cầu trả | `RETURN_PENDING` | Chủ máy có thể mở phiên nhận lại. |
| `RETURN_PENDING` | Người thuê xác nhận phiên trả | `COMPLETED` | Có thể duyệt chi trả nếu hết lý do chặn. |
| Đang xử lý đơn | Mở tranh chấp | `DISPUTED` | Lưu trạng thái trước tranh chấp và chặn khoản chi trả đang chờ. |
| `DISPUTED` | Tranh chấp kết thúc, phiên trả đã xác nhận | `COMPLETED` | Mở lại khoản chi trả đang chặn nếu hồ sơ hoàn tiền cho phép. |
| `DISPUTED` | Tranh chấp ở bước trả kết thúc trước khi xác nhận trả | `RETURN_PENDING` | Tiếp tục giao nhận. Khoản chi trả vẫn chờ xác nhận đã trả. |
| `DISPUTED` | Tranh chấp khác kết thúc | Trạng thái trước tranh chấp | Với hồ sơ cũ, suy ra từ phiên bàn giao, hợp đồng và thanh toán. |
| Trước khi giao | Người có quyền hủy theo chính sách | `CANCELLED` | Chỉ tạo hoàn tiền từ khoản đã thu, trong giới hạn số tiền còn có thể hoàn. |
| `EXPIRED` hoặc `CANCELLED` | Nhận chuyển khoản đã xác minh | Giữ trạng thái hiện tại | Tạo yêu cầu hoàn đủ số tiền đã nhận. Tài chính xác nhận khi đã chuyển tiền hoàn. |

Khi tạo hoặc duyệt đơn, API khóa hàng thiết bị để kiểm tra trùng lịch trong giao dịch. Khi xác nhận thanh toán hoặc hủy đơn, API khóa hàng đơn và thanh toán theo cùng thứ tự để tránh tạo khoản hoàn từ giao dịch chưa nhận.

## Quyết định cho bản demo

- Mỗi đơn chỉ thuê một thiết bị. Hiện một mức cọc của khách đã xác thực. Tính lại tiền thuê và phí sau khi chọn cách nhận, hiển thị cọc riêng. Ví dụ 479.000đ tiền thuê và phí, 6.000.000đ tiền cọc.
- RentLoop duyệt thay chủ máy cho thiết bị đã nằm ở cửa hàng. Chủ máy có 2 giờ để xác nhận thiết bị thuộc luồng tự giữ. Giao trễ thì lùi ngày trả tương ứng và giữ nguyên số ngày thuê.
- Khoảng định giá vắt qua 5 triệu đồng đi luồng kiểm định. Thiết bị đã nhận tại cửa hàng ở lại trong pilot nếu T0 định giá dưới ngưỡng. Chủ máy chỉnh giá trong ±20% giá gợi ý. Thu nhập ước tính theo 6 ngày thuê mỗi tháng. Khách phải xác nhận lại khi máy thay thế có giá hoặc cọc khác.
- Bỏ T3 khỏi kịch bản demo. Kiểm định viên thực hiện giao máy trong pilot. Ghi sai khác có sẵn để đối chiếu khi trả. Với sai khác nghiêm trọng, đổi máy hoặc hủy và hoàn 100%. Tem sai hoặc túi đã mở thì từ chối nhận, hủy và hoàn tiền. Thiết bị không có tem chỉ cần ảnh. Đính chính bằng sự kiện mới.
- Thời hạn phản hồi tranh chấp là 48 giờ kể từ lúc admin gửi hồ sơ. Kịch bản dùng hồ sơ dựng sẵn và thao tác **Đồng ý**. Chuẩn bị riêng luồng trả không sự cố F12.
- Một tài khoản có thể thuê và cho thuê. Vai trò kỹ thuật `PARTNER` hiển thị là **Kiểm định viên RentLoop**.
- F05 có bốn nhánh, câu 2 chọn một và các khoảng ngân sách tách rõ tại 600.000đ. Khi bỏ F05, hỏi mục đích thuê tại tóm tắt đơn để F16 có dữ liệu.
- Hoa hồng KOC chỉ ghi cho đơn hoàn tất đầu tiên của khách mới. So số điện thoại người đặt với chủ mã để chặn tự giới thiệu. Khách đã có đơn hoàn tất được ghi là khách quay lại. Tỷ lệ quay lại là số khách có ít nhất hai đơn hoàn tất chia cho số khách có ít nhất một đơn hoàn tất. Công suất 180 phút bằng 4 giờ nhân 75%.

Các quyết định demo cần được đối chiếu theo F01–F18 trên bản app dùng để quay. Chế độ thanh toán hiện có thể mô phỏng kết quả. Lệnh chuyển hoàn thực tế phụ thuộc tích hợp chiều chi của nhà cung cấp thanh toán.
