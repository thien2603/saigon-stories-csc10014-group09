# Saigon Stories

CSC10014 – Computational Thinking, Nhóm 09. Trợ lý lập lịch du lịch TP.HCM từ 1 đến 4 ngày.

[Xem hoặc tải video kiểm thử 10 phút](https://raw.githubusercontent.com/thien2603/saigon-stories-csc10014-group09/main/video/Saigon-Stories-10-phut.mp4) · [Trang lưu video](video/Saigon-Stories-10-phut.mp4)

## Chạy trên Windows

Cài Python 3.12 và Node.js 22.12 trở lên. Mở hai cửa sổ PowerShell từ thư mục gốc của dự án. Ví dụ dưới đây dùng Python Launcher và npm.

**Máy chủ**

```powershell
Set-Location backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Để dùng câu tự do và chat, đặt `FITAI_API_KEY` trong môi trường máy chủ hoặc trong `backend/.env.local` trước khi chạy. Xem `backend/.env.example` để biết các biến cấu hình. Khi chưa có khóa, dùng mẫu cố định ở trang Tạo chuyến đi. Cần mạng để tải bản đồ, lấy tuyến OSRM và gọi dịch vụ AI. Không đưa khóa vào giao diện hoặc mã nguồn.

**Giao diện**

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

Mở http://127.0.0.1:5173/ và tạo tài khoản thử để lưu chuyến. Mỗi máy có cơ sở dữ liệu SQLite riêng. Kho này không kèm tài khoản cũ.

## Thử nhanh

Trong Tạo chuyến đi, chọn mẫu đi hai ngày khác khu và bấm Tạo lịch trình hoặc So sánh 3 phương án. Mở Các ngày trên bản đồ. So sánh tổng km và dự toán với giới hạn trước khi áp dụng. Ví dụ câu tự do trong video dùng ngày của lần quay. Khi thử lại, thay ngày phù hợp.

> Hai người chúng tôi đi TP.HCM trong 2 ngày từ 15/12/2026, mỗi ngày từ 08:30 đến 20:00, xuất phát ở trung tâm. Mỗi ngày khám phá một khu khác nhau trong bán kính 4 km. Ngân sách cả nhóm là 3 triệu đồng. Giới hạn 32 km mỗi ngày và 60 km cả chuyến. Thích vui chơi, ngoài trời và chụp ảnh. Đi bộ hoặc taxi. Giữ nhịp sinh hoạt mặc định của ứng dụng.

## Kiểm thử từ thư mục gốc

```powershell
.\backend\.venv\Scripts\python.exe -m pytest backend/tests
Set-Location frontend
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
```

Bộ Playwright dùng Chrome hoặc Chromium cài cho Playwright, các dịch vụ mô phỏng và cơ sở dữ liệu thử. Khi chưa có trình duyệt, chạy `npx.cmd playwright install chromium` trong frontend. Giữ trống các cổng 5174, 8001 và 8003.

## Các mốc trong video

| Thời điểm | Thao tác và kết quả |
| --- | --- |
| 00:15 | Tìm món không dấu và xem bản đồ |
| 01:00 | Tạo lịch hai ngày, gồm 12 điểm và 6 bữa tại quán |
| 03:00 | So sánh phương án. Trợ lý đề xuất đổi hai chặng dù chỉ yêu cầu một |
| 05:00 | Bốn khu trong bốn ngày. Gom lại làm tăng quãng đường |
| 06:30 | Tối ưu ba bảo tàng từ 4,14 km xuống 4,01 km |
| 07:30 | Điểm giảm từ 58 còn 38 rồi 34 và trở lại 58 khi khôi phục |
| 08:50 | Ngân sách 500.000 đồng đạt, 499.999 đồng bị từ chối |

## Kiểm thử lại TC05 ngày 17/12/2026

Video ở 03:50 ghi nhận bản trước khi sửa. Trong lần kiểm tra lại cùng bốn điểm bằng Qwen-27B và OSRM, chỉ chặng đến Bảo tàng TP.HCM đổi sang taxi. Chặng đến Chợ Bến Thành và cả ngày 2 giữ nguyên. Đối chiếu trường phương tiện của từng điểm vì tổng km làm tròn có thể trùng giữa hai lần chạy.

- [Kết quả trước và sau khi đề xuất](docs/TC05-retest.json)
- [Các trường hợp kiểm thử tự động](backend/tests/test_travel_ai.py)
- Chạy từ thư mục gốc trên Windows với lệnh `backend\.venv\Scripts\python.exe -m pytest backend/tests/test_travel_ai.py -k tc05`. Các ca này dùng mô hình và tuyến thử để kiểm soát dữ liệu đầu vào.

## Phạm vi và dữ liệu

- Giao diện nằm trong `frontend/src/travel`. Các mô-đun FastAPI nằm trong `backend/app/features`. Thư mục `data` chứa danh mục, hồ sơ lập lịch và dữ liệu phục vụ kiểm thử.
- [Thiết kế lịch](docs/Discovery_Completion.md), [hoạt động dài](docs/Activity_Scheduling_Implementation.md), [Trip Score](docs/Cham_diem_lich_trinh.md).
- Bản đồ sử dụng dữ liệu © OpenStreetMap contributors (https://www.openstreetmap.org/copyright). Tuyến dùng dịch vụ OSRM. Nguồn từng địa điểm nằm trong dữ liệu danh mục.
- Một số tọa độ, thời lượng, giá và giờ mở cửa phục vụ thử nghiệm. Chặng buýt 12 km trong video là tình huống nhập tay. Hãy kiểm tra lại thông tin trước khi đi thực tế.
- Lịch có thể có khoảng chờ dài. Hãy kiểm tra số chặng trong đề xuất chat trước khi lưu. Bộ tìm kiếm nhiều ngày giới hạn số phương án nên không bảo đảm tối ưu toàn cục.
