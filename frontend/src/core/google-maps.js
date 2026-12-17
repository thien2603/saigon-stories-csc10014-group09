import { APP_CONFIG } from './config.js';

let loading;
let authenticationError;
export const GOOGLE_MAPS_AUTH_FAILURE = 'food-decision-google-maps-auth-failure';

export function loadGoogleMaps() {
  if (authenticationError) return Promise.reject(authenticationError);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const callback = 'foodDecisionMapsReady';
    const script = document.createElement('script');
    const url = new URL('https://maps.googleapis.com/maps/api/js');
    url.search = new URLSearchParams({
      key: APP_CONFIG.googleMapsApiKey, v: 'weekly', loading: 'async',
      language: 'vi', callback,
    });
    const timeout = window.setTimeout(fail, 15000);
    function fail() {
      window.clearTimeout(timeout);
      delete window[callback];
      script.remove();
      reject(new Error('Không tải được Google Maps. Hãy kiểm tra kết nối và cấu hình API key.'));
    }
    window[callback] = () => {
      window.clearTimeout(timeout);
      delete window[callback];
      resolve(window.google.maps);
    };
    window.gm_authFailure = () => {
      authenticationError = new Error('Google Maps từ chối API key. Kiểm tra API đã bật, địa chỉ website được cấp quyền và hạn mức.');
      window.dispatchEvent(new Event(GOOGLE_MAPS_AUTH_FAILURE));
      window.clearTimeout(timeout);
      reject(authenticationError);
    };
    script.src = url.href;
    script.async = true;
    script.onerror = fail;
    document.head.append(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
