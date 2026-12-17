import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_TRIP, PLACES } from '../src/travel/data.js';
import { clone, daySummary, routeSnapshot, currentPlanning } from '../src/travel/model.js';
import { weatherRisk, tripText, readTransit, transit } from '../src/travel/trip-tools.js';
import { printDocument } from '../src/travel/print.js';

test('print preview escapes itinerary input, preserves Vietnamese and separates days',()=>{
  const trip={...clone(DEMO_TRIP),name:'<script>alert(1)</script> · Sài Gòn'};
  const html=printDocument(trip,PLACES);
  assert.doesNotMatch(html,/<script>/);
  assert.match(html,/Sài Gòn/);
  assert.equal(html.match(/<section>/g).length,trip.dayCount);
  assert.match(html,/Lịch minh họa/);
  assert.match(html,/size:A4/);
});
test('expense changes, a late departure and a new transport leg invalidate cached routes',()=>{
  const trip=clone(DEMO_TRIP);
  trip.planning={summary:{},snapshot:routeSnapshot(trip)};
  assert.ok(currentPlanning(trip));
  for(const change of [t=>t.expenses={reserve:5000},t=>t.days[0].startDelay=5,t=>t.days[0].stops[0].delayAfter=10,t=>t.days[0].transit=[{mode:'metro'}]]) {
    const next=clone(trip);change(next);assert.equal(currentPlanning(next),null);
  }
});
test('rain probability follows the hours occupied by each visit and ignores missing values',()=>{
  const date='2026-12-14';
  const day={stops:[{arrival:'08:45',departure:'10:00'},{arrival:'10:00',departure:'10:40'},{arrival:'11:00',departure:'12:00'}]};
  const hourly={time:['08','09','10','11'].map(t=>date+'T'+t+':00'),precipitation_probability:[15,65,80,null]};
  assert.deepEqual(weatherRisk(day,hourly,date).map(r=>r.risk),[65,80,null]);
});
test('shared summary omits origin coordinates and private notes',()=>{
  const trip=clone(DEMO_TRIP);
  const text=tripText(trip,PLACES);
  assert.ok(!text.includes(trip.notes) && !text.includes(String(trip.origin.lat)));
  assert.match(text,/Ngày 3/);
});
test('transit requires a complete leg, accepts zero fare and uses both endpoints',()=>{
  const trip=clone(DEMO_TRIP),day=daySummary(trip,0,PLACES);
  assert.match(transit(day,trip,0),/travelmode=transit/);
  const data=new FormData();data.set('service0','bus');
  assert.throws(()=>readTransit(data,trip.days[0]),/Nhập đủ/);
  data.set('km0','2');data.set('minutes0','18');data.set('fare0','0');
  assert.deepEqual(readTransit(data,trip.days[0]),[{mode:'bus',start:'@origin',end:'post-office',km:2,minutes:18,fare:0}]);
});