import { openVariation } from './travel-helpers.js';
import { test, expect } from '@playwright/test';

test.setTimeout(60000);
test.beforeEach(async ({page}) => {
  await page.route('https://tile.openstreetmap.org/**',(route) => route.abort());
});

async function create(page, configure) {
  await openVariation(page);
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.locator('[name="startDate"]').fill('2026-12-14');
  await page.locator('[name="dailyKm"]').fill('100');
  await page.locator('[name="totalKm"]').fill('200');
  await page.locator('[name="allowUnknownPrices"]').check();
  await configure(page);
  const response=page.waitForResponse((r) => r.url().endsWith('/travel/plans') && r.request().method()==='POST');
  await page.getByRole('button',{name:'Tạo lịch trình',exact:true}).click();
  const result=await (await response).json();
  expect(result.trip,JSON.stringify(result.issues)).toBeTruthy();
  await expect(page).toHaveURL(/\/itinerary$/,{timeout:40000});
  return result.trip;
}

test('distinct regions, themed discovery and pace persist across reload',async ({page}) => {
  const trip=await create(page,async () => {
    await page.locator('[name="dayCount"]').selectOption('2');
    await page.locator('[name="regionPolicy"]').selectOption('distinct');
    await page.locator('[name="experienceMode"]').selectOption('theme');
    await page.locator('[name="pace"]').selectOption('relaxed');
  });
  const regions=trip.planning.summary.days.map((d) => d.discovery.region.id);
  expect(new Set(regions).size).toBe(2);
  expect(trip.planning.summary.days.every((d) => d.discovery.mainVisits<=2)).toBe(true);
  await expect(page.locator('.discovery-report')).toBeVisible();
  await page.reload();
  await expect(page.locator('.discovery-report')).toContainText(trip.planning.summary.days[0].discovery.region.name);
});

test('Generate includes meals by default with restaurants or explicit arrangement notices',async ({page},testInfo) => {
  await openVariation(page);
  await expect(page.locator('[name="rhythmEnabled"]')).toBeChecked();
  await page.locator('[name="dayCount"]').selectOption('1');
  await page.locator('[name="startDate"]').fill('2026-12-14');
  await page.locator('[name="pace"]').selectOption('relaxed');
  const response=page.waitForResponse((r) => r.url().endsWith('/travel/plans') && r.request().method()==='POST');
  await page.getByRole('button',{name:'Tạo lịch trình',exact:true}).click();
  const reply=await response;
  const sent=reply.request().postDataJSON();
  expect(sent.dayRhythm.meals.map((m) => m.venue)).toEqual(['auto','auto','auto']);
  expect(sent.mealSetupVersion).toBeUndefined();
  const result=await reply.json();
  expect(result.trip,JSON.stringify(result.issues)).toBeTruthy();
  await expect(page).toHaveURL(/\/itinerary$/,{timeout:40000});
  const day=result.trip.planning.summary.days[0];
  const real=day.stops.filter((s) => s.mealType);
  expect(real.length).toBeGreaterThan(0);
  const kinds=new Set([...real.map((s) => s.mealType),...day.scheduleBlocks.filter((b) => b.kind!=='rest').map((b) => b.kind)]);
  expect([...kinds].sort()).toEqual(['breakfast','dinner','lunch']);
  await expect(page.locator('.rhythm-report')).toContainText('Ăn trưa');
  await expect(page.locator('.rhythm-report')).toContainText('Ăn tối');
  await expect(page.locator('.badge.food')).toHaveCount(real.length);
  if (day.scheduleBlocks.some((b)=>b.needsArrangement)) await expect(page.locator('.meal-needs-arrangement').first()).toBeVisible();
  else await expect(page.locator('.meal-needs-arrangement')).toHaveCount(0);
  await page.locator('.rhythm-report').scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('default-meals.png')});
  await page.reload();
  await expect(page.locator('.badge.food')).toHaveCount(real.length);
});

test('old drafts gain meals once and an explicit opt-out survives reload',async ({page}) => {
  await page.goto('/#/trips/saigon-weekend/itinerary');
  await page.locator('[data-action="save-trip"]').click();
  await openVariation(page);
  await page.evaluate(() => {
    const key = 'saigon-stories.frontend.v1';
    const saved = JSON.parse(localStorage.getItem(key));
    saved.draft = {name:'Bản nháp cũ', startTime:'08:30', endTime:'20:00', dayRhythm:null};
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await expect(page.locator('[name="rhythmEnabled"]')).toBeChecked();
  await page.locator('[name="rhythmEnabled"]').uncheck();
  await page.reload();
  await expect(page.locator('[name="rhythmEnabled"]')).not.toBeChecked();
});

test('the entire radius circle is visible initially and restored by the region button',async ({page},testInfo) => {
  await create(page,async () => {
    await page.locator('[name="dayCount"]').selectOption('1');
    await page.locator('[name="pace"]').selectOption('relaxed');
  });
  const host=page.locator('.itinerary-map [data-map]');
  const circle=host.locator('.travel-cluster-boundary');
  await expect(circle).toBeVisible();
  async function circleFits() {
    const a=await host.boundingBox(), b=await circle.boundingBox();
    return !!a && !!b && b.width>30 && b.height>30 && b.x>=a.x-2 && b.y>=a.y-2 && b.x+b.width<=a.x+a.width+2 && b.y+b.height<=a.y+a.height+2;
  }
  await expect.poll(circleFits).toBe(true);
  await page.screenshot({path:testInfo.outputPath('cluster-desktop.png')});
  await page.getByRole('button',{name:'Toàn tuyến',exact:true}).click();
  await page.getByRole('button',{name:'Vùng trong ngày',exact:true}).click();
  await expect.poll(circleFits).toBe(true);
  await page.setViewportSize({width:390,height:844});
  await expect.poll(circleFits).toBe(true);
  await page.screenshot({path:testInfo.outputPath('cluster-mobile.png')});
});

test('two days show compact areas and their overlap status',async ({page}) => {
  const trip=await create(page,async () => {
    await page.locator('[name="dayCount"]').selectOption('2');
    await page.locator('[name="pace"]').selectOption('balanced');
  });
  for (const day of trip.planning.summary.days) expect(day.cluster.footprint.radiusKm).toBeLessThan(3);
  expect(trip.planning.summary.clusterOverlap.pairs).toHaveLength(1);
  await expect(page.locator('.travel-cluster-boundary')).toHaveCount(1);
  await expect(page.locator('.travel-other-cluster')).toHaveCount(1);
  await page.getByRole('button',{name:'Các ngày',exact:true}).click();
  await expect(page.locator('.travel-area-label')).toHaveCount(2);
  await expect(page.locator('.day-cluster-label')).toContainText('giới hạn đường đi 3 km');
  for(const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(() => document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  }
});

test('three self-arranged meals and rest fit inside/outside a full-day activity',async ({page},testInfo) => {
  const trip=await create(page,async () => {
    await page.locator('[name="dayCount"]').selectOption('1');
    // Meal controls are now visible and enabled by default on fresh forms.
    await page.locator('[name="rhythmEnabled"]').check();
    for (const kind of ['breakfast','lunch','dinner']) await page.locator(`[name="mealVenue:${kind}"]`).selectOption('provided');
    await page.locator('.activity-settings').filter({has:page.locator('[name="activityPlaceIds"]')}).locator('summary').click();
    await page.locator('[name="activityPlaceIds"][value="saigon-zoo"]').check();
    await page.locator('[name="activityDuration:saigon-zoo"]').selectOption('420');
  });
  const day=trip.planning.summary.days[0];
  expect(day.discovery.mainVisits).toBe(1);
  expect(day.scheduleBlocks).toHaveLength(4);
  expect(day.internalBreakMinutes).toBe(75);
  expect(day.estimatedCost).toBe(360000);
  await expect(page.locator('.rhythm-report')).toContainText('Ăn sáng');
  await expect(page.locator('.rhythm-report')).toContainText('Ăn trưa');
  await expect(page.locator('.rhythm-report')).toContainText('Ăn tối');
  await page.locator('.rhythm-report').scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath('rhythm-desktop.png')});
  for(const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(() => document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  }
  await page.reload();
  await expect(page.locator('.rhythm-report')).toContainText('Ăn tối');
});

test('nearby dinner is a routed restaurant and evening activity starts after eighteen',async ({page}) => {
  const trip=await create(page,async () => {
    await page.locator('[name="dayCount"]').selectOption('1');
    // Meal controls are now visible and enabled by default on fresh forms.
    await page.locator('[name="rhythmEnabled"]').check();
    await page.locator('[name="mealEnabled"][value="breakfast"]').uncheck();
    await page.locator('[name="mealEnabled"][value="lunch"]').uncheck();
    await page.locator('[name="restEnabled"]').uncheck();
    await page.locator('[name="mealVenue:dinner"]').selectOption('nearby');
    await page.locator('[name="eveningEnabled"]').check();
  });
  const day=trip.planning.summary.days[0];
  expect(day.stops.filter((s) => s.mealType==='dinner')).toHaveLength(1);
  expect(day.stops.some((s) => s.period==='evening' && s.arrival>='18:00')).toBe(true);
  expect(day.legs).toHaveLength(day.stops.length+1);
  await expect(page.locator('.rhythm-report')).toContainText(/Điểm ăn trong lịch|Tuyến tới vị trí ước tính/);
});

test('chat alternatives preview real geometry, select option two and save only on Apply',async ({page},testInfo) => {
  await page.goto('/#/explore');
  const raw={id:'chat-alternatives',name:'Chat test',startDate:'2026-12-14',dayCount:1,startTime:'08:30',endTime:'20:00',dailyKm:100,totalKm:100,budget:1500000,travelers:1,
    origin:{name:'Nơi ở',lat:10.7758,lng:106.7004},modes:['walking','driving'],allowUnknownPrices:true,status:'planned',requiredPlaceIds:[],
    days:[{id:'d1',stops:[{id:'s1',placeId:'city-museum',mode:'walking',status:'pending',locked:false}]}]};
  const checked=await page.request.post('/api/v1/travel/plans/validate',{data:raw});
  expect(checked.ok()).toBe(true);
  const trip=(await checked.json()).trip;
  expect(trip).toBeTruthy();
  await page.evaluate((trip) => localStorage.setItem('saigon-stories.frontend.v1',JSON.stringify({version:1,trips:[trip],favorites:[],customPlaces:[],hiddenPlaces:[],draft:null})),trip);
  await page.reload();
  await page.goto('/#/trips/chat-alternatives/itinerary');
  const stored=await page.evaluate(() => localStorage.getItem('saigon-stories.frontend.v1'));
  await page.getByRole('button',{name:'Trợ lý chuyến đi',exact:true}).click();
  const response=page.waitForResponse((r) => r.url().endsWith('/ai/assistant'));
  await page.locator('[data-form="assistant"] input').fill('Đổi bảo tàng sang điểm ngắm cảnh hoặc vui chơi.');
  await page.locator('[data-form="assistant"]').getByRole('button',{name:'Gửi yêu cầu'}).click();
  const answer=await (await response).json();
  expect(answer.options.length).toBeGreaterThan(1);
  await expect(page.locator('.ai-options article')).toHaveCount(answer.options.length);
  expect(await page.evaluate(() => localStorage.getItem('saigon-stories.frontend.v1'))).toBe(stored);
  await page.getByRole('button',{name:'Xem lịch & bản đồ 1',exact:true}).click();
  await expect(page.locator('dialog [data-option-map] .leaflet-container, dialog [data-option-map].leaflet-container')).toBeVisible();
  await expect(page.locator('.option-itinerary')).not.toContainText('undefined');
  await page.keyboard.press('Escape');
  const expected=answer.options[1].choice.decision.replacementId;
  await page.locator('[data-form="assistant"] input').fill('Chọn phương án 2');
  await page.locator('[data-form="assistant"]').getByRole('button',{name:'Gửi yêu cầu'}).click();
  await expect(page.getByRole('button',{name:'Áp dụng thay đổi',exact:true})).toBeVisible({timeout:20000});
  await page.screenshot({path:testInfo.outputPath('chat-options.png')});
  await page.getByRole('button',{name:'Áp dụng thay đổi',exact:true}).click();
  await expect(page.locator(`[data-stop-card="${expected}"]`)).toBeVisible();
  await expect(page.locator('[data-stop-card="city-museum"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator(`[data-stop-card="${expected}"]`)).toBeVisible();
});
