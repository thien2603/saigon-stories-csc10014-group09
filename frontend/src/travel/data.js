import fill from '../../../data/hcm-planning-fill.demo.v1.json' with { type: 'json' };
import schedules from '../../../data/hcm-schedules.v1.json' with { type: 'json' };
import dataset from '../../../data/hcm-places.v1.json' with { type: 'json' };
import activities from '../../../data/hcm-activities.v1.json' with { type: 'json' };
import restaurants from '../../../data/hcm-restaurants.demo.v1.json' with { type: 'json' };
import tourism from '../../../data/hcm-tourism.demo.v1.json' with { type: 'json' };
import resortRestaurants from '../../../data/hcm-resort-restaurants.demo.v1.json' with { type: 'json' };
import neighborhoodRestaurants from '../../../data/hcm-van-thanh-restaurants.demo.v1.json' with { type: 'json' };
import outlyingRestaurants from '../../../data/hcm-outlying-restaurants.demo.v1.json' with { type: 'json' };
import recreation from '../../../data/hcm-recreation.v1.json' with { type: 'json' };
import explorePlaces from '../../../data/hcm-explore.v1.json' with { type: 'json' };
// Source-backed catalog; decorative images and the sample trip are kept separate.
export const IMAGES = {
  skyline: '/images/saigon-skyline.jpg', river: '/images/saigon-river.jpg',
  post: '/images/saigon-post.jpg', food: '/images/vietnam-food.jpg',
};
export const CATEGORIES = ['Tất cả', 'Văn hóa', 'Ẩm thực', 'Cà phê', 'Ngoài trời', 'Chụp ảnh', 'Lưu trú', 'Vui chơi', 'Trải nghiệm'];
export const MAX_TRIP_DAYS = 4;
export const DAY_COLORS = ['#ee735d', '#7b9d8a', '#8c86b2', '#bd913f'];
const activityById = new Map(activities.places.map((p) => [p.id, p.activity]));
const includeDemo = import.meta.env?.VITE_TRAVEL_DEMO_RESTAURANTS !== 'false';
const includeTourism = import.meta.env?.VITE_TRAVEL_DEMO_TOURISM !== 'false';
const overlays = [...(includeDemo ? [restaurants] : []), ...(includeTourism ? [tourism] : []), ...(includeDemo ? [resortRestaurants, neighborhoodRestaurants, outlyingRestaurants] : [])];
const catalogOverlays = [...overlays, recreation, explorePlaces];
const overlayVersions = catalogOverlays.map((overlay) => `+${overlay.version}`).join('');
export const DATASET = { ...dataset,
  version: `${dataset.version}${overlayVersions}`,
  activityVersion: `${activities.version}${overlayVersions}`,
  demoNotice: overlays.map((overlay) => overlay.notice).join(' ') || null,
  places: [...dataset.places.map((p) => ({ ...p, activity: activityById.get(p.id) })), ...catalogOverlays.flatMap((overlay) => overlay.places)] };
DATASET.places = DATASET.places.map(place => {
  const spec = schedules[place.id];
  if (!spec) return place;
  const result = { ...place, ...spec };
  if (spec.hoursSource) result.sources = [...place.sources, { url: spec.hoursSource, accessedAt: '2026-12-14', supports: ['hours'] }];
  if (place.id === 'double-decker-bus') result.activity = { ...place.activity, duration: { ...place.activity.duration, minMinutes:75, suggestedMinutes:75, maxMinutes:75 } };
  return result;
});
if ((import.meta.env?.VITE_TRAVEL_DEMO_PLANNING ?? String(includeDemo)) === 'true') {
  DATASET.version += '+' + fill.version;
  DATASET.activityVersion += '+' + fill.version;
  DATASET.demoNotice = [DATASET.demoNotice,fill.notice].filter(Boolean).join(' ');
  DATASET.places = DATASET.places.map(place => {
    const spec = fill.profiles[place.id];
    if (!spec) return place;
    const result = { ...place, ...spec };
    if (spec.plannedDuration) result.activity = { ...place.activity, duration:spec.plannedDuration };
    if (spec.mealTypes) {
      const byMeal = Object.fromEntries(spec.mealTypes.map(m => [m,{recommended:place.minutes}]));
      result.restaurant = { ...place.restaurant, mealTypes:spec.mealTypes, budgetByMeal:spec.mealBudgets, visitDuration:{byMeal} };
    }
    if (['Trải nghiệm','Cà phê'].includes(place.category)) result.scheduleProfile=true;
    return result;
  });
}
export const PLACES = DATASET.places;
export const placeById = (id, places = PLACES) => places.find((place) => place.id === id);
export const DEFAULT_ORIGIN = { name: 'Điểm lưu trú ở trung tâm', lat: 10.7758, lng: 106.7004 };
export const DEMO_TRIP = {
  id: 'saigon-weekend', name: 'Một chút Sài Gòn, thật nhiều trải nghiệm', startDate: '2026-11-21',
  dayCount: 3, dailyKm: 20, totalKm: 45, budget: 1500000, travelers: 2,
  origin: DEFAULT_ORIGIN, modes: ['walking', 'driving'], startTime: '08:30', endTime: '20:00',
  interests: ['Văn hóa', 'Ẩm thực'], status: 'planned', notes: 'Đi chậm một chút, khám phá nhiều hơn một chút.',
  days: [
    { id: 'day-1', stops: ['post-office', 'book-street', 'independence', 'ben-thanh'].map((placeId, index) => ({ id: `s1-${index}`, placeId, status: 'pending', mode: index === 2 ? 'driving' : 'walking', locked: false })) },
    { id: 'day-2', stops: ['fine-arts', 'city-theatre', 'workshop', 'nguyen-hue', 'war-remnants'].map((placeId, index) => ({ id: `s2-${index}`, placeId, status: 'pending', mode: 'walking', locked: false })) },
    { id: 'day-3', stops: ['tao-dan', 'tan-dinh', 'pho-hoa'].map((placeId, index) => ({ id: `s3-${index}`, placeId, status: 'pending', mode: index === 2 ? 'driving' : 'walking', locked: false })) },
  ],
};
