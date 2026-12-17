async function call(path, body) {
  let response;
  try {
    response = await fetch(`/api/v1/travel${path}`, {
      method: 'POST', credentials: 'include', signal: AbortSignal.timeout(path === '/plans/compare' ? 220000 : 100000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Chưa kết nối được bộ lập lịch hoặc đã hết thời gian chờ. Kiểm tra backend và thử lại; lịch cũ vẫn được giữ.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error?.message || (Array.isArray(result?.detail) ? result.detail.map((d) => `${d.loc.slice(1).join('.')}: ${d.msg}`).join(' · ') : 'Chưa tạo được lịch. Hãy thử lại.'));
  if (path === '/plans/compare' && result?.options?.length) return result.options;
  if (!result?.trip || !['tentative', 'ready'].includes(result.status)) throw new Error(result?.issues?.join(' ') || 'Chưa tìm được lịch trong giới hạn.');
  return result.trip;
}
export const generatePlan = (input) => call('/plans', input);
export const validatePlan = ({ planning: _displayCache, ...trip }) => call('/plans/validate', trip);
export const regroupPlan = ({ planning: _displayCache, ...trip }, clusterRadiusKm) => call('/plans/regroup', { trip, clusterRadiusKm });
export const optimizePlan = ({ planning: _displayCache, ...trip }, { dayIndex = null, keepModes = true } = {}) => call('/plans/optimize', { trip, dayIndex, keepModes });

export const comparePlans = input => call('/plans/compare',input);
export const adjustDelay = ({ planning: _cache, ...trip },dayIndex,minutes,allowSkip) => call('/plans/delay',{trip,dayIndex,minutes,allowSkip});
