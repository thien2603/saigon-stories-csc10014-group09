# Restaurant Discovery

Danh sách quán, lọc/sắp xếp và trạng thái loading/empty/error/partial/no-route. Nhận SearchContext từ app và trả candidates cho map qua callback; không import nội bộ Search Area.

## Public API

```js
mountRestaurantDiscovery(container, {
  provider: 'demo',                  // 'google', 'osm' hoặc 'demo'
  scenario: 'full', delayMs: 250,
  selectionContainer,                // optional host ngoài list để selection bar hiện ở cả mobile map
  showSelectionBar: false,            // AppShell chịu trách nhiệm hiển thị thanh chọn quán
  showCards: true,                    // false khi chỉ cần số kết quả và trạng thái trên trang bản đồ
  onResultsChange(candidates),
  onBusyChange(boolean),
  onSelectRestaurant(restaurantOrNull),
  onOpenDetail(restaurant),
  onReset(),
})
// trả về: search(searchContext, { restoreSelectionId }), selectRestaurant(id, { focus: false }), destroy()
```

`search()` tạo một generation mới và chụp context. Chỉ lần tìm hiện hành được cập nhật UI, markers hoặc busy state. `selectRestaurant()` cập nhật UI im lặng, không gọi ngược callback.

Danh sách dựng từng đợt 40 thẻ để giữ thao tác mượt ở vùng nhiều quán. Map luôn nhận toàn bộ candidates. Modal dùng dialog native, chặn Tab thoát ngoài và trả focus khi đóng. Request tìm trước bị hủy khi có request mới.

`app.js` đồng bộ lựa chọn giữa `#/search`, `#/search-map` và AppShell. Quán minh họa mở `#/restaurant-detail`. Quán từ Google mở trang chi tiết trên Google Maps.

## Dữ liệu

- `api.js`: gọi FastAPI cho quán OpenStreetMap, hồ sơ/menu, đánh giá và đường đi. Google và mock giữ luồng riêng.
- `profile-dialog.js`: nhập menu, chi phí/người, giờ mở cửa, nguồn thông tin và đánh giá trong ứng dụng.
- `osm-places.js`: chọn các ô bản đồ cần tải và đọc tên, loại quán và tọa độ từ lớp điểm địa danh.
- `google-places.js`: tìm theo bán kính hoặc theo vùng và từ khóa, chuẩn hóa kết quả từ Google.
- `mock-data.js`: tọa độ và opening status minh họa theo ID; không sửa dữ liệu gốc trong `public/data/restaurants.json`.
- `algorithm.js`: hàm thuần `classifyRestaurants(restaurants, context)` -> `{ items, pending }`.
- `view.js`: cards, event, selection, status; không fetch.

Candidate giữ các field cũ `pricePerPerson`, `menuVerified`, `menuUpdatedAt`, `dishes`; bổ sung `location`, `openingStatus`, `routeStatus`, `source`, `originDistanceKm`, `pendingReasons`. `distanceKm` được tính lại từ tâm tìm, không tái dùng số giả lập trước đây. `travelMinutes = null` vì chưa tích hợp route thật.

Với dữ liệu minh họa, món được so khớp chuỗi con, bỏ qua dấu và hoa thường. Với dữ liệu Google, Places xử lý từ khóa và bộ lọc giờ mở cửa. Với quán OpenStreetMap, backend tìm trong tên, loại quán và menu đã bổ sung, áp dụng điều kiện vùng/giá/rating/giờ mở cửa và trả `items` cùng `pending`. Các helper nguồn dữ liệu dùng chung đặt trong `core/place-source.js`.

## Review

Chạy `npm test`, `npm run build` tại frontend; dùng checklist `frontend/TESTING.md`. Có URL scenarios `full`, `empty`, `partial`, `provider-error`, `route-error`, và `delay` 0–10000 ms. Không có bộ chọn scenario kỹ thuật trong UI người dùng.
