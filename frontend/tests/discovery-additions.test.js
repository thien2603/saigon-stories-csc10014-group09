import test from 'node:test';
import assert from 'node:assert/strict';
import { DATASET, PLACES } from '../src/travel/data.js';
import { placeSources, restaurantSection } from '../src/travel/catalog-ui.js';

test('temporary exhibition visibly retains dates and cache versions include resort restaurants',()=>{
  const p=PLACES.find(p=>p.id==='trung-tam-trien-lam-quy-hoach-tphcm');
  assert.match(placeSources(p),/2026-11-23.*2026-12-22/);
  assert.equal(p.weekly['6'].length,1);
  assert.equal(p.weekly['0'].length,2);
  assert.match(DATASET.activityVersion,/resort-restaurants-demo-1.0.0/);
});

test('resort restaurant labels explain approximate pins and conditional admission reserve',()=>{
  const p=PLACES.find(p=>p.id==='he-thong-nha-hang-kdl-van-thanh');
  assert.ok(p.isSimulatedLocation && p.coordinateSource.url===null);
  assert.match(restaurantSection(p),/chưa có điểm tham quan/);
  assert.match(placeSources(p),/Nguồn thông tin/);
  assert.doesNotMatch(placeSources(p),/Suối Tiên/);
  assert.deepEqual(p.mealTypes,['lunch','dinner']);
});
