import { openVariation } from './travel-helpers.js';
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
});

async function selectLongActivity(page, id, minutes) {
  await openVariation(page);
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="startDate"]').fill('2026-12-14');
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.locator('[name="dailyKm"]').fill('100');
  await page.locator('[name="totalKm"]').fill('200');
  await page.locator('[name="allowUnknownPrices"]').check();
  await page.locator('details').filter({has:page.locator('[name="activityPlaceIds"]')}).locator('summary').click();
  await page.locator(`[name="activityPlaceIds"][value="${id}"]`).check();
  await page.locator(`[name="activityDuration:${id}"]`).selectOption(String(minutes));
}

test('full-day activity renders contained meals/rest and survives account reload', async ({ page }, testInfo) => {
  await page.goto('/#/register');
  await page.locator('[name="name"]').fill('Activity Test');
  await page.locator('[name="email"]').fill(`activity-${Date.now()}@example.com`);
  await page.locator('[name="password"]').fill('activity-test-password');
  await page.locator('[name="confirmPassword"]').fill('activity-test-password');
  await page.locator('form[data-form="auth"] button[type="submit"]').click();
  await expect(page.locator('[data-action="account"]')).toBeVisible();
  await selectLongActivity(page, 'suoi-tien', 420);
  const response = page.waitForResponse((r) => r.url().endsWith('/travel/plans') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  const result = await (await response).json();
  expect(result.trip, JSON.stringify(result.issues)).toBeTruthy();
  await expect(page).toHaveURL(/\/itinerary$/, { timeout: 20000 });
  await expect(page.locator('.stop-card')).toHaveCount(1);
  const card = page.locator('[data-stop-card="suoi-tien"]');
  await expect(card).toContainText('420 phút · Cả ngày');
  await expect(card.locator('.activity-breaks')).toContainText('Nghỉ ăn tại khu');
  await expect(card.locator('.activity-breaks')).toContainText('Nghỉ tại khu');
  await expect(page.locator('.planning-report')).toContainText('không có nghĩa là vé bao gồm');
  const day = result.trip.planning.summary.days[0];
  expect(day.legs).toHaveLength(2);
  expect(day.activityMinutes).toBe(420);
  expect(day.internalBreakMinutes).toBe(90);
  await expect(page.getByRole('button', { name: 'Đã lưu tài khoản', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-stop-card="suoi-tien"]')).toContainText('420 phút · Cả ngày');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.evaluate(() => ({ width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth,
      elements: [...document.querySelectorAll('body *')].filter((e) => !e.closest('.leaflet-pane') && e.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map((e) => ({ tag: e.tagName, class: e.className, right: e.getBoundingClientRect().right })) }));
    expect(layout.overflow, JSON.stringify(layout)).toBeLessThanOrEqual(1);
  }
  await page.locator('[data-stop-card="suoi-tien"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('activity-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-stop-card="suoi-tien"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('activity-mobile.png') });
});

test('half-day morning window works and impossible full morning keeps the form', async ({ page }) => {
  await selectLongActivity(page, 'saigon-zoo', 180);
  await page.locator('[name="activityPart:saigon-zoo"]').selectOption('morning');
  const response = page.waitForResponse((r) => r.url().endsWith('/travel/plans') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  const result = await (await response).json();
  expect(result.trip, JSON.stringify(result.issues)).toBeTruthy();
  await expect(page).toHaveURL(/\/itinerary$/, { timeout: 20000 });
  await expect(page.locator('[data-stop-card="saigon-zoo"]')).toContainText('180 phút · Nửa ngày');
  const stop = result.trip.planning.summary.days[0].stops.find((s) => s.placeId === 'saigon-zoo');
  expect(stop.arrival >= '08:00' && stop.departure <= '12:00').toBe(true);

  await openVariation(page);
  await page.locator('[name="rhythmEnabled"]').uncheck();
  if (!(await page.locator('details').filter({has:page.locator('[name="activityPlaceIds"]')}).getAttribute('open')) && !(await page.locator('details').filter({has:page.locator('[name="activityPlaceIds"]')}).evaluate((e) => e.open))) {
    await page.locator('details').filter({has:page.locator('[name="activityPlaceIds"]')}).locator('summary').click();
  }
  await page.locator('[name="activityPlaceIds"][value="saigon-zoo"]').check();
  await page.locator('[name="activityDuration:saigon-zoo"]').selectOption('420');
  await page.locator('[name="activityPart:saigon-zoo"]').selectOption('morning');
  await page.getByRole('button', { name: 'Tạo lịch trình', exact: true }).click();
  await expect(page.locator('[data-form="build"] [data-error]')).toContainText('không tự rút ngắn', { timeout: 20000 });
  await expect(page).toHaveURL(/#\/plan\?from=/);
  await expect(page.locator('[name="activityDuration:saigon-zoo"]')).toHaveValue('420');
});
