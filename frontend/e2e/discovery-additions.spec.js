import { openVariation } from './travel-helpers.js';
import { test, expect } from '@playwright/test';

test.beforeEach(async({page})=>{
  await page.route('https://tile.openstreetmap.org/**',route=>route.abort());
});

async function reserve(page,id,minutes){
  const section=page.locator('details').filter({has:page.locator('[name="activityPlaceIds"]')});
  if (!(await section.evaluate(e=>e.open))) await section.locator('summary').click();
  await page.locator(`[name="activityPlaceIds"][value="${id}"]`).check();
  await page.locator(`[name="activityDuration:${id}"]`).selectOption(String(minutes));
}

test('exhibition date notice and expiry rejection preserve the previously generated itinerary',async({page})=>{
  const id='trung-tam-trien-lam-quy-hoach-tphcm';
  await page.goto(`/#/places/${id}`);
  await expect(page.locator('.source-box')).toContainText('2026-12-22');
  await openVariation(page);
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.locator('[name="startDate"]').fill('2026-12-22');
  await page.locator('[name="originLat"]').fill('10.7760974');
  await page.locator('[name="originLng"]').fill('106.7118652');
  await page.locator('[name="dailyKm"]').fill('2');
  await page.locator('[name="totalKm"]').fill('2');
  await reserve(page,id,180);
  let reply=page.waitForResponse(r=>r.url().endsWith('/travel/plans')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Tạo lịch trình',exact:true}).click();
  const success=await (await reply).json();
  expect(success.trip,JSON.stringify(success)).toBeTruthy();
  await expect(page).toHaveURL(/\/itinerary$/);
  const savedUrl=page.url();
  await expect(page.locator(`[data-stop-card="${id}"]`)).toBeVisible();
  await openVariation(page);
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="startDate"]').fill('2026-12-23');
  await reserve(page,id,180);
  reply=page.waitForResponse(r=>r.url().endsWith('/travel/plans')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Tạo lịch trình',exact:true}).click();
  const denied=await (await reply).json();
  expect(denied.trip).toBeNull();
  await expect(page.locator('[data-form="build"] [data-error]')).toContainText('ngoài khoảng ngày');
  await expect(page).toHaveURL(/#\/plan\?from=/);
  await page.goto(savedUrl);
  await expect(page.locator(`[data-stop-card="${id}"]`)).toBeVisible();
});

test('Van Thanh half-day and a nearby lunch respect the combined budget',async({page})=>{
  await openVariation(page);
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.locator('[name="startDate"]').fill('2026-12-14');
  await page.locator('[name="startTime"]').fill('08:00');
  await page.locator('[name="endTime"]').fill('16:00');
  await page.locator('[name="originLat"]').fill('10.7986083');
  await page.locator('[name="originLng"]').fill('106.7156151');
  await page.locator('[name="dailyKm"]').fill('2');
  await page.locator('[name="totalKm"]').fill('2');
  await page.locator('[name="budget"]').fill('420000');
  await page.locator('[name="mealEnabled"][value="breakfast"]').uncheck();
  await page.locator('[name="mealEnabled"][value="dinner"]').uncheck();
  await page.locator('[name="restEnabled"]').uncheck();
  await page.locator('[name="mealStart:lunch"]').fill('11:00');
  await page.locator('[name="mealEnd:lunch"]').fill('14:00');
  await page.locator('[name="mealDuration:lunch"]').fill('60');
  await page.locator('[name="mealVenue:lunch"]').selectOption('nearby');
  await reserve(page,'khu-du-lich-van-thanh',180);
  const reply=page.waitForResponse(r=>r.url().endsWith('/travel/plans')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Tạo lịch trình',exact:true}).click();
  const data=await (await reply).json();
  expect(data.trip,JSON.stringify(data)).toBeTruthy();
  const summary=data.trip.planning.summary;
  expect(summary.cost).toBeLessThanOrEqual(420000);
  const lunch=summary.days[0].stops.find(s=>s.mealType==='lunch');
  expect(lunch).toBeTruthy();
  expect(summary.cost).toBe(2*(50000+lunch.costPerPerson));
  await expect(page).toHaveURL(/\/itinerary$/);
  await expect(page.locator(`[data-stop-card="${lunch.placeId}"]`)).toContainText('Ăn trưa');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});
