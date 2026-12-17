# Saigon Stories · Kịch bản kiểm thử và vấn đáp

Cập nhật ngày 14/12/2026. Mở [Tạo chuyến](http://127.0.0.1:5173/#/plan). Các mẫu trên trang lấy ngày hiện tại theo giờ TP.HCM. Chọn ngày phù hợp khi thử dự báo.

## Trình diễn trong 5 phút

1. Chọn **2 ngày · khác khu**, sau đó bấm **So sánh 3 phương án**. Mở từng ngày để xem các điểm, số km, thời gian di chuyển, số loại trải nghiệm và dự toán. Chọn một phương án.
2. Mở **Vì sao phù hợp?** dưới một điểm để giải thích ràng buộc đã kiểm tra. Thử đối chiếu vòng trên bản đồ với giờ đến, sở thích, giá và chặng trước.
3. Bấm **Báo trễ**, nhập 15 phút, so sánh giờ về trước và sau. Chọn **Áp dụng thay đổi**, tải lại rồi dùng **Lịch sử** để phục hồi.
4. Dùng **Chi phí & chỗ ở** để nhập tiền phòng 230.000đ mỗi đêm và taxi 16.000đ/km. Kiểm tra dự toán cho hai ngày chỉ gồm một đêm. Thử giảm ngân sách dưới giá phòng, hệ thống phải từ chối và giữ lịch cũ.
5. Bấm **Xuất PDF** → **In / Lưu dưới dạng PDF** → chọn **Lưu dưới dạng PDF**, khổ A4. So sánh hai trang với lịch đang lưu. Có thể tắt đầu và chân trang mặc định của trình duyệt.

## Các ca bổ sung

| Ca | Thao tác | Điều cần kiểm tra |
|---|---|---|
| Cà phê và xe buýt hai tầng | Chọn mẫu cùng tên, bấm tạo | Xe buýt 75 phút gồm 15 phút chuẩn bị tại Bưu điện. Cà phê có dự trù 100.000đ/người. Km tính đến và rời bến. |
| AI từ chối thay đổi | Khóa một điểm rồi yêu cầu trợ lý xóa đúng điểm đó | Không áp dụng thay đổi, không báo đã xóa khi kiểm tra thất bại. |
| Đi trễ | Hoàn thành điểm đầu, báo trễ thêm 30 phút | Giữ điểm đã hoàn thành, tính trễ sau điểm đó. Nếu lịch không hợp lệ, chỉ thử bỏ một điểm tùy chọn khi người dùng cho phép. |
| Trễ quá lâu | Đặt giờ về sát lịch ban đầu, báo trễ 360 phút | Nếu không thể đáp ứng, giữ lịch cũ và hiển thị lý do. |
| Mưa | Bấm Thời tiết trong một ngày thuộc khoảng dự báo | Truy vấn tâm vùng làm tròn. Từ 60% khả năng mưa, có thể hỏi AI về điểm trong nhà tại điểm đang chờ, chưa khóa và không phải bữa ăn. |
| Cá nhân hóa | Chọn Sở thích của tôi, chọn nhịp độ, cà phê và dự trù mỗi người | Dùng khi tạo lịch tiếp theo trên cùng trình duyệt. Prompt và mẫu có tiêu chí cụ thể được ưu tiên. |
| Phương tiện | Mở Buýt & metro, mở một chặng, chọn Metro, nhập 1,2 km, 17 phút và 12.000đ/người | Với hai khách, tổng vé tăng 24.000đ, thay chặng đường bộ đã chọn. Cần nhập cả thời gian đi bộ và chờ. Không tự vẽ tuyến metro. |
| Chia sẻ | Bấm Chia sẻ và sao chép | Bản văn bản chỉ có lịch dự kiến, không gửi tự động cho người khác. |
| Lịch sử | Sửa lịch rồi khôi phục phiên bản trước | Giữ tối đa 5 phiên bản theo chuyến trên trình duyệt. Khôi phục cả tiến độ. |

## Kết quả đối chiếu với dịch vụ thật

- Mẫu xe buýt hai tầng và cà phê đạt 2,0769 km, dự toán 500.000đ cho hai khách. Khi báo trễ 30 phút, giờ đến Sài Gòn Ơi đổi từ 10:05 thành 10:35.
- Mẫu hai ngày chỉ tham quan có ba phương án được OSRM kiểm tra, lần lượt 5,864 km, 4,592 km và 6,335 km. Mỗi phương án có 4 điểm, hai khu khác nhau và không vi phạm các giới hạn. Giá 0đ của phương án tiết kiệm chỉ phản ánh giá điểm đã tính.
- PDF mẫu từ bộ dữ liệu trước dùng lịch hai ngày cho hai người với ba khung bữa mỗi ngày, 12 điểm và 16,3393 km. Dự toán 2.180.000đ chưa gồm chi phí taxi và khách sạn. Một số dữ liệu quán ăn là dữ liệu thử nghiệm.
- Lựa chọn cụ thể tùy ngày đi, dữ liệu và tuyến. Thuật toán so sánh dùng chung ma trận và tìm kiếm có giới hạn. Có thể có ít hơn ba phương án nếu thiếu lịch hợp lệ. Tên phương án chỉ mục tiêu ưu tiên.

## Phạm vi dữ liệu và dịch vụ

Bản demo có 103 điểm có thể lập lịch và 10 nơi lưu trú. Có 56 hồ sơ được bổ sung dữ liệu mô phỏng để thử nghiệm. Xem [22 ca vấn đáp và kết quả kiểm thử](Van_dap_Saigon_Stories.md). Khách sạn có tọa độ có thể làm điểm xuất phát. Những sự kiện thiếu giờ cụ thể vẫn cần kiểm tra với đơn vị tổ chức. Chuyến đi và lịch sử dùng thao tác xác nhận thủ công, không xin quyền GPS.

Dự báo mưa lấy từ [Open-Meteo](https://open-meteo.com/en/docs). Liên kết [chỉ đường công cộng](https://developers.google.com/maps/documentation/urls/get-started) gửi hai tọa độ cho Google Maps khi người dùng mở. Tham khảo [các ga tuyến Metro 1](https://ubmttq.hochiminhcity.gov.vn/tin-tuc/chitiet/6946/quan-5-tham-quan-trai-nghiem-tuyen-metro-so-1-ben-thanh--suoi-tien) và [lộ trình buýt 152](https://tuoitre.vn/dieu-chinh-hoat-dong-tuyen-xe-buyt-so-1-4-15-43-65-va-152-20260111085106193.htm). Chặng tự nhập được tính vào km, thời gian và ngân sách. Để tự sắp xếp lại thứ tự, hãy chuyển các chặng đó về đường bộ. Giờ chạy và giá vé thực tế cần được đối chiếu trước khi đi.
