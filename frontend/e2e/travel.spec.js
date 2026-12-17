import { openVariation } from './travel-helpers.js';
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // Functional tests stay independent of public tile-server availability.
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
});

test('all ten page types render without runtime errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const routes = ['/', '/explore', '/places/post-office', '/plan', '/trips/saigon-weekend/itinerary', '/trips', '/favorites', '/login', '/register', '/admin'];
  for (const path of routes) {
    await page.goto(`/#${path}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.locator('main')).not.toContainText('Chưa tìm thấy trang này');
  }
  expect(errors).toEqual([]);
});

test('a prompt creates a distinct-region itinerary with no initial manual form', async ({ page }) => {
  await page.goto('/#/plan');
  await expect(page.locator('[data-form="build"]')).toHaveCount(0);
  await page.getByRole('button', { name: '2 ngày · khác khu', exact: true }).click();
  await page.locator('[name="prompt"]').fill('TP.HCM 2 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 40 km/chuyến. Ngân sách 1500000 đồng cả nhóm. Chỉ tham quan.');
  const reply = page.waitForResponse(r => r.url().endsWith('/travel/plans') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  const result = await (await reply).json();
  const days = result.trip.planning.summary.days;
  expect(days).toHaveLength(2);
  expect(new Set(days.map(d => d.discovery.region.id)).size).toBe(2);
  expect(result.trip.planning.summary.violations).toEqual([]);
  await expect(page).toHaveURL(/\/itinerary$/);
  await expect(page.getByRole('link', { name: 'Tạo bản mới từ lịch này' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trợ lý chuyến đi' })).toBeVisible();
});

test('an AI error preserves the prompt and chat can still show a grounded answer', async ({ page }) => {
  await page.goto('/#/plan');
  await page.route('**/api/v1/travel/ai/interpret', route => route.fulfill({
    status: 502, json: {error: {message: 'AI đang lỗi thử nghiệm'}},
  }));
  await page.locator('[name="prompt"]').fill('Đi 2 ngày');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('[data-ai-feedback]')).toContainText('AI đang lỗi');
  await expect(page.locator('[name="prompt"]')).toHaveValue('Đi 2 ngày');
  await page.goto('/#/trips/saigon-weekend/itinerary');
  const read = () => page.evaluate(() => localStorage.getItem('saigon-stories.frontend.v1'));
  const saved = await read();
  await page.getByRole('button', { name: 'Trợ lý chuyến đi', exact: true }).click();
  await page.getByRole('button', { name: 'Gợi ý điểm chụp ảnh', exact: true }).click();
  await expect(page.locator('.ai-source-list')).toContainText('Dinh Độc Lập');
  await expect(page.getByRole('button', { name: 'Áp dụng thay đổi', exact: true })).toHaveCount(0);
  expect(await read()).toBe(saved);
});

test('a five-day prompt asks for a supported duration without sending a route request', async ({ page }) => {
  await page.goto('/#/plan');
  const planRequests = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/travel/plans')) planRequests.push(request.url());
  });
  const prompt = 'TP.HCM 5 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 25 km/ngày, 100 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Chỉ tham quan.';
  await page.locator('[name="prompt"]').fill(prompt);
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('[data-ai-feedback]')).toContainText('1 đến 4 ngày');
  await expect(page.locator('[name="prompt"]')).toHaveValue(prompt);
  await expect(page).toHaveURL(/#\/plan$/);
  expect(planRequests).toEqual([]);
});

test('search, favorite, add a stop and persistence work across pages', async ({ page }) => {
  await page.goto('/#/explore');
  await page.getByRole('textbox', { name: 'Tìm địa điểm' }).fill('Bạch Đằng');
  await page.getByRole('button', { name: 'Tìm kiếm', exact: true }).click();
  await expect(page.locator('.place-card')).toHaveCount(3);
  await expect(page.locator('[data-place-card="grand-hotel-saigon"]')).toBeVisible();
  await expect(page.locator('[data-place-card="bach-dang"]')).toBeVisible();
  await expect(page.locator('[data-place-card="saigon-waterbus"]')).toBeVisible();
  await page.getByRole('button', { name: 'Thêm Bến Bạch Đằng vào chuyến', exact: true }).click();
  await page.locator('dialog select[name="day"]').selectOption('0');
  await page.locator('dialog').getByRole('button', { name: 'Thêm vào lịch trình', exact: true }).click();
  await expect(page).toHaveURL(/itinerary/);
  await expect(page.locator('[data-stop-card="bach-dang"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-stop-card="bach-dang"]')).toBeVisible();
});

test('create trip through backend, navigate days, track progress and invalidate edited routes', async ({ page }) => {
  await openVariation(page);
  // These regression cases exercise the original sightseeing-only flow.
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="name"]').fill('Chuyến kiểm thử');
  await page.locator('[name="dayCount"]').selectOption('2');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page).toHaveURL(/trips\/trip-.*\/itinerary/, { timeout: 20000 });
  await expect(page.locator('.planning-report')).toContainText('Đã tính tuyến thực tế');
  await expect(page.locator('.map-day-card')).toContainText('Tuyến OSM');
  await expect(page.locator('.day-cluster-label')).toContainText('giới hạn đường đi 3 km');
  await page.getByRole('button', { name: 'Bắt đầu hành trình', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tạm dừng hành trình', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Đánh dấu đã đến', exact: true }).first().click();
  await page.getByRole('button', { name: 'Hoàn tất điểm này', exact: true }).first().click();
  await expect(page.locator('.stop-card.done')).toHaveCount(1);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button', { name: 'Trợ lý chuyến đi', exact: true }).click();
  await page.getByRole('button', { name: 'Ngày nhẹ nhàng hơn', exact: true }).click();
  const before = await page.locator('.stop-card').count();
  await expect(page.getByRole('button',{name:'Áp dụng thay đổi',exact:true})).toBeInViewport({ratio:.5,timeout:10000});
  await page.getByRole('button', { name: 'Áp dụng thay đổi', exact: true }).click();
  await expect(page.locator('.stop-card')).toHaveCount(before - 1);
  await expect(page.locator('.stop-card.done')).toHaveCount(1);
  await expect(page.locator('.map-day-card')).toContainText('Tuyến OSM');
  await page.getByRole('button', { name: 'Đóng trợ lý', exact: true }).click();
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('.day-nav[data-day="1"]').click();
  await expect(page.locator('.map-top-label')).toContainText('Ngày 2');
  await page.reload();
  await page.locator('.day-nav[data-day="0"]').click();
  await expect(page.locator('.stop-card.done')).toHaveCount(1);
});

test('progress is manual and the map does not request location', async ({ page }) => {
  await page.goto('/#/trips/saigon-weekend/itinerary');
  await expect(page.locator('[data-action="gps"],[data-action="follow-gps"],[data-gps-status]')).toHaveCount(0);
  await expect(page.locator('[data-action="progress"]').first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Báo trễ'})).toBeVisible();
});

test('missing required data and routing failure keep the form and old trips', async ({ page }) => {
  await openVariation(page);
  // These regression cases exercise the original sightseeing-only flow.
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="requiredPlaceIds"]').selectOption(['khu-du-lich-sinh-thai-vam-sat']);
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('[data-error]')).toContainText('Điểm bắt buộc thiếu dữ liệu');
  await expect(page).toHaveURL(/#\/plan\?from=/);
  await page.locator('[name="requiredPlaceIds"]').selectOption([]);
  await page.route('**/api/v1/travel/plans', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Dịch vụ định tuyến đang lỗi' } }) }));
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('[data-error]')).toContainText('Dịch vụ định tuyến đang lỗi');
  await expect(page.getByRole('button', { name: 'Tạo lịch trình', exact: true })).toBeEnabled();
  await page.goto('/#/trips');
  await expect(page.locator('.trip-card')).toHaveCount(1);
});

test('editing a road plan requires server revalidation and keeps completed progress', async ({ page }) => {
  await openVariation(page);
  // These regression cases exercise the original sightseeing-only flow.
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('.planning-report')).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Đánh dấu đã đến', exact: true }).first().click();
  await page.getByRole('button', { name: 'Hoàn tất điểm này', exact: true }).first().click();
  const select = page.locator('[data-change="stop-mode"]').first();
  const current = await select.inputValue();
  await select.selectOption(current === 'walking' ? 'driving' : 'walking');
  await expect(page.locator('.map-day-card')).toContainText('cần tính lại tuyến');
  await page.getByRole('button', { name: 'Tính lại đường đi', exact: true }).click();
  await expect(page.locator('.planning-report')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.stop-card.done')).toHaveCount(1);
});

test('grouping previews all days, cancellation preserves the saved plan, apply persists the new radius', async ({ page }) => {
  test.setTimeout(60000);
  await openVariation(page);
  // These regression cases exercise the original sightseeing-only flow.
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="clusterRadiusKm"]').selectOption('3');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('.planning-report')).toBeVisible({ timeout: 25000 });
  const readTrips = () => page.evaluate(() => JSON.parse(localStorage.getItem('saigon-stories.frontend.v1')).trips);
  const before = await readTrips();
  const tripId = page.url().split('/trips/')[1].split('/')[0];
  const original = before.find((t) => t.id === tripId);
  await page.getByRole('button', { name: 'Gom điểm theo ngày', exact: true }).click();
  await page.locator('dialog [name="clusterRadiusKm"]').selectOption('4');
  await page.getByRole('button', { name: 'Tính phương án chia ngày', exact: true }).click();
  await expect(page.locator('.grouping-preview')).toBeVisible({ timeout: 25000 });
  await expect(page.locator('.grouping-day')).toHaveCount(original.days.length);
  expect(await readTrips()).toEqual(before);
  await page.getByRole('button', { name: 'Giữ lịch hiện tại', exact: true }).click();
  expect(await readTrips()).toEqual(before);
  await page.getByRole('button', { name: 'Gom điểm theo ngày', exact: true }).click();
  await page.locator('dialog [name="clusterRadiusKm"]').selectOption('4');
  await page.getByRole('button', { name: 'Tính phương án chia ngày', exact: true }).click();
  await page.getByRole('button', { name: 'Áp dụng cách chia ngày', exact: true }).click({ timeout: 25000 });
  await expect(page.locator('.day-cluster-label')).toContainText('giới hạn đường đi 4 km');
  const updated = (await readTrips()).find((t) => t.id === tripId);
  expect(updated.clusterRadiusKm).toBe(4);
  expect(updated.days.flatMap((d) => d.stops.map((s) => s.id)).sort()).toEqual(original.days.flatMap((d) => d.stops.map((s) => s.id)).sort());
  await page.reload();
  await expect(page.locator('.day-cluster-label')).toContainText('giới hạn đường đi 4 km');
});

test('distance optimization previews fresh km, cancels safely and persists only after apply', async ({ page }) => {
  test.setTimeout(60000);
  await openVariation(page);
  // These regression cases exercise the original sightseeing-only flow.
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('.planning-report')).toBeVisible({ timeout: 25000 });
  const tripId = page.url().split('/trips/')[1].split('/')[0];
  await page.locator('[data-action="move-stop"][data-direction="1"]:enabled').first().click();
  const readTrips = () => page.evaluate(() => JSON.parse(localStorage.getItem('saigon-stories.frontend.v1')).trips);
  const before = await readTrips();
  await page.getByRole('button', { name: 'Tối ưu quãng đường', exact: true }).click();
  await page.locator('dialog [name="dayIndex"]').selectOption('0');
  const response = page.waitForResponse((r) => r.url().endsWith('/api/v1/travel/plans/optimize'));
  await page.getByRole('button', { name: 'Tìm thứ tự ít km nhất', exact: true }).click();
  await expect(page.locator('.optimization-preview')).toBeVisible({ timeout: 25000 });
  const proposal = (await (await response).json()).trip;
  expect(proposal.planning.optimization.objective).toBe('distance');
  const report = proposal.planning.optimization;
  if (report.beforeKm != null) expect(report.afterKm).toBeLessThanOrEqual(report.beforeKm + .000001);
  expect(await readTrips()).toEqual(before);
  await page.getByRole('button', { name: 'Giữ lịch hiện tại', exact: true }).click();
  expect(await readTrips()).toEqual(before);
  await page.getByRole('button', { name: 'Tối ưu quãng đường', exact: true }).click();
  await page.getByRole('button', { name: 'Tìm thứ tự ít km nhất', exact: true }).click();
  await page.getByRole('button', { name: 'Áp dụng tuyến tối ưu', exact: true }).click({ timeout: 25000 });
  await expect(page.locator('[data-optimization-result]')).toBeVisible();
  const after = (await readTrips()).find((t) => t.id === tripId);
  const original = before.find((t) => t.id === tripId);
  expect(after.days.map((d) => d.stops.map((s) => s.id).sort())).toEqual(original.days.map((d) => d.stops.map((s) => s.id).sort()));
  expect(after.planning.optimization.algorithm).toBe('held-karp-pareto-time-windows');
  await page.reload();
  await expect(page.locator('[data-optimization-result]')).toBeVisible();
});

test('admin import is atomic and imported content is rendered as text', async ({ page }) => {
  await page.goto('/#/admin');
  const originalCount = await page.locator('tbody tr').count();
  await page.getByRole('button', { name: 'Nhập dữ liệu', exact: true }).click();
  const place = { name: '<b>Điểm mới</b>', category: 'Văn hóa', area: 'Trung tâm', lat: 10.78, lng: 106.7, minutes: 45, price: 0 };
  await page.locator('[name="json"]').fill(JSON.stringify([place, { ...place, lat: 99 }]));
  await page.getByRole('button', { name: 'Kiểm tra và nhập', exact: true }).click();
  await expect(page.locator('[data-error]')).toContainText('Dòng 2');
  await page.locator('[name="json"]').fill(JSON.stringify([place]));
  await page.getByRole('button', { name: 'Kiểm tra và nhập', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(originalCount + 1);
  await expect(page.locator('tbody')).toContainText('<b>Điểm mới</b>');
  expect(await page.locator('tbody b').count()).toBe(0);
});

test('real account restores favorites and trips after logout, login and reload', async ({ page }) => {
  const email = `traveler-${Date.now()}@example.com`;
  const password = 'test-only-123';
  await page.goto('/#/register');
  await page.locator('[name="name"]').fill('Khách kiểm thử');
  await page.locator('[name="email"]').fill(email);
  await page.locator('[name="password"]').fill(password);
  await page.locator('[name="confirmPassword"]').fill('different-123');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.locator('[data-error]')).toContainText('chưa khớp');
  await page.locator('[name="confirmPassword"]').fill(password);
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await expect(page.locator('[data-action="account"]')).toBeVisible();
  await expect(page).toHaveURL(/#\/explore$/);
  await page.goto('/#/favorites');
  await expect(page.locator('.place-card')).toHaveCount(0);
  await page.goto('/#/places/war-remnants');
  const saved = page.waitForResponse((r) => r.url().endsWith('/me/library') && r.request().method() === 'PUT' && r.ok());
  await page.getByRole('button', { name: 'Lưu địa điểm', exact: true }).click();
  await saved;
  await openVariation(page);
  // These regression cases exercise the original sightseeing-only flow.
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="name"]').fill('Chuyến tài khoản thật');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('[data-action="save-trip"]')).toContainText('Đã lưu tài khoản');
  await page.locator('[data-action="account"]').click();
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await expect(page.locator('.header-actions')).toContainText('Đăng nhập');
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
  await page.goto('/#/login');
  await page.locator('[name="email"]').fill(email);
  await page.locator('[name="password"]').fill('wrong-password');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('[data-error]')).toContainText('không đúng');
  await page.locator('[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.locator('[data-action="account"]')).toBeVisible();
  await page.goto('/#/favorites');
  await expect(page.locator('.place-card')).toHaveCount(1);
  await expect(page.locator('.place-card')).toContainText('Bảo tàng Chứng tích Chiến tranh');
  await page.goto('/#/trips');
  await expect(page.locator('main')).toContainText('Chuyến tài khoản thật');
  await page.reload();
  await expect(page.locator('[data-action="account"]')).toBeVisible();
  await expect(page.locator('main')).toContainText('Chuyến tài khoản thật');
  const raw = await page.evaluate(() => localStorage.getItem('saigon-stories.frontend.v1'));
  expect(raw || '').not.toContain(password);
  expect(raw || '').not.toContain(email);
  expect(raw || '').not.toContain('Chuyến tài khoản thật');
  const library = await (await page.request.get('/api/v1/me/library')).json();
  expect(library.data.favorites).toEqual(['war-remnants']);
  expect(library.data.trips[0].name).toBe('Chuyến tài khoản thật');
});

test('stays expose nightly estimates and an approximate map pin', async ({ page }) => {
  await page.goto('/#/explore');
  await page.getByRole('button', { name: 'Lưu trú', exact: true }).click();
  await expect(page.locator('.place-card')).toHaveCount(10);
  await expect(page.locator('[data-place-card="coucou"] .photo-placeholder')).toHaveCount(1);
  await page.goto('/#/places/coucou');
  await expect(page.locator('main')).toContainText('480.000đ/phòng/đêm');
  await expect(page.locator('.facts-grid')).toContainText('Dự toán');
  await expect(page.locator('main')).toContainText('Chưa có đánh giá trên Saigon Stories');
  await expect(page.locator('[data-map]')).toHaveCount(1);
});

test('expanded catalog exposes bus boarding details, recreation and saved experiences', async ({ page }) => {
  await page.goto('/#/explore');
  const catalog = await (await page.request.get('/api/v1/places')).json();
  await expect(page.locator('.place-card')).toHaveCount(catalog.total);
  for (const category of ['Cà phê', 'Lưu trú', 'Vui chơi', 'Trải nghiệm']) {
    await page.getByRole('button', { name: category, exact: true }).click();
    await expect(page.locator('.place-card')).toHaveCount(10);
  }
  await page.getByRole('link', { name: 'À Ố Show – Nhà hát Thành phố', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Xem lịch & vé', exact: true })).toHaveAttribute('href', /luneproduction\.com/);
  await expect(page.locator('[data-action="add-place"]')).toHaveCount(1);
  await page.goto('/#/explore');
  await page.getByRole('button', { name: 'Tất cả', exact: true }).click();
  await page.getByRole('textbox', { name: 'Tìm địa điểm' }).fill('xe bus 2 tang');
  await page.getByRole('button', { name: 'Tìm kiếm', exact: true }).click();
  await expect(page.locator('.place-card')).toHaveCount(1);
  await page.getByRole('link', { name: 'Xem trải nghiệm', exact: true }).click();
  await expect(page.locator('.boarding-point')).toHaveCount(2);
  await expect(page.locator('.boarding-point')).toContainText(['Bưu điện Thành phố', '92–96 Nguyễn Huệ']);
  await expect(page.locator('.experience-map-note')).toContainText('Chưa mô phỏng tuyến xe/tàu');
  await expect(page.getByRole('link', { name: 'Xem lịch & vé', exact: true })).toHaveAttribute('href', /hopon-hopoff\.vn/);
  await expect(page.locator('[data-action="add-place"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Lưu địa điểm', exact: true }).click();
  await page.goto('/#/favorites');
  await expect(page.locator('[data-place-card="double-decker-bus"]')).toBeVisible();
});

test('main screens fit 320, 390, 768 and 1440 pixel viewports', async ({ page }) => {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/', '/explore', '/plan', '/trips/saigon-weekend/itinerary', '/admin', '/login', '/register', '/places/post-office', '/places/coucou']) {
      await page.goto(`/#${path}`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main h1')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow, `${path} at ${width}px overflows`).toBeLessThanOrEqual(1);
    }
  }
});

test('day limits and whole-trip limits display independent warnings and survive reload', async ({ page }) => {
  await page.goto('/#/trips/saigon-weekend/itinerary');
  await page.getByRole('button', { name: 'Giới hạn', exact: true }).click();
  await page.locator('dialog [name="dayKm"]').fill('0.1');
  await page.locator('dialog [name="totalKm"]').fill('0.2');
  await page.getByRole('button', { name: 'Lưu và kiểm tra lịch', exact: true }).click();
  await expect(page.locator('.warning-box')).toContainText('Ngày 1 vượt giới hạn 0.1 km.');
  await expect(page.locator('.warning-box')).toContainText('Tổng chuyến vượt giới hạn 0.2 km.');
  await page.reload();
  await expect(page.locator('.warning-box')).toContainText('Ngày 1 vượt giới hạn 0.1 km.');
});

test('mobile navigation, budget view and dialog Escape are keyboard accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Mở điều hướng', exact: true }).click();
  await expect(page.locator('.main-nav').getByRole('link', { name: 'Đăng nhập', exact: true })).toBeVisible();
  await page.goto('/#/trips/saigon-weekend/itinerary');
  await page.locator('.mobile-day-tabs').getByRole('button', { name: 'Ngân sách', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ngân sách chuyến đi', exact: true })).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Giới hạn', exact: true });
  await trigger.click();
  await expect(page.locator('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
