import {test, expect} from '@playwright/test';

const action = (page, name) => page.locator(`[data-action="${name}"]`).first();
const click = (page, name) => page.getByRole('button',{name,exact:true}).click();
const bus = '[data-stop-card="double-decker-bus"]';
const coffee = '[data-stop-card="sai-gon-oi-nguyen-hue"]';

test.setTimeout(100000);

test.beforeEach(async ({page}) => {
  await page.route('https://tile.openstreetmap.org/**',route=>route.abort());
  await page.goto('/#/plan');
});

async function generate(page) {
  await click(page,'Cà phê và xe buýt 2 tầng');
  await click(page,'Tạo lịch trình');
  await expect(page.locator(coffee)).toBeVisible({timeout:35000});
}

test('why a place fits shows required stops, leg, opening window, group cost and meal',async({page})=>{
  await generate(page);
  const why=page.locator(coffee+' .stop-why');
  await why.locator('summary').click();
  for(const reason of ['điểm bắt buộc','Cách điểm trước','phù hợp giờ hoạt động','Dự toán cho 2 người','200.000đ']) {
    await expect(why.locator('ul')).toContainText(reason);
  }
  await page.goto('/#/plan');
  await page.locator('[name="prompt"]').fill('TP.HCM 2 ngày từ 2026-12-14, 2 người. Mỗi ngày một khu khác nhau. Tối đa 32 km/ngày, 60 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Có bữa ăn. Ưu tiên đa dạng điểm vui chơi, ngoài trời và chụp ảnh.');
  await click(page,'Tạo lịch trình');
  const meal=page.locator('.stop-why').filter({hasText:'Quán đáp ứng khung giờ ăn của ngày'}).first();
  await expect(meal).toBeVisible({timeout:65000});
  await meal.locator('summary').click();
  await expect(meal.locator('li').filter({hasText:'khung giờ ăn'})).toBeVisible();
});

test('rain suggestions at 59 and 60 percent, missing data and offline leave the itinerary intact',async({page})=>{
  await click(page,'2 ngày · khác khu');
  await click(page,'Tạo lịch trình');
  await expect(page.locator('.stop-time').first()).toBeVisible({timeout:35000});
  let risk;
  await page.route('https://api.open-meteo.com/**',route=>{
    if(risk==='offline') return route.abort();
    const day=new URL(route.request().url()).searchParams.get('start_date');
    const time=Array.from({length:24},(_,i)=>day+'T'+String(i).padStart(2,'0')+':00');
    return route.fulfill({json:{hourly:{time,precipitation_probability:time.map(()=>risk)}}});
  });
  const before=await page.locator('.stop-time').allTextContents();
  for (const [value,label] of [[59,'59%'],[60,'60%'],[null,'Thiếu dữ liệu'],['offline','Không kết nối được Open-Meteo']]) {
    risk=value;
    await action(page,'weather').click();
    await expect(page.locator('[data-weather]')).toContainText(label);
    if(value===60) await expect(action(page,'rain-option')).toBeVisible();
    else await expect(action(page,'rain-option')).toHaveCount(0);
    await page.keyboard.press('Escape');
    expect(await page.locator('.stop-time').allTextContents()).toEqual(before);
  }
});

test('history starts empty, ignores cancelled changes, retains five and restores after reload',async({page})=>{
  await generate(page);
  const versions=page.locator('[data-action="restore-version"]');
  const initial=await page.locator(bus+' .stop-time').textContent();
  await action(page,'history').click();
  await expect(page.locator('dialog')).toContainText('Chưa có phiên bản trước');
  await page.keyboard.press('Escape');
  await action(page,'delay').click();
  await page.keyboard.press('Escape');
  await action(page,'history').click();
  await expect(versions).toHaveCount(0);
  await page.keyboard.press('Escape');
  const times=[];
  for(let i=0;i<6;i++){
    const time=page.locator(bus+' .stop-time');
    times.push(await time.textContent());
    await action(page,'delay').click();
    await page.locator('input[name="minutes"]').fill('2');
    await click(page,'Xem lịch điều chỉnh');
    await click(page,'Áp dụng thay đổi');
    await expect(time).not.toHaveText(times[i]);
  }
  await page.reload();
  await action(page,'history').click();
  await expect(versions).toHaveCount(5);
  await versions.last().click();
  await expect(page.locator(bus+' .stop-time')).toHaveText(times[1]);
  expect(times[1]).not.toEqual(initial);
});

test('compare shows expandable days and persists the selected second itinerary',async({page})=>{
  await click(page,'2 ngày · khác khu');
  await click(page,'So sánh 3 phương án');
  const options=page.locator('dialog .compare-option');
  await expect(options).toHaveCount(3,{timeout:65000});
  const second=options.nth(1);
  await expect(second.locator('h3')).toHaveText('Tiết kiệm');
  await expect(second.locator('summary')).toHaveCount(2);
  await second.locator('summary').first().click();
  const names=(await second.locator('details').first().locator('p').allTextContents()).map(t=>t.split(' · ')[1]);
  expect(names.length).toBeGreaterThan(0);
  await second.locator('button').click();
  await expect(page).toHaveURL(/itinerary/);
  await page.reload();
  await expect(page.locator('[data-stop-card] h3')).toHaveText(names);
});
