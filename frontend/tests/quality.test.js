import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_TRIP } from '../src/travel/data.js';
import { currentPlanning, routeSnapshot, clone } from '../src/travel/model.js';
import { qualityOf, qualityPanel, scoreLine } from '../src/travel/quality.js';

function example() {
  const trip=clone(DEMO_TRIP);
  const parts=[30,20,20,15,15].map(maximum=>({points:maximum,maximum,label:'<img>',detail:'<b>demo</b>'}));
  trip.planning={snapshot:routeSnapshot(trip),summary:{quality:{version:1,total:100,parts}}};
  return trip;
}

test('preferences affect score but a completed visit does not invalidate it',()=>{
  const trip=example();
  trip.days[0].stops[0].status='done';
  assert.equal(qualityOf(trip).total,100);
  assert.match(scoreLine(trip,90),/90 → 100\/100/);
  trip.interests.push('Cà phê');
  assert.equal(qualityOf(trip),null);
  assert.doesNotMatch(qualityPanel(trip),/score-ring/);
});

test('old routes remain usable without invented scores',()=>{
  const trip=example();
  delete trip.planning.summary.quality;
  delete trip.planning.snapshot.interests;
  assert.ok(currentPlanning(trip));
  assert.equal(qualityOf(trip),null);
  assert.match(qualityPanel(trip),/Tính lại đường đi/);
});

test('invalid totals are hidden and explanation text is escaped',()=>{
  const trip=example();
  assert.doesNotMatch(qualityPanel(trip),/<img>|<b>demo/);
  trip.planning.summary.quality.total=99;
  assert.equal(qualityOf(trip),null);
});
