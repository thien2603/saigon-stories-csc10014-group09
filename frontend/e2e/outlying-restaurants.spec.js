import { openVariation } from './travel-helpers.js';
import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.route('https://tile.openstreetmap.org/**',route=>route.abort());
});

test('breakfast venue has a planning estimate and outside-radius notice on mobile',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/#/places/com-tam-ngoc-doan-duong-van-hanh');
  await expect(page.locator('main h1')).toContainText('Ngọc Đoan');
  await expect(page.locator('.facts-grid')).toContainText('Dự toán 50.000đ/người');
  await expect(page.locator('.restaurant-demo-info')).toContainText('Ăn sáng');
  await expect(page.locator('.detail-description')).toContainText('5,79 km');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await page.goto('/#/places/my-hien-quan-ly-hoa-hiep');
  await expect(page.locator('.detail-description')).toContainText('7,056 km');
  expect(errors).toEqual([]);
});

test('Ben Duoc half-day gets a nearby breakfast without changing daily distance cap',async({page})=>{
  await openVariation(page);
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.locator('[name="startDate"]').fill('2026-12-14');
  await page.locator('[name="startTime"]').fill('08:00');
  await page.locator('[name="endTime"]').fill('16:00');
  await page.locator('[name="originLat"]').fill('11.1442528');
  await page.locator('[name="originLng"]').fill('106.4632107');
  await page.locator('[name="dailyKm"]').fill('4');
  await page.locator('[name="totalKm"]').fill('4');
  await page.locator('[name="budget"]').fill('560000');
  await page.locator('[name="mealEnabled"][value="lunch"]').uncheck();
  await page.locator('[name="mealEnabled"][value="dinner"]').uncheck();
  await page.locator('[name="restEnabled"]').uncheck();
  await page.locator('[name="mealStart:breakfast"]').fill('08:00');
  await page.locator('[name="mealEnd:breakfast"]').fill('09:00');
  await page.locator('[name="mealDuration:breakfast"]').fill('40');
  await page.locator('[name="mealVenue:breakfast"]').selectOption('nearby');
  await page.locator('details').filter({has:page.locator('[name="activityPlaceIds"]')}).locator('summary').click();
  await page.locator('[name="activityPlaceIds"][value="khu-di-tich-lich-su-dia-dao-cu-chi"]').check();
  await page.locator('[name="activityDuration:khu-di-tich-lich-su-dia-dao-cu-chi"]').selectOption('240');
  const reply=page.waitForResponse(r=>r.url().endsWith('/travel/plans')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Tạo lịch trình',exact:true}).click();
  const data=await(await reply).json();expect(data.trip,JSON.stringify(data)).toBeTruthy();
  expect(data.trip.dailyKm).toBe(4);expect(data.trip.planning.summary.km).toBeLessThanOrEqual(4);
  expect(data.trip.planning.summary.cost).toBe(560000);
  await expect(page).toHaveURL(/\/itinerary$/);
  await expect(page.locator('[data-stop-card="lau-de-duc-cuong-2-1988-tinh-lo-15"]')).toContainText('Ăn sáng');
  await expect(page.locator('.travel-cluster-boundary')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('[data-stop-card="khu-di-tich-lich-su-dia-dao-cu-chi"]')).toContainText('240 phút');
});
