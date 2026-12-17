import test from 'node:test';
import assert from 'node:assert/strict';
import { DATASET, PLACES, DEMO_TRIP } from '../src/travel/data.js';
import { clone, routeSnapshot, currentPlanning, daySummary } from '../src/travel/model.js';
import { activityFields, readActivityPreferences, activityTimeline } from '../src/travel/activity-ui.js';
import { durationLabel } from '../src/travel/catalog-ui.js';

test('source catalog exposes all activity profiles and labels half/full days honestly', () => {
  assert.equal(PLACES.filter((p) => p.activity && !p.isDemo).length, 70);
  assert.equal(PLACES.filter((p) => p.activity && p.isDemo).length, 43);
  assert.equal(PLACES.filter((p) => p.isStay && p.activity.duration === null).length, 10);
  assert.equal(PLACES.filter((p) => p.category === 'Trải nghiệm' && p.simulatedFields?.includes('minutes') && p.activity.duration.suggestedMinutes > 0).length, 8);
  assert.equal(durationLabel(PLACES.find((p) => p.id === 'ao-show-saigon')), '60 phút gợi ý');
  assert.match(durationLabel(PLACES.find((p) => p.id === 'suoi-tien')), /Cả ngày.*420/);
  assert.match(durationLabel(PLACES.find((p) => p.id === 'saigon-zoo')), /Nửa ngày.*240/);
});

test('activity form reads morning/afternoon, durations and optional contained breaks', () => {
  const data = new FormData();
  data.append('activityPlaceIds', 'saigon-zoo');
  data.set('activityDuration:saigon-zoo', '180');
  data.set('activityPart:saigon-zoo', 'morning');
  data.set('activityBreaks:saigon-zoo', 'on');
  assert.deepEqual(readActivityPreferences(data), [{ placeId: 'saigon-zoo', durationMinutes: 180,
    timeWindow: { start: '08:00', end: '12:00' }, includeInternalBreaks: true }]);
  data.set('activityPart:saigon-zoo', 'afternoon');
  data.delete('activityBreaks:saigon-zoo');
  assert.deepEqual(readActivityPreferences(data)[0].timeWindow, { start: '13:00', end: '18:00' });
  assert.equal(readActivityPreferences(data)[0].includeInternalBreaks, false);
  assert.match(activityFields(PLACES, { activityPreferences: readActivityPreferences(data) }), /13:00–18:00/);
});

test('custom activity windows survive editing a draft', () => {
  const prefs = [{ placeId: 'saigon-zoo', durationMinutes: 240, timeWindow: { start: '10:00', end: '17:00' } }];
  const html = activityFields(PLACES, { activityPreferences: prefs });
  assert.match(html, /value="custom" selected/);
  const data = new FormData();
  data.append('activityPlaceIds', 'saigon-zoo');
  data.set('activityDuration:saigon-zoo', '240');
  data.set('activityPart:saigon-zoo', 'custom');
  data.set('activityStart:saigon-zoo', '10:00');
  data.set('activityEnd:saigon-zoo', '17:00');
  assert.deepEqual(readActivityPreferences(data)[0].timeWindow, prefs[0].timeWindow);
});

test('each activity setting invalidates cached routes while legacy trips keep their identity', () => {
  const trip = clone(DEMO_TRIP);
  assert.ok(!Object.hasOwn(routeSnapshot(trip), 'activityPreferences'));
  trip.activityPreferences = [{ placeId: 'saigon-zoo', durationMinutes: 240 }];
  assert.deepEqual(routeSnapshot(trip).activityPreferences[0], { placeId: 'saigon-zoo', durationMinutes: 240, timeWindow: null, includeInternalBreaks: true });
  for (const change of [
    (p) => { p.durationMinutes = 420; },
    (p) => { p.timeWindow = { start: '13:00', end: '18:00' }; },
    (p) => { p.includeInternalBreaks = false; },
  ]) {
    const next = clone(trip);
    next.planning = { activityVersion: DATASET.activityVersion, snapshot: routeSnapshot(next), summary: { days: [] } };
    assert.ok(currentPlanning(next));
    change(next.activityPreferences[0]);
    assert.equal(currentPlanning(next), null);
  }
  trip.planning = { activityVersion: 'old-version', snapshot: routeSnapshot(trip), summary: { days: [] } };
  assert.equal(currentPlanning(trip), null);
});

test('timeline uses server duration and contains escaped break labels', () => {
  const trip = clone(DEMO_TRIP);
  const days = trip.days.map((_, i) => daySummary(trip, i));
  days[0].stops[0].durationMinutes = 420;
  days[0].stops[0].durationClass = 'full_day';
  days[0].stops[0].internalBlocks = [{ start: '12:00', end: '13:00', label: '<script>unsafe</script>', durationMinutes: 60 }];
  trip.planning = { activityVersion: DATASET.activityVersion, snapshot: routeSnapshot(trip), summary: { days } };
  const stop = daySummary(trip, 0).stops[0];
  assert.equal(stop.durationMinutes, 420);
  const html = activityTimeline(stop);
  assert.match(html, /12:00–13:00/);
  assert.match(html, /&lt;script&gt;/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /Đã nằm trong thời lượng/);
});
