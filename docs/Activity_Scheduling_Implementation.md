# Hoạt động nửa ngày/cả ngày — mốc dataset và xếp thời gian

Cập nhật 10/12/2026. Mốc này bổ sung dữ liệu hoạt động, thời lượng, khung giờ và khoảng nghỉ bên trong. Chưa triển khai tự chọn đủ ba bữa/ngày, phân vùng khác nhau giữa các ngày, chấm điểm đa dạng trải nghiệm hoặc chat đổi thời lượng/cả cụm.

## Dữ liệu

- `data/hcm-activities.v1.json`: 40 hồ sơ cùng ID và phiên bản với catalog nguồn. API `/api/v1/places` và `/places/{id}` trả thêm `activity`. `/travel/planning-catalog` trả hồ sơ và `activityVersion`.
- `kind`: visit, meal, rest, experience, stay; `experienceTypes` kế thừa category/tags. Đây là nền dữ liệu cho bước phân loại, chưa phải thuật toán cân bằng trải nghiệm.
- `duration`: min/suggested/max, classification, status. Lưu trú không có thời lượng tham quan. Quy ước hiện tại: dưới 180 phút ghé ngắn, 180–359 phút nửa ngày, từ 360 phút cả ngày. Đây là quy ước lập lịch, không phải giờ mở cửa của cơ sở.
- Các khoảng/range là **gợi ý biên tập**, không sửa giờ, giá, tọa độ, thời lượng nguồn hay nâng trạng thái xác minh. Ví dụ Thảo Cầm Viên gợi ý 240 phút (cho phép 180–480); Suối Tiên và Đầm Sen văn hóa gợi ý 420 phút (360–540). Vietopia có hồ sơ hoạt động nhưng vẫn thiếu dữ liệu giờ để lập lịch.
- `breakPolicy`: gợi ý nghỉ ăn/nghỉ chân trong hoạt động dài. `priceIncluded:false`; không phải xác nhận có nhà hàng, đặt bữa, quyền ra/vào lại hoặc vé bao gồm ăn uống.
- Tái tạo offline: `backend/.venv/Scripts/python.exe scripts/build_travel_activities.py`. Không gọi mạng, không sửa catalog nguồn. Khi đổi ID/version catalog phải đối chiếu và tạo lại hồ sơ; dữ liệu sai bị từ chối rõ ràng.

## Quy tắc xếp lịch

1. Tất cả generate/validate/regroup/optimize dùng chung thời lượng hiệu lực và khung giờ.
2. `activityPreferences` là danh sách tối đa 8 điểm. Mỗi điểm phải thuộc `requiredPlaceIds`, không trùng ID. Chỉ nhận thời lượng nguyên trong range hồ sơ; không tự cắt ngắn để vừa lịch.
3. `timeWindow` giới hạn **toàn bộ hoạt động**, giao với một khoảng mở cửa liên tục. Chưa hỗ trợ tạm dừng qua giờ đóng cửa và quay lại cơ sở.
4. Hoạt động cả ngày là điểm visit/experience duy nhất của ngày. Có thể có meal/rest bên ngoài trước/sau nếu hợp lệ; không bắt buộc tự thêm bữa ăn. Hai hoạt động cả ngày cần ngày riêng. Điểm khóa và điểm bắt buộc vẫn được bảo vệ.
5. Ăn/nghỉ nội bộ nằm trong tổng thời lượng, không tạo route node và không cộng giờ/km/giá thêm. Nửa ngày có nghỉ nếu profile hỗ trợ; cả ngày có khoảng nghỉ ăn và nghỉ chân. Đây là mốc tương đối trong hoạt động, chưa phải đảm bảo giờ ăn trưa/tối mong muốn.
6. Tính cả thời gian đi/về, chờ mở cửa/taxi, giờ nhận khách cuối, km và chi phí đã biết. Tuyến cuối được kiểm tra lại; lỗi giữ lịch cũ.
7. Giữ giới hạn tìm kiếm hiện có: tạo 1–3 ngày, tối đa 4 địa điểm ngoài/ngày; optimize tối đa 8/ngày; validate tối đa 20 cả chuyến. Khoảng nghỉ nội bộ không chiếm thêm một địa điểm. Chưa mở rộng số điểm để tự ghép ba bữa và lịch tối.
8. Metadata duration/class/kind/internalBlocks và tổng activityMinutes/internalBreakMinutes/waitingMinutes/totalMinutes chỉ là kết quả backend, không nhận cache frontend làm bằng chứng.

## API mẫu

POST `http://127.0.0.1:8000/api/v1/travel/plans`:

```json
{
  "name": "Một ngày Suối Tiên",
  "startDate": "2026-12-14",
  "dayCount": 1,
  "startTime": "08:00",
  "endTime": "20:00",
  "dailyKm": 100,
  "totalKm": 100,
  "clusterRadiusKm": 3,
  "budget": 1500000,
  "travelers": 2,
  "origin": {"name": "Nơi ở", "lat": 10.7758, "lng": 106.7004},
  "modes": ["driving"],
  "allowUnknownPrices": true,
  "requiredPlaceIds": ["suoi-tien"],
  "activityPreferences": [{
    "placeId": "suoi-tien",
    "durationMinutes": 420,
    "timeWindow": null,
    "includeInternalBreaks": true
  }]
}
```

Kết quả phụ thuộc tuyến/giờ nguồn. Lịch đạt kiểm tra vẫn `tentative`, không phải xác nhận vé/giá. Giới hạn 100 km là cấu hình thử chặng xa, không là đề xuất mặc định.

Nửa ngày: chọn `saigon-zoo`, 180 phút, `timeWindow:{"start":"08:00","end":"12:00"}`; hoặc 240 phút, 13:00–18:00. Phải đổi cả `requiredPlaceIds` và `activityPreferences.placeId`.

Ca âm: yêu cầu 420 phút trong 08:00–12:00. API trả `no_plan_found`, `trip:null`, có lý do, không rút thành bốn giờ. Thời lượng sai range trả 422. Yêu cầu điểm chưa đủ dữ liệu không được tự bỏ qua.

## Dùng giao diện

1. Mở `http://127.0.0.1:5173/#/plan`.
2. Mở **Hoạt động nửa ngày / cả ngày**, tích địa điểm, chọn số phút và khung sáng/chiều/linh hoạt. Điểm tự trở thành bắt buộc. Có thể chọn nhiều điểm dài cho nhiều ngày.
3. Đối với điểm xa, đặt km/ngày/toàn chuyến đủ cả chặng về và cho phép thiếu giá nếu chấp nhận. Chọn phương tiện phù hợp.
4. Tạo lịch. Timeline hiển thị số phút thực tế và nhãn Nửa ngày/Cả ngày; ăn/nghỉ nội bộ là danh sách con, không thêm ghim.
5. Đăng nhập để lưu tài khoản; tải lại trang kiểm tra duration/window/breaks còn nguyên. Không đăng nhập lưu trên thiết bị như trước.

Thay đổi preferences làm cũ cache tuyến; phiên bản dataset hoạt động khác cũng làm cũ cache mới. Lịch cũ không bị tự ghi lại hoặc xóa. Qwen nhận thêm ngữ cảnh thời lượng để các thao tác cũ không bỏ qua ràng buộc; chưa thêm action chat chỉnh duration/window ở mốc này.

## Kiểm thử

Tại `backend`, chạy `.venv/Scripts/python.exe -m pytest tests/test_activity_scheduling.py`. Nếu thư mục temp hệ thống bị chặn, thêm `--basetemp .data/activity-test-<tên-mới>` (pytest có thể xóa thư mục basetemp, chỉ dùng đường dẫn mới dành riêng cho test).

Tại `frontend`: `node --test tests/*.test.js`, `node node_modules/@playwright/test/cli.js test`, `node node_modules/vite/bin/vite.js build`.

Các test dùng đường đi và model fixture riêng, không dùng key thật. Bao phủ hồ sơ thiếu/trùng/sai version, nửa ngày/cả ngày, xung đột điểm, khung sáng/chiều, giờ đóng cửa, ăn/nghỉ không trùng, chặng về/tuyến cuối, dữ liệu cache giả, lưu/reload tài khoản, regroup/optimize và giao diện 320/390/768/1440 px. Bài toán nhỏ đối chiếu với mọi thứ tự ghé điểm. Kiểm thử không chứng minh giờ/giá nguồn được cập nhật trực tiếp hay tối ưu toàn chuyến không giới hạn.

## Kết quả kiểm tra 10/12/2026

- 110 backend test đạt, gồm 26 ca mới cho hồ sơ và xếp hoạt động; có một cảnh báo deprecation từ thư viện TestClient hiện có.
- 49 frontend unit test đạt, gồm 5 ca mới; 19 Playwright E2E đạt, gồm hai luồng mới cho nửa/cả ngày. Đã xem ảnh desktop/mobile và kiểm tra tràn ngang 320/390/768/1440 px khi đăng nhập.
- Build Vite thành công. Không thêm dependency. Kiểm tra đồ thị 42 package ứng dụng/dev theo `pyproject.toml` đều đạt yêu cầu phiên bản. `python -m pip check` không dùng được vì `.venv` không có pip; pip từ runtime cũ không tương thích Python hiện tại, nên không ghi nhận là pip-check thành công.
- Hai request validate qua OSRM thật đạt `tentative`: Suối Tiên 420 phút, 41.1229 km cả đi/về, kết thúc 15:56; Thảo Cầm Viên 180 phút trong 08:00–12:00, 4.176 km, kết thúc 11:16. Đây là kết quả mẫu tại thời điểm kiểm tra, không phải bảo đảm thời gian/giao thông thực tế.
- Bằng chứng: `docs/ui-review/activities/live-routing.json`, `desktop.png`, `mobile.png`. Ảnh từ E2E dùng fixture tuyến và chặn tile công cộng để kiểm thử độc lập; nền bản đồ trống trong ảnh là chủ ý. Bản demo ở cổng 8000/5173 dùng routing thật, không dùng fixture này.
