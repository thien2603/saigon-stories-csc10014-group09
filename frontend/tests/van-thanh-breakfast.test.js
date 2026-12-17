import test from 'node:test';
import assert from 'node:assert/strict';
import {PLACES,DATASET} from '../src/travel/data.js';
import {filterPlaces} from '../src/travel/model.js';
import {placeSources} from '../src/travel/catalog-ui.js';

test('only the explicitly listed neighborhood breakfast is searchable as breakfast',()=>{
  const matches=filterPlaces(PLACES,{area:'Bình Thạnh',meal:'breakfast',maxBudget:100000});
  assert.ok(matches.some(p=>p.id==='pho-nha-152-nguyen-van-thuong'));
  assert.ok(!matches.some(p=>p.id==='com-tam-suon-que-371-dien-bien-phu'||p.id==='ngoai-6-16-42-nguyen-van-thuong'));
  assert.match(DATASET.activityVersion,/van-thanh-meals-demo-1.0.0/);
});

test('reference and synthetic map positions remain distinguishable without copying ratings',()=>{
  const pho=PLACES.find(p=>p.id==='pho-nha-152-nguyen-van-thuong');
  const suon=PLACES.find(p=>p.id==='com-tam-suon-que-371-dien-bien-phu');
  assert.ok(!pho.isSimulatedLocation && suon.isSimulatedLocation);
  assert.match(suon.mapLabel,/tọa độ dự kiến/);
  assert.match(placeSources(suon),/Nguồn thông tin/);
  assert.equal(pho.rating,null);
});
