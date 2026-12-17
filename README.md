# Saigon Stories

**Trợ lý lập kế hoạch du lịch TP.HCM từ 1 đến 4 ngày**

Đồ án CSC10014 · Tư duy tính toán · Nhóm 09 · Khoa Công nghệ Thông tin, Trường ĐH Khoa học Tự nhiên, ĐHQG-HCM

Bạn muốn đi chơi hai ngày, mỗi ngày một khu, có đủ bữa ăn và chi không quá 3 triệu đồng cho hai người? Saigon Stories xếp các điểm ghé theo ngày, vẽ đường đi trên bản đồ và tính cả chặng về. Khi đổi lịch, bạn có thể so sánh quãng đường, giờ về và chi phí trước khi lưu.

**[Xem video demo 10 phút](https://raw.githubusercontent.com/thien2603/saigon-stories-csc10014-group09/main/video/Saigon-Stories-10-phut.mp4)** · [Chạy trên máy](#chay-thu) · [11 ca kiểm thử](#kiem-thu) · [Cách hoạt động](#thuat-toan)

![Màn hình Saigon Stories hiển thị lịch ba bảo tàng, tuyến đi bộ trên bản đồ và năm tiêu chí của Trip Score.](docs/images/saigon-stories-trip-score.jpg)

*Vì sao đi bộ chỉ 4,01 km mà lịch đạt 58/100? Khách thích vui chơi và cà phê, nhưng cả ba điểm bắt buộc đều là bảo tàng. Khách còn phải chờ mở cửa. Trip Score cho biết tiêu chí nào làm giảm điểm.*

## Có thể làm gì trên web?

| Nhu cầu | Cách thực hiện |
| --- | --- |
| Tìm nơi muốn ghé | Mở **Khám phá**, thử gõ `bun bo`, xem vị trí trên bản đồ và lưu địa điểm yêu thích. |
| Chọn lịch cho cả nhóm | Nhập số ngày, số khách, ngân sách và giới hạn km. Chọn **So sánh 3 phương án** để xem các lịch khả thi theo hướng cân bằng, tiết kiệm hoặc nhiều trải nghiệm. |
| Xếp các điểm gần nhau | Dùng **Gom điểm theo ngày** để chia lại các điểm. Nếu muốn giữ nguyên ngày và chỉ đổi thứ tự ghé, dùng **Tối ưu quãng đường**. |
| Thay đổi kế hoạch | Sửa từng điểm, đổi phương tiện hoặc nhắn cho trợ lý. Xem trước đề xuất, áp dụng hoặc giữ lịch cũ. |
| Xử lý khi đi trễ | Dùng **Báo trễ**, xem lại giờ ghé và điểm chất lượng. Vào **Lịch sử** để khôi phục phiên bản trước. |
| Mang lịch theo chuyến đi | Đăng nhập để lưu chuyến vào tài khoản. Chọn **Xuất PDF** để mang theo bản lịch trình. |

<a id="chay-thu"></a>
## Chạy trên máy với Windows PowerShell

Cần Git, Python 3.12 kèm Python Launcher và Node.js 22.12 trở lên. Cần kết nối mạng để tải thư viện, bản đồ và tuyến đường OSRM. **Có thể tạo lịch bằng các mẫu có sẵn khi chưa có khóa AI.**

### 1. Tải mã và chạy backend

```powershell
git clone https://github.com/thien2603/saigon-stories-csc10014-group09.git
Set-Location saigon-stories-csc10014-group09
Set-Location backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Giữ cửa sổ này mở. Kiểm tra [trạng thái backend](http://127.0.0.1:8000/api/v1/health). Nếu thấy `"status": "ok"`, bạn có thể chạy giao diện. Xem các endpoint tại [FastAPI Docs](http://127.0.0.1:8000/docs).

### 2. Chạy frontend

Mở cửa sổ PowerShell thứ hai **tại thư mục `saigon-stories-csc10014-group09`**.

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

Mở **[Tạo chuyến đi](http://127.0.0.1:5173/#/plan)**. Tạo tài khoản thử nếu muốn lưu chuyến. Mỗi máy có cơ sở dữ liệu SQLite riêng.

### 3. Tạo chuyến đầu tiên

1. Chọn **Vui chơi đa dạng và ăn uống**. Mẫu tự điền ngày khởi hành và yêu cầu cho hai người đi hai ngày.
2. Bấm **Tạo lịch trình**. Mở **Các ngày** trên bản đồ để xem hai khu và thứ tự ghé.
3. Đối chiếu quãng đường với giới hạn 32 km mỗi ngày và 60 km cả chuyến. Kiểm tra dự toán cho cả nhóm có nằm trong 3 triệu đồng và từng bữa đã có quán hay chưa.
4. Muốn so sánh phương án, quay lại trang tạo chuyến, chọn **2 ngày · khác khu** rồi bấm **So sánh 3 phương án**.

Những lần chạy sau chỉ cần khởi động lại Uvicorn và Vite ở hai cửa sổ tương ứng. Bấm `Ctrl+C` trong từng cửa sổ để dừng.

### 4. Bật Qwen cho câu tự do và chat (tùy chọn)

Tạo tệp `backend/.env.local` và thay giá trị mẫu bằng khóa FITAI của bạn. Giữ khóa ở backend, không đưa vào biến `VITE_*` hoặc commit lên GitHub.

```dotenv
FITAI_API_KEY=your_fitai_key_here
FITAI_BASE_URL=https://api-fit.hcmus.edu.vn/v1
FITAI_MODEL=Qwen-27B
```

Mở [trạng thái AI](http://127.0.0.1:8000/api/v1/travel/ai/status). Giá trị `configured: true` cho biết backend đã đọc được khóa. Để kiểm tra dịch vụ có trả lời hay không, mở một lịch có chặng đi bộ chưa đi và gửi yêu cầu sau.

> Đổi một chặng đi bộ chưa đi của ngày 1 sang taxi. Giữ nguyên các địa điểm và lịch ngày 2.

Kiểm tra từng chặng trong bản xem trước. Nếu trợ lý cần biết điểm đến, hãy chỉ rõ tên điểm muốn đổi. Có thể xem [kết quả thử với bốn điểm](docs/TC05-retest.json) để đối chiếu.

<a id="kiem-thu"></a>
## 11 ca kiểm thử trong báo cáo

Các mốc dưới đây giúp tìm từng tình huống trong [video 10 phút](video/Saigon-Stories-10-phut.mp4). Bảng ghi kết quả của từng ca theo dữ liệu lúc thử. Khi đổi ngày đi, giờ mở cửa, sở thích hoặc dữ liệu tuyến, lịch có thể thay đổi.

| Ca | Mốc video | Thao tác | Kết quả quan sát |
| --- | --- | --- | --- |
| 01 | 01:00 | Tạo lịch 2 ngày, 2 người, 3 triệu đồng | Hai khu, 12 điểm dừng, 6 bữa tại quán, 25,71 km và 2.110.000 đồng. |
| 02 | 03:00 | So sánh 3 lịch chỉ tham quan | Cân bằng 5,86 km, tiết kiệm 4,59 km, nhiều trải nghiệm 6,33 km. |
| 03 | 05:00 | Yêu cầu 4 ngày ở 4 khu | Xếp được 8 điểm thuộc 4 khu, tổng 18,53 km. |
| 04 | [Kiểm thử riêng](docs/Ket_qua_van_dap_2026-12-14.json) | Nhập mẫu 5 ngày | Web yêu cầu chọn lại từ 1 đến 4 ngày. |
| 05 | 03:50 | Đổi một chặng ngày 1 sang taxi | Bản quay đề xuất đổi hai chặng. [Lần kiểm tra ngày 17/12](docs/TC05-retest.json) chỉ đổi chặng đến Bảo tàng TP.HCM. |
| 06 | 06:00 | Gom 8 điểm trong bán kính 3 km rồi hủy | Tuyến đề xuất dài 18,79 km. Sau khi hủy, lịch cũ vẫn dài 18,53 km. |
| 07 | 06:30 | Đổi thứ tự ghé ba bảo tàng, giữ đi bộ | Tổng đường giảm từ 4,14 km xuống 4,01 km, khoảng 130 m. |
| 08 | 07:30 | Thử chặng xe buýt mô phỏng 12 km | Tuyến dài 15,59 km. Trip Score giảm từ 58 xuống 38. |
| 09 | 08:18 | Báo trễ 300 phút, sau đó khôi phục | Điểm giảm còn 34. Khôi phục trả về 58 điểm và tuyến 4,01 km. |
| 10 | 09:07 | Đặt ngân sách bằng chi phí 500.000 đồng | Web cho lưu thay đổi. |
| 11 | 09:23 | Giảm ngân sách xuống 499.999 đồng | Web báo thiếu 1 đồng và giữ lịch cũ. |

### Chạy kiểm thử tự động

Sau khi cài đặt, mở PowerShell tại thư mục gốc của repo. Các lệnh dưới đây chạy lần lượt bộ kiểm thử backend, kiểm thử frontend, bản dựng sản phẩm và kiểm thử trình duyệt.

```powershell
.\backend\.venv\Scripts\python.exe -m pytest backend/tests
Set-Location frontend
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
```

[Playwright](frontend/playwright.config.js) dùng cơ sở dữ liệu thử và mô phỏng dịch vụ AI, định tuyến. Giữ trống các cổng `5174`, `8001` và `8003`. Nếu thiếu trình duyệt, chạy `npx.cmd playwright install chromium` trong `frontend` rồi thử lại.

<a id="thuat-toan"></a>
## Cách hoạt động

| Thành phần | Vai trò |
| --- | --- |
| [Giao diện](frontend/src/travel) | JavaScript, Vite và Leaflet hiển thị danh sách điểm, thời gian, bản đồ và phần xem trước thay đổi. |
| [Trợ lý AI](backend/app/features/travel_ai) | FastAPI đọc trực tiếp các mẫu có sẵn. Qwen-27B chuyển câu tự do thành điều kiện chuyến đi hoặc đề xuất chỉnh sửa. |
| [Bộ lập lịch](backend/app/features/travel_planning) | Kiểm tra điểm trong [danh mục](data), giờ mở cửa, bữa ăn, thời lượng, chi phí và giới hạn km. OSRM cung cấp khoảng cách và thời gian theo đường đi. |
| [Tài khoản](backend/app/features/accounts) | Lưu tài khoản và thư viện chuyến đi trong SQLite. |

**Gom theo ngày và tối ưu thứ tự giải quyết hai việc khác nhau.** Khi [gom điểm](backend/app/features/travel_planning/grouping.py), hệ thống có thể chuyển một điểm sang ngày khác. Mỗi cụm có một điểm làm tâm. Quãng đường từ tâm đến từng điểm và chiều ngược lại đều phải nằm trong bán kính 3 hoặc 4 km đã chọn. Khi [tối ưu thứ tự](backend/app/features/travel_planning/optimization.py), thuật toán Held–Karp giữ nguyên tập điểm trong ngày, xét giờ mở cửa và vị trí khóa. Chức năng này hỗ trợ tối đa 8 điểm trong một ngày. Tìm kiếm nhiều ngày có giới hạn số phương án, nên vẫn cần so sánh tổng quãng đường cả đi lẫn về.

**[Trip Score](docs/Cham_diem_lich_trinh.md)** chấm trên thang 100 điểm, gồm quãng đường (30), sở thích (20), thời gian (20), ngân sách (15) và độ đa dạng (15). Mở **Chất lượng lịch trình** để xem từng phần. Lịch có điểm cao vẫn có thể có khoảng chờ dài.

## Khi chạy thử gặp lỗi

| Hiện tượng | Cách kiểm tra |
| --- | --- |
| Trang mở được nhưng không tải dữ liệu | Kiểm tra Uvicorn ở cổng `8000` và mở lại web qua `http://127.0.0.1:5173/`. Vite chuyển các yêu cầu `/api` tới backend. |
| Mẫu chạy được nhưng chat báo thiếu khóa | Kiểm tra tên tệp `backend/.env.local` và biến `FITAI_API_KEY`. Nếu có cả biến môi trường và tệp, backend ưu tiên biến môi trường. |
| Không lấy được tuyến đường | Kiểm tra kết nối mạng và dịch vụ OSRM. Đợi rồi bấm **Tính lại đường đi**. |
| Không tìm được lịch thỏa yêu cầu | Thử bớt điểm bắt buộc hoặc nới một giới hạn về thời gian, km hay ngân sách rồi tạo lại. |

## Dữ liệu và giới hạn

Một số tọa độ, giá, giờ mở cửa và thời lượng là dữ liệu mô phỏng. Thời gian di chuyển chưa tính ùn tắc theo thời gian thực. Với buýt và metro, người dùng nhập thông tin chặng và giá vé. Hãy đối chiếu giờ mở cửa, chi phí và vị trí thực tế trước khi đi.

Bản đồ sử dụng dữ liệu © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Xem thêm [cách chia ngày](docs/Discovery_Completion.md), [hoạt động nửa ngày và cả ngày](docs/Activity_Scheduling_Implementation.md), [các câu lệnh thử](docs/Travel_Prompt_Test_Cases.md) và [cấu hình backend](backend/.env.example).
