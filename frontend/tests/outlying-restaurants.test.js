import test from 'node:test';
import assert from 'node:assert/strict';
import {PLACES,DATASET} from '../src/travel/data.js';
import {priceLabel,placeSources,restaurantSection} from '../src/travel/catalog-ui.js';
import {filterPlaces} from '../src/travel/model.js';

test('simulated breakfast is budgeted separately from free admission',()=>{
  const p=PLACES.find(p=>p.id==='com-tam-ngoc-doan-duong-van-hanh');
  assert.equal(priceLabel(p),'Dự toán 50.000đ/người');
  assert.match(restaurantSection(p),/Ăn sáng/);
  assert.doesNotMatch(priceLabel(p),/Vào cửa tự do/);
  assert.ok(filterPlaces(PLACES,{query:'ngoc doan',meal:'breakfast'}).some(p=>p.id==='com-tam-ngoc-doan-duong-van-hanh'));
});

test('actual distant pins stay visible with the outside-radius explanation',()=>{
  const p=PLACES.find(p=>p.id==='my-hien-quan-ly-hoa-hiep');
  assert.equal(p.lat,10.5385609);
  assert.equal(p.distanceToAnchorKm,7.056);
  assert.match(p.mapLabel,/ngoài phạm vi 3km/);
  assert.match(placeSources(p),/Nguồn thông tin/);
  assert.match(DATASET.activityVersion,/outlying-meals-demo-1.0.0/);
});
