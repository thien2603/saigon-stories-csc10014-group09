import { openVariation } from './travel-helpers.js';
import { test, expect } from '@playwright/test';

test('tourism detail and half-day schedule preserve reference notices on mobile and reload', async ({page}) => {
  const errors=[];
  page.on('pageerror',(error)=>errors.push(error.message));
  await page.route('https://tile.openstreetmap.org/**',(route)=>route.abort());
  const id='khu-du-lich-van-thanh';
  await page.goto(`/#/places/${id}`);
  await expect(page.locator('main h1')).toContainText('Văn Thánh');
  await expect(page.locator('.detail-top .demo-data-badge')).toHaveCount(0);
  await expect(page.locator('.source-box')).toContainText('Nguồn thông tin');
  await expect(page.locator('.facts-grid')).toContainText('Dự toán');
  await expect(page.locator('.restaurant-demo-info')).toHaveCount(0);
  for (const width of [390,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  }
  await openVariation(page);
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="startDate"]').fill('2026-12-14');
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.locator('[name="originLat"]').fill('10.7986083');
  await page.locator('[name="originLng"]').fill('106.7156151');
  await page.locator('[name="dailyKm"]').fill('2');
  await page.locator('[name="totalKm"]').fill('2');
  await page.locator('[name="budget"]').fill('200000');
  await page.locator('details').filter({has:page.locator('[name="activityPlaceIds"]')}).locator('summary').click();
  await page.locator(`[name="activityPlaceIds"][value="${id}"]`).check();
  await page.locator(`[name="activityDuration:${id}"]`).selectOption('180');
  const reply=page.waitForResponse(r=>r.url().endsWith('/travel/plans') && r.request().method()==='POST');
  await page.getByRole('button',{name:'Tạo lịch trình',exact:true}).click();
  const data=await (await reply).json();
  expect(data.trip,JSON.stringify(data)).toBeTruthy();
  await expect(page).toHaveURL(/\/itinerary$/);
  const stop=data.trip.planning.summary.days[0].stops.find(s=>s.placeId===id);
  expect(stop.durationMinutes).toBe(180);
  expect(stop.priceBasis).toBe('simulated');
  expect(data.trip.planning.summary.violations).toEqual([]);
  await expect(page.locator(`[data-stop-card="${id}"]`)).toContainText('Nửa ngày');
  await expect(page.locator(`[data-stop-card="${id}"]`)).toContainText('Dự toán');
  await expect(page.locator('.travel-cluster-boundary')).toHaveCount(1);
  await page.reload();
  await expect(page.locator(`[data-stop-card="${id}"]`)).toContainText('180 phút');
  expect(errors).toEqual([]);
});
