import { getJson, requestJson } from '../../core/api-client.js';
import { APP_CONFIG } from '../../core/config.js';
import { createMockCandidates } from './mock-data.js';
import { loadGoogleMaps } from '../../core/google-maps.js';
import { searchGoogleRestaurants } from './google-places.js';

export async function fetchRestaurants({ scenario = 'full', delayMs = 250, provider, context, signal } = {}) {
  if (provider === 'osm') {
    return requestJson(`${APP_CONFIG.apiBaseUrl}/restaurants/discover`, {
      method: 'POST', body: context, timeoutMs: 60000, signal,
    });
  }
  if (provider === 'google') {
    const maps = await loadGoogleMaps();
    try {
      return await searchGoogleRestaurants(await maps.importLibrary('places'), context);
    } catch {
      throw new Error('Google Places chưa trả được kết quả. Kiểm tra kết nối, quyền của API key và hạn mức rồi thử lại.');
    }
  }
  await new Promise((resolve) => window.setTimeout(resolve, delayMs));
  if (scenario === 'provider-error') {
    throw new Error('Nguồn dữ liệu đang không khả dụng (tình huống demo).');
  }
  const data = await getJson(APP_CONFIG.demoRestaurantDataUrl);

  if (!Array.isArray(data)) {
    throw new Error('Dữ liệu quán ăn không đúng định dạng mong đợi.');
  }

  return createMockCandidates(data, scenario);
}

function restaurantUrl(id, action) {
  return `${APP_CONFIG.apiBaseUrl}/restaurants/${encodeURIComponent(id)}/${action}`;
}

export function fetchRestaurantProfile(id) {
  return getJson(restaurantUrl(id, 'profile'));
}

export function saveRestaurantProfile(id, profile) {
  return requestJson(restaurantUrl(id, 'profile'), { method: 'PUT', body: profile });
}

export function submitRestaurantReview(id, review) {
  return requestJson(restaurantUrl(id, 'reviews'), { method: 'POST', body: review });
}

export function fetchRestaurantRoute(id, origin, mode) {
  return requestJson(restaurantUrl(id, 'route'), { method: 'POST', body: { origin, mode }, timeoutMs: 20000 });
}
