import { DEFAULT_ORIGIN, DEMO_TRIP, PLACES, DATASET } from './data.js';

export const STORAGE_KEY = 'saigon-stories.frontend.v1';
export const clone = (value) => JSON.parse(JSON.stringify(value));
export const normalizeText = (value = '') => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
export const money = (value) => `${new Intl.NumberFormat('vi-VN').format(value || 0)}đ`;
export const distanceKm = (a, b) => {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
};
export const timeText = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(Math.round(minutes) % 60).padStart(2, '0')}`;
export function dateLabel(date, offset = 0, options = { day: 'numeric', month: 'long' }) {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + offset);
  return value.toLocaleDateString('vi-VN', options);
}
export function initialState() {
  return { version: 1, favorites: ['post-office', 'bach-dang'], trips: [clone(DEMO_TRIP)], user: null, customPlaces: [], hiddenPlaces: [], draft: null };
}
export function loadState(storage) {
  try {
    const state = JSON.parse(storage.getItem(STORAGE_KEY));
    if (state?.version === 1 && Array.isArray(state.trips) && Array.isArray(state.favorites)) return { ...initialState(), ...state, user: null };
  } catch { /* Storage can be unavailable; keep the frontend usable in memory. */ }
  return initialState();
}
export function saveState(storage, state) {
  try { storage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; } catch { return false; }
}
export function getPlaces(state) { return [...new Map([...PLACES, ...(state.customPlaces || [])].map((place) => [place.id, place])).values()].filter((place) => !state.hiddenPlaces.includes(place.id)); }
export function filterPlaces(places, { query = '', category = 'Tất cả', area = 'Tất cả', free = false, meal = '', maxBudget = '', vegetarian = false } = {}) {
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  return places.filter((place) => {
    const haystack = normalizeText([place.name, ...(place.aliases || []), place.category, place.area, ...place.tags, place.description].join(' '));
    return words.every((word) => haystack.includes(word)) && (category === 'Tất cả' || place.category === category || category === 'Chụp ảnh' && place.photoSpot)
      && (area === 'Tất cả' || place.area === area) && (!free || place.price === 0)
      && (!meal || place.restaurant?.mealTypes?.includes(meal))
      && (maxBudget === '' || maxBudget == null || (place.category === 'Ẩm thực' && (place.restaurant?.budgetByMeal?.[meal]?.max ?? place.price) != null && (place.restaurant?.budgetByMeal?.[meal]?.max ?? place.price) <= Number(maxBudget)))
      && (!vegetarian || place.restaurant?.dietaryOptions?.vegetarianAvailable);
  });
}
export function routeSnapshot(trip) {
  const snapshot = Object.fromEntries(['startDate', 'dayCount', 'dailyKm', 'totalKm', 'budget', 'travelers', 'startTime', 'endTime', 'modes'].map((key) => [key, trip[key]]).concat([
    ['origin', { lat: trip.origin.lat, lng: trip.origin.lng }],
    ['destination', { lat: (trip.destination || trip.origin).lat, lng: (trip.destination || trip.origin).lng }],
    ['days', trip.days.map((day) => ({ limitKm: day.limitKm || trip.dailyKm, stops: day.stops.map((stop) => ({ id: stop.id, placeId: stop.placeId, mode: stop.mode, skipped: stop.status === 'skipped' })), ...(day.returnMode != null ? { returnMode: day.returnMode } : {}) }))],
  ]));
  if (trip.expenses) snapshot.expenses = trip.expenses;
  if (trip.interests?.length) snapshot.interests = [...trip.interests];
  if (trip.clusterRadiusKm != null) snapshot.clusterRadiusKm = trip.clusterRadiusKm;
  if (trip.activityPreferences?.length) snapshot.activityPreferences = trip.activityPreferences.map((p) => ({ placeId: p.placeId, durationMinutes: p.durationMinutes ?? null, timeWindow: p.timeWindow ?? null, includeInternalBreaks: p.includeInternalBreaks ?? true }));
  for (const [key, value] of Object.entries({regionPolicy:'prefer',experienceMode:'diverse',pace:'active',dayRhythm:null})) if ((trip[key] ?? value) !== value) snapshot[key] = trip[key];
  snapshot.days.forEach((day,i) => { if (trip.days[i].transit?.length) day.transit=trip.days[i].transit; });
  snapshot.days.forEach((day,i) => { if (trip.days[i].startDelay) day.startDelay = trip.days[i].startDelay; });
  snapshot.days.forEach((day,i) => day.stops.forEach((stop,j) => {
    if (trip.days[i].stops[j].delayAfter) stop.delayAfter = trip.days[i].stops[j].delayAfter;
    for (const key of ['mealType','period']) if (trip.days[i].stops[j][key] != null) stop[key] = trip.days[i].stops[j][key];
  }));
  return snapshot;
}
export function currentPlanning(trip) {
  if (trip.planning?.activityVersion && trip.planning.activityVersion !== DATASET.activityVersion) return null;
  if (!trip.planning?.summary) return null;
  const snapshot = routeSnapshot(trip);
  // Older validated routes predate scoring. Keep their geometry until the next recalculation.
  if (!('quality' in trip.planning.summary) && !trip.planning.snapshot?.interests) delete snapshot.interests;
  return JSON.stringify(snapshot) === JSON.stringify(trip.planning.snapshot) ? trip.planning : null;
}
export function daySummary(trip, dayIndex, places = PLACES) {
  const planning = currentPlanning(trip);
  if (planning) {
    const day = planning.summary.days[dayIndex];
    const stops = day.stops.map((stop) => ({ ...stop, ...trip.days[dayIndex].stops.find((s) => s.id === stop.id), place: places.find((p) => p.id === stop.placeId) })).filter((s) => s.place);
    return { ...day, stops, finished: stops.filter((s) => s.status === 'done').length };
  }
  const [hour, minute] = (trip.startTime || '08:30').split(':').map(Number);
  let clock = hour * 60 + minute + (trip.days[dayIndex]?.startDelay || 0);
  let origin = trip.origin || DEFAULT_ORIGIN;
  let km = 0, travel = 0, cost = 0, unknownCosts = 0;
  const stops = [];
  for (const stop of trip.days[dayIndex]?.stops || []) {
    const place = places.find((item) => item.id === stop.placeId);
    if (!place || stop.status === 'skipped') continue;
    const distance = distanceKm(origin, place);
    // Frontend-only demonstration: straight-line distance and illustrative travel speeds.
    const minutes = Math.max(1, Math.ceil(distance / (stop.mode === 'driving' ? 22 : 4.5) * 60));
    km += distance; travel += minutes; clock += minutes;
    const preference = trip.activityPreferences?.find((p) => p.placeId === place.id);
    const durationMinutes = preference?.durationMinutes ?? place.activity?.duration?.suggestedMinutes ?? place.minutes;
    stops.push({ ...stop, place, distance, durationMinutes, travelMinutes: minutes, arrival: timeText(clock), departure: timeText(clock + durationMinutes) });
    clock += durationMinutes + (stop.delayAfter || 0);
    if (Number.isFinite(place.price)) cost += place.price;
    else unknownCosts++;
    origin = place;
  }
  const returnKm = distanceKm(origin, trip.origin || DEFAULT_ORIGIN);
  const returnMinutes = stops.length ? Math.ceil(returnKm / (trip.modes.includes('driving') ? 22 : 4.5) * 60) : 0;
  km += returnKm; travel += returnMinutes;
  const [endHour, endMinute] = (trip.endTime || '20:00').split(':').map(Number);
  return { stops, km, travel, cost: cost * trip.travelers, unknownCosts, returnKm, returnMinutes, end: timeText(clock + returnMinutes), timeExceeded: clock + returnMinutes > endHour * 60 + endMinute,
    finished: stops.filter((stop) => stop.status === 'done').length };
}
export function tripSummary(trip, places = PLACES) {
  const days = trip.days.map((_, index) => daySummary(trip, index, places));
  const km = days.reduce((sum, day) => sum + day.km, 0);
  const fixedCost = (trip.expenses?.roomPerNight || 0) * (trip.dayCount-1) + (trip.expenses?.reserve || 0);
  const cost = days.reduce((sum, day) => sum + day.cost, fixedCost);
  const violations = [];
  days.forEach((day, index) => {
    const dayLimit = trip.days[index].limitKm ?? trip.dailyKm;
    if (day.km > dayLimit) violations.push(`Ngày ${index + 1} vượt giới hạn ${dayLimit} km.`);
    if (day.timeExceeded) violations.push(`Ngày ${index + 1} vượt giờ kết thúc.`);
  });
  if (km > trip.totalKm) violations.push(`Tổng chuyến vượt giới hạn ${trip.totalKm} km.`);
  if (cost > trip.budget) violations.push('Chi phí điểm đến minh họa vượt ngân sách.');
  return { days, km, cost, unknownCosts: days.reduce((sum, day) => sum + day.unknownCosts, 0), violations, stops: days.reduce((sum, day) => sum + day.stops.length, 0), finished: days.reduce((sum, day) => sum + day.finished, 0) };
}
export function buildTrip(input, places = PLACES) {
  const dayCount = Number(input.dayCount), dailyKm = Number(input.dailyKm), totalKm = Number(input.totalKm);
  if (!Number.isInteger(dayCount) || dayCount < 1 || dayCount > 7) throw new Error('Số ngày phải từ 1 đến 7.');
  if (!input.startDate || !Number.isFinite(Date.parse(`${input.startDate}T12:00:00`))) throw new Error('Chọn ngày bắt đầu hợp lệ.');
  if (![dailyKm, totalKm, Number(input.budget)].every((value) => Number.isFinite(value) && value > 0)) throw new Error('Giới hạn km và ngân sách phải lớn hơn 0.');
  if (!Array.isArray(input.modes) || !input.modes.length) throw new Error('Chọn ít nhất một phương tiện.');
  if (input.startTime >= input.endTime) throw new Error('Giờ kết thúc cần sau giờ bắt đầu.');
  const trip = { ...clone(DEMO_TRIP), ...input, id: `trip-${crypto.randomUUID()}`, dayCount, dailyKm, totalKm, budget: Number(input.budget), travelers: Number(input.travelers), status: 'planned',
    origin: clone(DEFAULT_ORIGIN), days: Array.from({ length: dayCount }, (_, index) => ({ id: `day-${index + 1}`, stops: [] })) };
  const interests = input.interests || [];
  const candidates = places.filter((place) => !place.isStay && !place.experience && Number.isFinite(place.lat) && Number.isFinite(place.lng)).sort((a, b) => Number(interests.includes(b.category)) - Number(interests.includes(a.category)));
  candidates.forEach((place, index) => {
    const dayIndex = index % dayCount;
    const stops = trip.days[dayIndex].stops;
    if (stops.length >= 4) return;
    const stop = { id: crypto.randomUUID(), placeId: place.id, status: 'pending', mode: input.modes.includes('driving') && index % 3 === 2 ? 'driving' : input.modes[0], locked: false };
    stops.push(stop);
    if (tripSummary(trip, places).violations.length) stops.pop();
  });
  if (!trip.days.some((day) => day.stops.length)) throw new Error('Chưa tìm được lịch minh họa trong giới hạn này. Hãy tăng km, giờ hoặc ngân sách.');
  return trip;
}
export function interpretRequest(text) {
  const normalized = normalizeText(text);
  const result = {};
  const days = normalized.match(/(\d+)\s*ngay/);
  if (days) result.dayCount = Math.max(1, Math.min(7, Number(days[1])));
  const daily = normalized.match(/(\d+(?:[.,]\d+)?)\s*km\s*(?:\/\s*ngay|moi ngay|mot ngay)/);
  const total = normalized.match(/(\d+(?:[.,]\d+)?)\s*km\s*(?:ca chuyen|toan chuyen|\/\s*chuyen)/);
  if (daily) result.dailyKm = Number(daily[1].replace(',', '.'));
  if (total) result.totalKm = Number(total[1].replace(',', '.'));
  result.interests = [];
  if (/van hoa|lich su|bao tang/.test(normalized)) result.interests.push('Văn hóa');
  if (/an uong|am thuc|mon an/.test(normalized)) result.interests.push('Ẩm thực');
  if (/ca phe|cafe/.test(normalized)) result.interests.push('Cà phê');
  if (/ngoai troi|cong vien|di dao/.test(normalized)) result.interests.push('Ngoài trời');
  result.modes = [];
  if (/di bo/.test(normalized)) result.modes.push('walking');
  if (/taxi|o to/.test(normalized)) result.modes.push('driving');
  return result;
}
