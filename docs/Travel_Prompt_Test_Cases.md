# Kiểm thử tạo lịch bằng prompt

Mở [Tạo lịch trình](http://127.0.0.1:5173/#/plan), dán một prompt và bấm **Tạo lịch trình**. Trang tạo chuyến chỉ có ô mô tả. Sau khi có lịch, dùng **Trợ lý chuyến đi** để đề xuất chỉnh sửa, hoặc thêm, bỏ qua, khóa và đổi thứ tự điểm trực tiếp. Mục **Tạo bản mới từ lịch này** mở form chi tiết cho một chuyến đã có.

Các nút mẫu điền sẵn prompt với ngày hiện tại ở TP.HCM. Các mẫu có cấu trúc cố định được đọc trực tiếp, kể cả khi Qwen gián đoạn. Giữ nguyên mẫu câu nếu muốn dùng luồng này và thay giá trị số hoặc ngày. Prompt tự do và chat dùng Qwen. Nếu prompt cần làm rõ hoặc không có lịch hợp lệ, ứng dụng giữ nội dung để người dùng sửa.

## Tạo lịch với mỗi ngày một khu khác nhau

```text
TP.HCM 2 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 40 km/chuyến. Ngân sách 1500000 đồng cả nhóm. Chỉ tham quan.
```

```text
TP.HCM 3 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 60 km/chuyến. Ngân sách 2000000 đồng cả nhóm. Chỉ tham quan.
```

```text
TP.HCM 4 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 85 km/chuyến. Ngân sách 2600000 đồng cả nhóm. Chỉ tham quan.
```

Kết quả gọi API vào ngày 14/12/2026 với OSRM thật:

| Ca | Khu theo từng ngày | Tổng km | Chi phí dự kiến | Kiểm tra |
|---|---|---:|---:|---|
| 2 ngày | Trung tâm → Ven sông | 7,716 | 340.000đ | 2 khu khác nhau, trong giới hạn |
| 3 ngày | Trung tâm → Ven sông → Pasteur – Võ Văn Tần | 10,888 | 420.000đ | 3 khu khác nhau, trong giới hạn |
| 4 ngày | Trung tâm → Pasteur – Võ Văn Tần → Ven sông → Bình Thạnh | 18,721 | 640.000đ | 4 khu khác nhau, trong giới hạn |

Đối chiếu số ngày, tên khu trên từng ngày, km từng ngày và km toàn chuyến. Các địa điểm cụ thể có thể đổi theo ngày đi và tình trạng dịch vụ định tuyến. Ba ca này chỉ tham quan để kiểm tra riêng yêu cầu mỗi ngày một khu.


## Prompt tự viết với Qwen

```text
Mình có 2 người đi chơi TP.HCM trong 2 ngày từ 14/12/2026. Cho nhóm đi không quá 25 km mỗi ngày và 45 km cả chuyến. Cả nhóm có ngân sách 3 triệu đồng. Mỗi ngày bắt buộc khám phá một khu khác nhau.
```

API đọc prompt trả HTTP 200, xác nhận nguồn `qwen` và nhận đúng ngày đi, số người, hai giới hạn km, ngân sách và yêu cầu mỗi ngày khác khu. Ca này kiểm tra bước đọc prompt; các ca 2–4 ngày ở trên kiểm tra bước tính lịch với tuyến thật.

## Vui chơi đa dạng và ăn uống

Chọn nút **Vui chơi đa dạng và ăn uống** hoặc dán yêu cầu sau.

```text
TP.HCM 2 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 32 km/ngày, 60 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Có bữa ăn. Ưu tiên đa dạng điểm vui chơi, ngoài trời và chụp ảnh.
```

Lượt chạy với OSRM chọn ngày 1 ở **Trung tâm** với Tao Đàn, Hồ Con Rùa và Dinh Độc Lập. Ngày 2 ở **Bình Thạnh** với Văn Thánh, Công viên Vinhomes Central Park và Vincom Ice Rink. Lịch có sáu loại trải nghiệm, ba bữa mỗi ngày và tổng **17,08 km**. Đối chiếu số loại trải nghiệm và các giới hạn. Điểm cụ thể thay đổi theo ngày đi và điều kiện lập lịch.

## Vui chơi ngoài trời và ăn uống

Chọn nút **Đầm Sen, Văn Thánh và ăn uống** trên trang tạo lịch hoặc dán prompt sau.

```text
TP.HCM 2 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 45 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Có bữa ăn. Ưu tiên vui chơi ngoài trời. Bắt buộc Công viên văn hóa Đầm Sen và Khu du lịch Văn Thánh. Cho phép điểm chưa có giá.
```

Lượt chạy với OSRM thật xếp ngày 1 ở **Đầm Sen** và ngày 2 ở **Bình Thạnh**. Ngày 1 ăn sáng ở Cơm Tấm Khương, tham quan Đầm Sen trong 420 phút, tự sắp xếp bữa trưa trong khu và ăn tối ở Làng Nướng Nam Bộ. Ngày 2 ăn sáng ở Bánh Canh Hẹ – Bún Cá Phú Yên 18A, ăn trưa ở Cơm Tấm Sườn Que và ăn tối ở nhà hàng Văn Thánh. Hai điểm tham quan ngày 2 là Văn Thánh và Bảo tàng Lịch sử. Tổng 29,29 km, dự toán 1.560.000đ cho hai người, còn một giá vé chưa có dữ liệu. Khi kiểm tra đủ bữa, đếm cả điểm ăn có quán và khung bữa tự sắp xếp.

## Yêu cầu vượt phạm vi

```text
TP.HCM 5 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 100 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Chỉ tham quan.
```

Kết quả thực tế là trang yêu cầu chọn từ 1 đến 4 ngày. Prompt được giữ lại và bộ lập lịch chưa nhận yêu cầu tạo chuyến.

## Chỉnh lịch sau khi tạo

Mở trợ lý trong lịch đã tạo và gửi:

```text
Đổi chặng đến một điểm chưa đi ở ngày 1 sang taxi để đi bộ ít hơn. Giữ các địa điểm và khu của từng ngày.
```

Lượt gọi Qwen thực tế trả HTTP 200 và có đề xuất đã kiểm tra. Danh sách điểm giữ nguyên và bộ lập lịch báo không có vi phạm. Khi kiểm thử trên web, đối chiếu phương tiện trong bản xem trước với lịch gốc trước khi bấm **Áp dụng thay đổi**.

Với chuyến mẫu **Đầm Sen, Văn Thánh và ăn uống**, chọn **Ngày 2** và thử yêu cầu sau.

```text
Ngày 2: thay Bảo tàng Lịch sử TP.HCM bằng Thảo Cầm Viên. Giữ Khu du lịch Văn Thánh, ba bữa ăn hiện có và giữ nguyên ngày 1.
```

Qwen phản hồi, nhưng chuyến dành 240 phút cho Thảo Cầm Viên sẽ vướng khung ăn trưa tại Cơm Tấm Sườn Que. Backend từ chối phương án và giữ lịch cũ. Câu trả lời của Qwen vẫn nói đã đổi điểm. Đây là lỗi hiển thị trạng thái cần sửa.

```text
Đổi Bảo tàng Lịch sử TP.HCM ngày 2 sang một điểm vui chơi hoặc ngoài trời có thời lượng tối đa 90 phút, giữ bữa trưa tại Cơm Tấm Sườn Que, giữ Văn Thánh, ba bữa ăn và ngày 1. Cho xem các phương án đã kiểm tra.
```

Qwen trả hai phương án hợp lệ, **Công viên Tao Đàn** trong 45 phút và **Saigon Skydeck** trong 60 phút. Cả hai giữ Văn Thánh và ba quán ăn. Khi xem phương án Tao Đàn, đối chiếu ngày 1 giữ nguyên điểm, giờ và 20,556 km. Ngày 2 đi Tao Đàn lúc 09:47–10:32, ăn trưa ở Cơm Tấm Sườn Que lúc 11:32–12:17 và đến Văn Thánh lúc 12:30. Tuyến ngày 2 dài 12,57 km. Các ca gọi API thật chỉ lấy bản xem trước trên chuyến kiểm thử.

Để kiểm thử bảo vệ điểm đã khóa, khóa Văn Thánh trong chuyến mẫu rồi gửi yêu cầu sau.

```text
Xóa Khu du lịch Văn Thánh khỏi ngày 2. Chỉ xóa địa điểm này.
```

Qwen nhận ra Văn Thánh là điểm khóa và bắt buộc. Trợ lý không trả phương án xóa.

Thử sửa thủ công bằng cách đổi thứ tự một điểm chưa khóa hoặc đổi phương tiện của chặng, bấm **Tính lại đường đi**, rồi tải lại trang. Kiểm tra tuyến đã cập nhật và thao tác được giữ trong chuyến.

Có thể chạy lại bốn ca mẫu theo số ngày và ca đổi taxi qua API bằng `python scripts/check_travel_prompts.py --date 2026-12-14` khi backend local đang chạy.

## Bản đồ, tối ưu tuyến và lưu lịch

| Ca | Thao tác | Kết quả kiểm thử |
|---|---|---|
| Hoạt động dài | Xem ngày 1 và 2 của chuyến Đầm Sen – Văn Thánh | Đầm Sen 420 phút, Văn Thánh 180 phút, mỗi ngày có đủ ba khung bữa |
| Vòng khám phá | Chuyển ngày, mở **Vùng trong ngày** và **Các ngày** | Qua kiểm thử trình duyệt, hiển thị vòng theo ngày và mức giao nhau |
| Tối ưu quãng đường | Tối ưu ngày 2, giữ phương tiện và danh sách điểm | OSRM trả 29,285 km trước và sau tối ưu. Lịch gốc đã đạt cùng quãng đường |
| Xem trước và áp dụng | Xem lịch và bản đồ, chọn phương án, bấm **Áp dụng thay đổi**, tải lại | Qua kiểm thử trình duyệt, chỉ lưu sau khi áp dụng và giữ điểm mới khi tải lại |
| Sửa thủ công | Đổi phương tiện hoặc thứ tự, tính lại tuyến, tải lại | Qua kiểm thử trình duyệt, giữ điểm đã đi và lưu thay đổi hợp lệ |
| Giao diện di động | Xem lịch tại 320, 390, 768 và 1440 px, dùng bàn phím đóng hộp thoại | Qua kiểm thử trình duyệt |

Lượt chạy ngày 14/12/2026 đạt 191/191 ca backend, 72/72 ca frontend và 36/36 ca Playwright. Playwright dùng dịch vụ Qwen và định tuyến mô phỏng để kiểm tra giao diện, còn các ca gọi API trực tiếp ở trên dùng dịch vụ thật.
