# Điểm chất lượng lịch trình · Saigon Stories

Mở [Tạo chuyến](http://127.0.0.1:5173/#/plan). Tắt sở thích cá nhân nếu muốn lặp lại ca mẫu. Mở **Chất lượng lịch trình** ở trang lịch trình để xem điểm toàn chuyến, từng tiêu chí và gợi ý. Bấm **Tính lại đường đi** với lịch cũ hoặc vừa sửa thủ công.

## Cách chấm phiên bản 1

Backend chỉ tính sau khi tuyến cuối đã qua kiểm tra. Tổng là tổng năm điểm thành phần đã làm tròn. Điểm này dùng để giải thích và so sánh các lịch hợp lệ. Điểm không thay đổi thứ tự lựa chọn của bộ lập lịch.

| Tiêu chí | Tối đa | Công thức |
|---|---:|---|
| Hiệu quả quãng đường | 30 | 30 × tổng km tham chiếu chia cho tổng km tuyến cuối, tối đa 30. Nếu quãng đường bằng 0 thì được 30. |
| Sở thích | 20 | 20 × tỷ lệ nhóm sở thích có điểm phù hợp. Chụp ảnh xét cả cờ photoSpot. Nếu không đặt sở thích thì được 20. |
| Thời gian | 20 | 20 × trung bình tỷ lệ thời gian không phải chờ hoặc trễ của từng ngày. Tính cả chặng về và các hoạt động. Ngày trống nhận 0 cho ngày đó. |
| Ngân sách | 15 | Khi đủ giá, 10 điểm cơ bản và tối đa 5 điểm theo tỷ lệ dư từ 0 đến 10%. Lịch miễn phí với hạn mức 0đ được 15. Nếu cho phép thiếu giá và có khoản chưa biết thì chỉ được 5. |
| Đa dạng | 15 | 15 × tổng số loại hoạt động chính riêng biệt từng ngày chia cho tổng số hoạt động chính. Bỏ qua bữa ăn, cho phép lặp giữa các ngày. Chế độ theo chủ đề hoặc không có hoạt động chính được đủ điểm tiêu chí này. |

Mốc km dùng quy hoạch động trên ma trận có hướng và cùng tập điểm của từng ngày, có chặng kết thúc. Mỗi cạnh chọn khoảng cách nhỏ nhất trong các phương tiện được phép. Chặng buýt hoặc metro nhập tay chỉ là lựa chọn cho đúng hai đầu mút theo chiều đã nhập. Mốc bỏ qua giờ và điểm khóa nên có thể không khả thi. Mốc này dùng cùng ma trận đã tải, không cần thêm lần gọi OSRM.

Điểm 100 áp dụng cho các tiêu chí và dữ liệu đã nhập. Cần kiểm tra giá thực tế, chi phí chưa dự trù, giờ mở cửa và tình trạng giao thông trước chuyến đi. Khi một ràng buộc bắt buộc thất bại, hệ thống từ chối lịch và không gán điểm.

## Bốn ca vấn đáp

Dùng một lịch mới cho mỗi ca 1–3. Kết quả bên dưới ghi nhận ngày 15/12/2026 với prompt cố định, dịch vụ OSRM có thể thay đổi số đo.

```text
TP.HCM 1 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 25 km/chuyến. Ngân sách 1500000 đồng cả nhóm. Chỉ tham quan. Cà phê và xe buýt hai tầng, dự trù 100000 đồng cà phê mỗi người.
```

| Ca | Thao tác | Kết quả đối chiếu |
|---|---|---|
| 1 | Tạo và mở chi tiết điểm | 100/100. Năm tiêu chí lần lượt 30, 20, 20, 15 và 15. |
| 2 | Báo trễ 30 phút, xem trước, hủy rồi thử áp dụng | API chấm 97/100. Thời gian còn 17/20. Khi hủy, kỳ vọng lịch cũ vẫn 100. |
| 3 | Chi phí & chỗ ở → đặt ngân sách 500.000đ. Thử 499.999đ | Mức đầu được 95/100, ngân sách 10/15. Mức sau bị từ chối do vượt ngân sách. |
| 4 | Chạy test tối ưu với ma trận 3 điểm cố định | 7,5 km → 4 km. Hiệu quả quãng đường tăng 16/30 → 30/30. Tổng tăng 14 điểm. |

Kiểm tra thêm với nút **So sánh 3 phương án** trên mẫu hai ngày khác khu. Mỗi thẻ ghi điểm của riêng phương án đó. Khi đổi thứ tự điểm thủ công, web ẩn điểm cũ. Chọn **Tối ưu quãng đường** để xem điểm trước và sau nếu hai tuyến đều kiểm tra được.

## Chạy lại

Từ thư mục dự án, chạy lần lượt trong PowerShell.

```powershell
.\backend\.venv\Scripts\python.exe -m pytest backend/tests/test_trip_quality.py -v
Push-Location frontend
node --test tests/quality.test.js
npm.cmd run test:e2e -- quality.spec.js
Pop-Location
```

Các test trình duyệt dùng dữ liệu định tuyến thử. Điểm trả về ở `trip.planning.summary.quality`. Khi tối ưu, điểm trước thay đổi nằm ở `trip.planning.optimization.beforeScore`.
