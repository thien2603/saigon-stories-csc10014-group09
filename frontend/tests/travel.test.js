import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, DEMO_TRIP, PLACES } from '../src/travel/data.js';
import { buildTrip, clone, currentPlanning, daySummary, distanceKm, filterPlaces, getPlaces, initialState, interpretRequest, loadState, routeSnapshot, saveState, tripSummary } from '../src/travel/model.js';
import { durationLabel, priceLabel } from '../src/travel/catalog-ui.js';

test('travel search combines accent-insensitive text, category, area and free filters', () => {
  const matches = filterPlaces(PLACES, { query: 'buu dien', category: 'Văn hóa', area: 'Trung tâm' });
  assert.deepEqual(matches.map((place) => place.id), ['post-office']);
  assert.equal(filterPlaces(PLACES, { query: 'buu dien', free: true }).length, 1);
  assert.deepEqual(filterPlaces(PLACES, { query: 'nguyen hue', free: true }).map((place) => place.id), ['nguyen-hue']);
  assert.equal(filterPlaces(PLACES, { query: 'buu dien', category: 'Ẩm thực' }).length, 0);
});

test('all explore categories have at least 10 places and source gaps are preserved', () => {
  assert.equal(PLACES.filter((place) => !place.isDemo).length, 70);
  assert.equal(new Set(PLACES.map((place) => place.id)).size, 113);
  assert.equal(PLACES.filter((place) => place.isStay).length, 10);
  assert.ok(PLACES.every((place) => place.sources[0].url.startsWith('https://') && place.checkedAt));
  assert.ok(PLACES.every((place) => place.rating === null));
  assert.ok(PLACES.every(p=>Number.isFinite(p.lat) && Number.isFinite(p.lng)));
  assert.ok(PLACES.every(p=>p.isStay ? p.nightlyEstimate>0 : Number.isFinite(p.price)));
  assert.equal(PLACES.filter(p=>p.simulatedFields?.includes('pin')).length,20);
  assert.ok(PLACES.every((place) => !place.images.length || place.images.every((photo) => photo.author && photo.license && photo.sourceUrl && photo.url.startsWith('/images/places/'))));
  assert.ok(filterPlaces(PLACES, { category: 'Chụp ảnh' }).every((place) => place.photoSpot));
  for (const category of CATEGORIES.slice(1)) {
    assert.ok(filterPlaces(PLACES, { category }).length >= 10, category);
  }
});

test('bus aliases find one tour with boarding points and explicit ticket scope', () => {
  const [bus] = filterPlaces(PLACES, { query: 'xe bus 2 tang' });
  assert.equal(bus.id, 'double-decker-bus');
  assert.equal(bus.experience.boardingPoints.length, 2);
  assert.equal(bus.experience.routeGeometry, null);
  assert.equal(bus.coordinateSource.role, 'daytime_boarding_area');
  assert.match(priceLabel(bus), /người lớn/);
  assert.match(durationLabel(bus), /45–60/);
  const boat = PLACES.find((place) => place.id === 'saigon-waterbus');
  assert.match(priceLabel(boat), /khứ hồi/);
  assert.equal(boat.experience.durationMinutes, null);
  assert.equal(PLACES.find((place) => place.id === 'com-tam-ba-ghien').price, 105000);
  assert.equal(filterPlaces(PLACES, { category: 'Trải nghiệm' }).length, 10);
  assert.equal(filterPlaces(PLACES, { category: 'Vui chơi' }).length, 10);
});

test('reference map rejects ambiguous landmarks and sample builder excludes vehicle experiences', () => {
  const landmark = PLACES.find((place) => place.id === 'landmark-skyview');
  assert.ok(landmark.lng > 106.72 && landmark.lng < 106.73);
  assert.equal(PLACES.find((place) => place.id === 'ho-thi-ky').locationStatus, 'simulated');
  assert.equal(PLACES.find((place) => place.id === 'thien-hau').locationStatus, 'published_reference');
  const trip = buildTrip({ ...clone(DEMO_TRIP), dayCount: 3 });
  assert.ok(trip.days.every((day) => day.stops.every((stop) => !PLACES.find((place) => place.id === stop.placeId).experience)));
});

test('a stored profile cannot impersonate a server login', () => {
  const state = { ...initialState(), user: { id: 'forged', email: 'fake@example.com' } };
  assert.equal(loadState({ getItem: () => JSON.stringify(state) }).user, null);
});
test('frontend day distance includes the return to origin without rounding', () => {
  const trip = clone(DEMO_TRIP);
  trip.days = [{ stops: [{ id: 'one', placeId: PLACES[0].id, mode: 'walking', status: 'pending' }] }];
  const day = daySummary(trip, 0);
  assert.equal(day.km, distanceKm(trip.origin, PLACES[0]) * 2);
  assert.ok(day.returnMinutes > 0);
});
test('whole-trip cap is checked even when every day passes', () => {
  const trip = clone(DEMO_TRIP);
  const base = tripSummary(trip);
  trip.dailyKm = Math.max(...base.days.map((day) => day.km)) + 1;
  trip.totalKm = base.km - 0.001;
  const summary = tripSummary(trip);
  assert.ok(summary.violations.some((message) => message.includes('Tổng chuyến')));
  assert.ok(!summary.violations.some((message) => message.includes('Ngày')));
});
test('individual day overrides are independent of the default daily and trip caps', () => {
  const trip = clone(DEMO_TRIP);
  const before = tripSummary(trip);
  trip.days[1].limitKm = before.days[1].km - 0.001;
  const summary = tripSummary(trip);
  assert.equal(summary.violations.length, 1);
  assert.match(summary.violations[0], /Ngày 2/);
  assert.equal(trip.days[0].limitKm, undefined);
});
test('changing transport changes illustrative time while skipped stops leave the route', () => {
  const trip = clone(DEMO_TRIP);
  trip.days[0].stops.forEach((stop) => { stop.mode = 'walking'; });
  const walking = daySummary(trip, 0);
  trip.days[0].stops.forEach((stop) => { stop.mode = 'driving'; });
  const driving = daySummary(trip, 0);
  assert.equal(walking.km, driving.km);
  assert.ok(driving.travel < walking.travel);
  trip.days[0].stops[0].status = 'skipped';
  assert.equal(daySummary(trip, 0).stops.length, driving.stops.length - 1);
});
test('builder respects both caps and rejects a schedule with no eligible stop', () => {
  const input = { ...clone(DEMO_TRIP), dayCount: 2, dailyKm: 5, totalKm: 7 };
  const trip = buildTrip(input);
  assert.equal(trip.days.length, 2);
  assert.equal(tripSummary(trip).violations.length, 0);
  assert.throws(() => buildTrip({ ...input, dailyKm: 0.00001, totalKm: 0.00001 }), /Chưa tìm được/);
  assert.throws(() => buildTrip({ ...input, modes: [] }), /phương tiện/);
});
test('sample parser identifies independent daily and trip limits and mixed modes', () => {
  const parsed = interpretRequest('Đi 3 ngày, 20 km/ngày, 45 km toàn chuyến, thích văn hóa và ăn uống, đi bộ và taxi');
  assert.equal(parsed.dayCount, 3);
  assert.equal(parsed.dailyKm, 20);
  assert.equal(parsed.totalKm, 45);
  assert.deepEqual(parsed.modes, ['walking', 'driving']);
  assert.deepEqual(parsed.interests, ['Văn hóa', 'Ẩm thực']);
});
test('local admin edits override seeded records without duplication and can be hidden', () => {
  const state = initialState();
  state.customPlaces.push({ ...PLACES[0], name: 'Tên đã biên tập' });
  assert.equal(getPlaces(state).length, PLACES.length);
  assert.equal(getPlaces(state)[0].name, 'Tên đã biên tập');
  state.hiddenPlaces.push(PLACES[0].id);
  assert.equal(getPlaces(state).length, PLACES.length - 1);
});
test('storage failure keeps defaults and persistence round-trips progress', () => {
  assert.equal(loadState({ getItem() { throw new Error('denied'); } }).trips.length, 1);
  let raw;
  const storage = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
  const state = initialState();
  state.trips[0].days[0].stops[0].status = 'done';
  assert.equal(saveState(storage, state), true);
  assert.equal(loadState(storage).trips[0].days[0].stops[0].status, 'done');
  assert.equal(saveState({ setItem() { throw new Error('full'); } }, state), false);
});

test('server road metrics replace straight-line estimates and survive progress updates', () => {
  const trip = clone(DEMO_TRIP);
  const days = trip.days.map((_, i) => daySummary(trip, i));
  days.forEach((day) => { day.km = 12.345; day.travel = 42.8; day.stops = day.stops.map(({ place, ...stop }) => stop); });
  trip.dailyKm = 20; trip.totalKm = 50;
  trip.planning = { snapshot: routeSnapshot(trip), summary: { days } };
  assert.equal(daySummary(trip, 0).km, 12.345);
  assert.equal(daySummary(trip, 0).travel, 42.8);
  assert.equal(tripSummary(trip).km, 12.345 * 3);
  trip.days[0].stops[0].status = 'done';
  assert.ok(currentPlanning(trip));
  assert.equal(daySummary(trip, 0).finished, 1);
});

test('route changes invalidate cached geometry and metrics without destroying the old plan', () => {
  const trip = clone(DEMO_TRIP);
  trip.planning = { snapshot: routeSnapshot(trip), summary: { days: [] } };
  const cached = clone(trip.planning);
  trip.days[0].stops[0].mode = 'driving';
  assert.equal(currentPlanning(trip), null);
  assert.deepEqual(trip.planning, cached);
  trip.days[0].stops[0].mode = 'walking';
  assert.ok(currentPlanning(trip));
  trip.totalKm--;
  assert.equal(currentPlanning(trip), null);
});

test('radius policy participates in cache identity while old trips keep their original identity', () => {
  const trip = clone(DEMO_TRIP);
  assert.ok(!Object.hasOwn(routeSnapshot(trip), 'clusterRadiusKm'));
  trip.clusterRadiusKm = 3;
  trip.planning = { snapshot: routeSnapshot(trip), summary: { days: [] } };
  assert.equal(routeSnapshot(trip).clusterRadiusKm, 3);
  assert.ok(currentPlanning(trip));
  trip.clusterRadiusKm = 4;
  assert.equal(currentPlanning(trip), null);
});

test('return transport selected by the optimizer participates in cache identity', () => {
  const trip = clone(DEMO_TRIP);
  trip.days[0].returnMode = 'walking';
  trip.planning = { snapshot: routeSnapshot(trip), summary: { days: [] } };
  assert.ok(currentPlanning(trip));
  assert.equal(routeSnapshot(trip).days[0].returnMode, 'walking');
  trip.days[0].returnMode = 'driving';
  assert.equal(currentPlanning(trip), null);
});
