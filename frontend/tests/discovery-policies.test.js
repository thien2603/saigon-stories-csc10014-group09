import test from 'node:test';
import assert from 'node:assert/strict';
import { discoveryFields, discoveryPanel, readRhythm, rhythmPanel, optionCards, rhythmFields, defaultRhythm, prepareMealDraft } from '../src/travel/discovery-ui.js';
import { clone, currentPlanning, routeSnapshot } from '../src/travel/model.js';
import { DEMO_TRIP } from '../src/travel/data.js';

test('region, experience and pace selectors retain deliberate choices', () => {
  const html=discoveryFields({regionPolicy:'distinct',experienceMode:'theme',pace:'relaxed'});
  assert.match(html,/value="distinct" selected/);
  assert.match(html,/value="theme" selected/);
  assert.match(html,/value="relaxed" selected/);
});

test('day report explains the selected pace, count and underfilled days', () => {
  const html=discoveryPanel({discovery:{region:{name:'Trung tâm'},experienceTypes:['Bảo tàng'],mainVisits:2,fullDay:false}},{pace:'balanced'});
  assert.match(html,/Vừa phải.*2\/3/);
  assert.match(html,/Chưa đủ số điểm/);
  const full=discoveryPanel({discovery:{region:null,experienceTypes:['Vui chơi'],mainVisits:1,fullDay:true}},{pace:'active'});
  assert.match(full,/Một hoạt động chính cả ngày/);
  assert.ok(!full.includes('Chưa đủ số điểm'));
});

test('rhythm reads explicit venues, unknown costs, rest and evening without inventing values', () => {
  const data=new FormData();
  assert.equal(readRhythm(data),null);
  data.set('rhythmEnabled','on'); data.append('mealEnabled','lunch');
  data.set('mealStart:lunch','11:30');data.set('mealEnd:lunch','13:00');data.set('mealDuration:lunch','45');
  data.set('mealVenue:lunch','nearby');data.set('mealCost:lunch','');data.set('eveningEnabled','on');
  assert.deepEqual(readRhythm(data),{meals:[{kind:'lunch',start:'11:30',end:'13:00',durationMinutes:45,venue:'nearby',estimatedCostPerPerson:null}],rest:null,evening:true});
});

test('every discovery setting and meal purpose invalidate route caches', () => {
  for(const [key,value] of Object.entries({regionPolicy:'distinct',experienceMode:'theme',pace:'relaxed',dayRhythm:{meals:[],rest:null,evening:true}})) {
    const trip=clone(DEMO_TRIP);trip.planning={snapshot:routeSnapshot(trip),summary:{days:[]}};
    trip[key]=value;assert.equal(currentPlanning(trip),null);
  }
  const trip=clone(DEMO_TRIP);trip.planning={snapshot:routeSnapshot(trip),summary:{days:[]}};
  trip.days[0].stops[0].mealType='lunch';assert.equal(currentPlanning(trip),null);
});

test('rhythm distinguishes sourced restaurant visits from user-arranged contained breaks', () => {
  const html=rhythmPanel({stops:[{mealType:'lunch',arrival:'12:00',departure:'12:45',place:{name:'Quán <test>'}}],scheduleBlocks:[{start:'13:00',end:'13:30',kind:'rest',label:'Nghỉ trưa',contained:true}]});
  assert.match(html,/12:00–12:45/); assert.match(html,/Quán &lt;test&gt;/); assert.match(html,/trong hoạt động dài/);
});

test('alternative cards show real deltas, retained points and accessible preview actions', () => {
  const html=optionCards([{index:2,description:'Đổi điểm <test>',metrics:{deltaKm:-1.234,deltaMinutes:20,afterKnownCost:50000,unknownCosts:1},changes:{kept:['Quán ăn']}}]);
  assert.match(html,/-1.23 km/);assert.match(html,/\+20 phút/);assert.match(html,/còn thiếu giá/);assert.match(html,/Giữ: Quán ăn/);
  assert.match(html,/preview-ai-option/);assert.match(html,/&lt;test&gt;/);
});

test('untrusted saved draft values are escaped in rhythm form attributes', () => {
  const html=rhythmFields({dayRhythm:{meals:[{kind:'lunch',start:'"><img src=x onerror=alert(1)>',end:'13:00',durationMinutes:45,venue:'provided'}],rest:null,evening:false}});
  assert.ok(!html.includes('<img'));
  assert.match(html,/&lt;img/);
});

test('new and legacy drafts enable auto meals but explicit opt-out is retained', () => {
  const draft={startTime:'08:30',endTime:'20:00',dayRhythm:null};
  const ready=prepareMealDraft(draft);
  assert.equal(draft.dayRhythm,null);
  assert.deepEqual(ready.dayRhythm.meals.map((m) => m.kind),['breakfast','lunch','dinner']);
  assert.ok(ready.dayRhythm.meals.every((m) => m.venue==='auto'));
  assert.equal(prepareMealDraft({...draft,mealSetupVersion:1}).dayRhythm,null);
  const custom={meals:[],rest:null,evening:true};
  assert.equal(prepareMealDraft({...draft,dayRhythm:custom}).dayRhythm,custom);
});

test('default meals fit partial-day hours instead of adding breakfast after departure', () => {
  const afternoon=defaultRhythm({startTime:'14:00',endTime:'20:00'});
  assert.deepEqual(afternoon.meals.map((m) => m.kind),['dinner']);
  assert.equal(afternoon.rest,null);
  const night=defaultRhythm({startTime:'19:00',endTime:'23:00'});
  assert.equal(night.evening,true);
  assert.equal(night.meals[0].start,'19:00');
  assert.equal(night.meals[0].durationMinutes,30);
});

test('meal fallback is visible and never presented as a selected restaurant', () => {
  const html=rhythmPanel({stops:[],scheduleBlocks:[{kind:'breakfast',start:'08:30',end:'09:00',label:'Ăn sáng · cần tự sắp xếp (chưa chọn được quán)',needsArrangement:true,estimatedCostPerPerson:40000}]});
  assert.match(html,/meal-needs-arrangement/);
  assert.match(html,/chưa chọn được quán/);
  assert.ok(!html.includes('Đã tính tuyến và giờ của quán'));
});
