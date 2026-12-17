import test from 'node:test';
import assert from 'node:assert/strict';
import { PLACES, DATASET } from '../src/travel/data.js';
import { priceLabel, placeSources, restaurantSection } from '../src/travel/catalog-ui.js';
import { activityFields } from '../src/travel/activity-ui.js';
import { filterPlaces } from '../src/travel/model.js';

test('tourism references remain searchable without duplicating fine arts or reopening Factory', () => {
  assert.equal(PLACES.filter((p)=>p.demoKind === 'tourism').length,5);
  assert.ok(filterPlaces(PLACES,{query:'van thanh'}).some((p)=>p.id === 'khu-du-lich-van-thanh'));
  assert.equal(PLACES.filter((p)=>p.id === 'fine-arts').length,1);
  assert.ok(!PLACES.some((p)=>p.id === 'bao-tang-my-thuat-tphcm' || p.id.includes('factory-contemporary')));
  assert.match(DATASET.activityVersion,/tourism-demo-1.1.0/);
});

test('reference cards and details explain app estimates rather than claiming operator prices or free admission', () => {
  const van = PLACES.find((p)=>p.id === 'khu-du-lich-van-thanh');
  const vam = PLACES.find((p)=>p.id === 'khu-du-lich-sinh-thai-vam-sat');
  assert.match(priceLabel(van),/Dự toán.*50\.000đ\/người/);
  assert.doesNotMatch(priceLabel(van),/người\/bữa|Vào cửa tự do/);
  assert.match(priceLabel(vam),/Giá tham khảo/);
  assert.match(placeSources(van),/Nguồn thông tin/);
  assert.doesNotMatch(placeSources(van),/href="null"/);
  assert.equal(restaurantSection(van),'');
});

test('half-day venue with maximum below six hours can be explicitly reserved in activity form', () => {
  const html=activityFields(PLACES,{});
  assert.match(html,/value="khu-du-lich-van-thanh"/);
  assert.match(html,/value="khu-du-lich-sinh-thai-vam-sat"/);
  assert.match(html,/Nửa ngày · 180 phút/);
});
