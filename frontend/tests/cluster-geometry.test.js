import test from 'node:test';
import assert from 'node:assert/strict';
import {compactFootprint, dayFootprint} from '../src/travel/cluster-geometry.js';

test('compact areas cover collinear and triangle stops without drawing the full road limit', () => {
  for (const points of [
    [{lat:10.77,lng:106.7}],
    [{lat:10.77,lng:106.7},{lat:10.77,lng:106.71},{lat:10.77,lng:106.72}],
    [{lat:10.77,lng:106.7},{lat:10.77,lng:106.72},{lat:10.785,lng:106.71}],
  ]) {
    const area=compactFootprint(points);
    assert.ok(area.radiusKm>=.15 && area.radiusKm<1.4);
    for (const p of points) assert.ok(Math.hypot((p.lat-area.lat)*111.2,(p.lng-area.lng)*109.2)<area.radiusKm);
    const reverse=compactFootprint(points.toReversed());
    assert.ok(Math.abs(area.radiusKm-reverse.radiusKm)<1e-8);
  }
  assert.equal(compactFootprint([{lat:null,lng:null},undefined]),null);
});

test('old saved plans derive a compact area; new plans use the canonical footprint', () => {
  const source=[{id:'a',lat:10.77,lng:106.7},{id:'b',lat:10.78,lng:106.71}];
  const day={cluster:{lat:10.77,lng:106.7,radiusKm:3},stops:[{placeId:'a'},{placeId:'b'}]};
  const before=JSON.stringify(day), area=dayFootprint(day,source);
  assert.ok(area.radiusKm<1);
  assert.equal(JSON.stringify(day),before);
  day.cluster.footprint=area;
  assert.equal(dayFootprint(day,[]),area);
  assert.equal(dayFootprint({stops:[]}),null);
});
