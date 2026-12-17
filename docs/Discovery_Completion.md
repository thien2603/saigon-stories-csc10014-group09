# Hoàn thiện bốn nhóm khám phá/lập lịch — 10/12/2026

Phạm vi mốc này: các chức năng đã thống nhất trên nền planner giới hạn 1–3 ngày, dataset 40 hồ sơ (16 đủ dữ liệu tự lập lịch). Đây là MVP có kiểm tra ràng buộc, không phải đặt dịch vụ hoặc kế hoạch bảo đảm điều kiện thực tế.

## 1. Cụm và khu vực giữa các ngày

`regionPolicy`: `prefer` (mặc định), `distinct`, `none`. Cụm vẫn kiểm tra bán kính OSRM hai chiều 3/4 km và chặng đi/về. Khu khám phá chính là khu biên tập có tổng thời lượng tham quan lớn nhất trong ngày, bỏ bữa ăn khỏi cách chọn khu. Không coi hai tâm rất gần nhưng cùng region ID là hai khu khác nhau. Không yêu cầu vòng tròn địa lý hoàn toàn không giao nhau.

`distinct` đòi mỗi ngày có khu chính khác nhau và có tham quan. Thiếu khu khả thi thì trả `no_plan_found`; không tự chuyển về prefer. `prefer` ưu tiên nhiều khu khác nhau trong các phương án thỏa giới hạn và cảnh báo nếu vẫn trùng khu.

Bản sửa hiển thị/nhịp: `prefer` ưu tiên lấp đủ nhịp 2/3/4 điểm khi có phương án hợp lệ, rồi mới ưu tiên khác khu vực. Trước đó, thứ tự ưu tiên khu vực có thể làm một ngày chỉ có hai điểm và kết thúc sớm. Hoạt động cả ngày được tính là đã lấp ngày dù chỉ một điểm. Chế độ distinct vẫn là ràng buộc cứng và có thể ít điểm hơn. Lịch đã lưu không tự thêm điểm; cần tạo lịch mới để dùng cách chọn mới.

Bản đồ ban đầu fit cả bounds vòng tròn thay vì chỉ fit các điểm ghé. Có nút **Vùng 3 km/4 km** và **Toàn tuyến**, tự fit lại khi đổi kích thước nếu người dùng chưa tự pan/zoom. Vòng tròn là minh họa phạm vi địa lý; kiểm tra tính hợp lệ vẫn dựa trên đường đi hai chiều. Bằng chứng: `docs/ui-review/cluster-visibility/`. Kiểm thử cập nhật: 135 backend, 56 frontend unit, 24 E2E đạt; build đạt. Một lịch mẫu với OSRM thật ở nhịp balanced xếp 3+3 điểm trong các giới hạn mặc định; không phải cam kết mọi đầu vào đều có ba điểm/ngày.

Nguồn phân loại: `hcm-activities.v1.json` v1.1.0, có `region` và `primaryExperience` cho 40 hồ sơ. Đây là vùng khám phá do biên tập, không phải địa giới hành chính hoặc xác minh mới tại cơ sở. Khi phiên bản hoạt động đổi, cache tuyến mới có version khác sẽ không hiển thị là còn hiệu lực.

## 2. Phối hợp trải nghiệm

`experienceMode`: `diverse` hoặc `theme`. Diverse ưu tiên nhiều loại chính (bảo tàng, kiến trúc/lịch sử, công viên, ngắm cảnh, vui chơi...), theme ưu tiên sở thích rồi số điểm và quãng đường. Sở thích và điểm bắt buộc vẫn được tôn trọng. `pace`: relaxed/balanced/active giới hạn 2/3/4 điểm cơ sở khi tạo lịch; bữa có mục đích riêng không chiếm một điểm tham quan. Hoạt động cả ngày vẫn là một điểm chính duy nhất.

Tìm kiếm phối hợp ngày giữ cả lịch sử nhóm/ngày, khu vực và loại trải nghiệm, không gộp mọi trạng thái chỉ vì cùng tập ID. Beam 256 là giới hạn tìm kiếm, không chứng minh tối ưu toàn cục. Tối ưu thứ tự cố định vẫn dùng Held–Karp/Pareto với ràng buộc thời gian.

## 3. Nhịp sinh hoạt

`dayRhythm` mặc định null để giữ lịch cũ. Khi bật có tối đa ba bữa, giờ nghỉ, hoạt động tối tùy chọn. Khung bữa/nghỉ phải nằm trong giờ ngày, không chồng nhau, đủ thời lượng.

Bản sửa bữa ăn mặc định: API không truyền `dayRhythm` vẫn giữ tương thích như trên, nhưng form web mới bật bữa ăn sẵn và hiện rõ phần này. Chế độ `auto` tìm quán đủ dữ liệu quanh cụm; nếu không có phương án hợp lệ thì giữ khung ăn, đánh dấu `needsArrangement` và ghi rõ cần tự sắp xếp. Khác với `nearby` là bắt buộc phải chọn quán và không tự chuyển chế độ. Các số tiền mặc định trên form là dự toán có thể sửa, không là báo giá của quán.

Quán được chọn có stop/ghim/tuyến và badge Ăn sáng/trưa/tối. Bữa tự sắp xếp không có ghim nhà hàng giả. Chọn lại ngày qua chat có thể điền các bữa auto còn thiếu và giữ những bữa đã chọn. Trong tìm kiếm có giới hạn, ưu tiên số bữa có quán hợp lệ trước nhịp tham quan; việc chọn quán vẫn kiểm tra giờ, km, bán kính và ngân sách. Các giờ ăn/nghỉ nằm trọn trong hoạt động dài không cộng thời gian hai lần.

Bản nháp cũ chưa có thiết lập bữa sẽ được bật một lần. Người dùng tắt chủ động sẽ được giữ sau reload (`mealSetupVersion` là metadata bản nháp frontend, không gửi vào TripInput). Giờ mặc định được giới hạn theo giờ chuyến; chỉnh giờ đi khi chưa tùy biến bữa sẽ cập nhật mặc định tương ứng. Chuyến đã lưu không tự thay đổi, cần tạo lịch mới để thêm bữa.

Kiểm tra bản sửa này: 139 backend, 59 frontend unit, 26 E2E đạt; build đạt. Mẫu dùng OSRM thật đã xếp Bánh Xèo 46A cho ăn trưa 11:30–12:15, Ốc Đào cho ăn tối 17:30–18:30, bữa sáng ghi rõ cần tự sắp xếp. Bằng chứng ở `docs/ui-review/default-meals/`; đây là một đầu vào thử, giờ/giá nguồn vẫn là snapshot cần đối chiếu.

```json
{
  "meals": [
    {"kind":"breakfast","start":"08:30","end":"10:00","durationMinutes":30,"venue":"provided","estimatedCostPerPerson":40000},
    {"kind":"lunch","start":"11:30","end":"13:00","durationMinutes":45,"venue":"nearby","estimatedCostPerPerson":60000},
    {"kind":"dinner","start":"17:30","end":"19:30","durationMinutes":60,"venue":"provided","estimatedCostPerPerson":80000}
  ],
  "rest":{"start":"13:00","end":"14:00","durationMinutes":30},
  "evening":false
}
```

- Nearby: backend chọn quán đủ dữ liệu từ dataset, thử tối đa ba quán gần cụm cho mỗi bữa, kiểm tra cửa mở và toàn bộ thời lượng bữa. Quán thành một stop có `mealType`, có tuyến/km/chi phí thật hoặc dự toán được đánh dấu. Không tự tải menu/rating bên ngoài. Thiếu quán phù hợp thì báo thiếu; không âm thầm đổi thành provided.
- Provided: người dùng tự sắp xếp bữa tại vị trí dừng/nơi ở/khu. Bắt đầu tại giờ `start`; không phải đặt bàn hay xác nhận cơ sở bán đồ ăn. Chi phí nhập tay được gắn dự toán người dùng. Không nhập giá thì giữ unknown và cần cho phép thiếu giá.
- Nghỉ và provided meal không được nằm trong chặng di chuyển hoặc chồng một lượt tham quan ngắn. Chuyến có thể chờ tại vị trí dừng trước khi đi tiếp. Nếu toàn bộ bữa/nghỉ nằm trong hoạt động dài và cho phép nghỉ nội bộ, chúng là block con trong thời lượng; không cộng giờ/km lần nữa.
- Khi không chọn buổi tối, tham quan kết thúc trước 18:00; bữa tối vẫn theo khung đã đặt. Khi chọn buổi tối, phải có một điểm tham quan phù hợp sau 18:00. Không ép thêm điểm tối vào hoạt động cả ngày.
- Có thể dùng lại quán trên ngày khác với ID stop khác; không lặp địa điểm tham quan, không lặp cùng quán trong một ngày. Gom lại giữ những stop bữa riêng của từng ngày.
- Giữ giới hạn 8 stop/ngày và 20 cả chuyến; các block ăn/nghỉ nội bộ không phải stop định tuyến. Tạo lịch có tối đa 4 điểm cơ sở cộng các bữa, giới hạn tìm kiếm có thể trả không tìm được lịch.
- `knownCost` tách `estimatedCost`; `cost` là tổng hai phần. Taxi/lưu trú/phát sinh và giá còn thiếu không được coi là đã tính đủ. Chặng về và thời điểm kết thúc ngày (có thể sau bữa tại nơi ở) được tách `returnArrival`/`end`.

## 4. Chat Qwen và phương án trước khi áp dụng

Các action bổ sung:

- `suggest_replacement`: đổi một điểm theo category/experienceTypes/region. Truy xuất tối đa 6 ứng viên, trả tối đa 3 phương án vượt qua kiểm tra tuyến/giờ/ngân sách/khóa; chỉ sửa đúng điểm đó.
- `set_activity`: sửa thời lượng/khung giờ một điểm pending trong chuyến chưa đi. Sửa đúng thiết lập được nêu; muốn cả ngày thì có thể bỏ các điểm tham quan tùy chọn khác, nhưng không bỏ điểm bắt buộc/đã khóa. Không tự rút thời lượng hoặc tăng giới hạn.
- `rebuild_day`: xây lại đúng một ngày theo khu/chủ đề, giữ nguyên các ngày còn lại, điểm khóa/bắt buộc và bữa đã chọn. `preservePlaceIds` phải thuộc ngày đó. Điểm chính mới không được lấy từ ngày khác. Toàn chuyến được kiểm tra lại sau khi ghép ngày.
- `select_option`: chọn phương án 1/2/3 từ danh sách trước đó. Lựa chọn có fingerprint của chuyến gốc, không gửi tọa độ/fingerprint cho mô hình. Server tái thực hiện intent và tính lại; lịch đã đổi thì từ chối lựa chọn cũ.

Giao diện có chênh lệch km/phút, chi phí có nguồn/dự toán và tên điểm giữ/thay. **Xem lịch & bản đồ** mở timeline và geometry phương án trong dialog; đóng không lưu. Chọn phương án đưa vào preview; Apply mới ghi vào thư viện qua CSRF/revision có sẵn. Chat/choices là bộ nhớ phiên, xóa khi đổi chuyến/tài khoản/reload. Không tự áp dụng.

Ví dụ:

- “Đổi Bảo tàng TP.HCM ngày 1 sang công viên hoặc điểm ngắm cảnh, giữ quán ăn.”
- “Chọn phương án 2.”
- “Dành 420 phút ở Thảo Cầm Viên, khung giờ linh hoạt.”
- “Đổi ngày 1 sang chủ đề ngoài trời; giữ các điểm đã khóa.”

Nếu tên bảo tàng hoặc phạm vi không rõ, trợ lý cần hỏi lại. Không dùng tên ngoài dataset/TP.HCM. Những điều kiện source hours/price/entry chưa xác minh vẫn được giữ rõ. Hoạt động đang đi chỉ có thao tác cũ được bảo vệ; chưa tái lập lịch từ GPS/giờ hiện tại.

## Kiểm thử và sử dụng

Mở `http://127.0.0.1:5173/#/plan`; chọn khu vực, cách khám phá, nhịp độ; mở **Ăn uống, nghỉ trưa và buổi tối** và/hoặc **Hoạt động nửa ngày / cả ngày**. Bữa provided có thể dùng để thử khi dataset quanh cụm chưa có quán đủ dữ liệu. Chuyển nearby để kiểm tra chọn quán và đường đi thực tế. Kết quả luôn tentative theo snapshot nguồn.

Backend: chạy `python -m pytest`, đặc biệt `test_discovery_policies.py`, `test_ai_discovery.py`. Nếu temp hệ thống bị chặn, dùng `--basetemp .data/policy-tests-<tên-mới>` chỉ cho thư mục test mới. Frontend: `node --test tests/*.test.js`; `node node_modules/@playwright/test/cli.js test`; `node node_modules/vite/bin/vite.js build`.

Test bao phủ hard/soft region, diverse/theme, pace, 3 bữa/rest, nearby thiếu dữ liệu, giờ tối, hoạt động dài không tính trùng, bữa lặp qua ngày và regroup giữ ID, stale choice, chi phí cache giả, set duration bảo vệ khóa, rebuild giữ ngày khác, geometry preview và Apply/reload. E2E dùng OSRM/Qwen fixture riêng và chặn tile công cộng; không dùng key trường để chạy hàng loạt.

Kết quả kiểm tra mốc này: 133 ca backend, 55 frontend unit và 23 E2E; build Vite đạt. Backend có một cảnh báo deprecation từ TestClient hiện có. Không thêm dependency.

Đã kiểm tra Qwen-27B và OSRM thật qua API: yêu cầu đổi riêng Bảo tàng TP.HCM sang công viên/ngắm cảnh trả hai phương án hợp lệ; yêu cầu tiếp “chọn phương án 2” trả đúng Thảo Cầm Viên đã được đưa ra, không tự lưu. Các file `docs/ui-review/discovery/live-baseline.json`, `live-qwen-options.json`, `live-qwen-select.json` lưu bằng chứng. Ảnh `rhythm-desktop.png`, `chat-options.png` là giao diện E2E dùng fixture, tile nền bị chặn có chủ ý. Không coi khoảng cách trong ảnh fixture là kết quả live.

Để đổi điểm qua chat, chọn điểm pending chưa khóa/không bắt buộc. Đổi cả ngày hoặc thời lượng cần chuyến chưa bắt đầu; giữ ràng buộc hiện có. Mốc này chưa thêm undo phiên bản, đặt bàn/vé, giao thông/thời tiết trực tiếp, bus/metro hoặc tối ưu từ GPS khi đang đi; đó là phần ngoài bốn nhóm chức năng của đợt này.
# Vùng khám phá gọn và dữ liệu quán gửi bổ sung — 10/12/2026

- Vòng bản đồ dùng vòng bao nhỏ nhất trong phép chiếu địa phương, kiểm tra lại bằng khoảng cách địa lý và thêm lề 50m, bán kính tối thiểu 150m. Bao gồm các quán thực sự đã xếp; không bao gồm nơi ở hoặc toàn bộ đường xe đi. Vòng là minh họa vùng khám phá, không phải vùng có thể tiếp cận theo đường phố.
- Giới hạn 3/4km theo đường đi hai chiều từ tâm nhóm vẫn là ràng buộc cũ, kiểm tra riêng. UI hiển thị bán kính thực tế và giới hạn đường đi tách biệt. Lịch cũ có thể hiển thị vòng gọn từ các tọa độ đã lưu mà không đổi lịch.
- Hiển thị vòng các ngày với nhãn ngày; nút “Các ngày” vừa khung tất cả vùng. “Vùng trong ngày” trở về vùng hiện chọn, “Toàn tuyến” vừa tuyến ngày hiện chọn.
- Bộ chia ngày ưu tiên giao nhau không quá 25% diện tích vòng nhỏ hơn. Trường hợp vòng nhỏ nằm hoàn toàn trong vòng lớn được tính 100%. Đây là ưu tiên mềm sau điểm bắt buộc, số ngày có hoạt động, bữa ăn được xếp và nhịp độ tham quan; không tự giảm số điểm để đạt con số đẹp. Vẫn có thể giao nhau nhiều nếu dữ liệu ít hoặc có yêu cầu bắt buộc. Tắt ưu tiên khu vực sẽ tắt ưu tiên này; chế độ khác khu vực bắt buộc vẫn kiểm tra mã vùng biên tập riêng.
- Kết quả canonical tính lại `cluster.footprint` và `summary.clusterOverlap`; không tin các giá trị do trình duyệt gửi. Nếu giao trên 25%, có cảnh báo và hiển thị tỷ lệ cạnh bản đồ. Beam 256 vẫn chỉ là tìm kiếm có giới hạn; không cam kết phương án tối ưu toàn cục giữa mọi tổ hợp ngày.
- Dữ liệu Gemini: [10 hồ sơ đầy đủ, chờ xác minh](../data/research/README.md), chưa nhập catalog lập lịch do thiếu tọa độ. Phần quán thứ 11 bị cắt được ghi nhận, không dựng JSON giả để nhập.

