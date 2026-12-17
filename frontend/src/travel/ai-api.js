async function request(path, body) {
  let response;
  try {
    response = await fetch(`/api/v1/travel/ai${path}`, {
      method: body === undefined ? 'GET' : 'POST', credentials:'include', signal:AbortSignal.timeout(220000),
      headers:{ Accept:'application/json', 'X-Saigon-Client':'web', ...(body === undefined ? {} : {'Content-Type':'application/json'}) },
      ...(body === undefined ? {} : {body:JSON.stringify(body)}),
    });
  } catch { throw new Error('Chưa kết nối được AI hoặc hết thời gian chờ. Chưa thay đổi lịch; hãy thử lại.'); }
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error?.message || 'AI chưa xử lý được yêu cầu. Chưa thay đổi dữ liệu.');
  return result;
}

export const status = () => request('/status');
export const interpret = (message, current) => {
  const keys = ['expenses','name','startDate','dayCount','dailyKm','totalKm','budget','travelers','startTime','endTime','modes','interests','clusterRadiusKm','requiredPlaceIds','regionPolicy','experienceMode','pace','dayRhythm','allowUnknownPrices'];
  return request('/interpret', { message, current:Object.fromEntries(keys.filter((key) => current[key] != null).map((key) => [key,current[key]])) });
};
export const chat = ({ planning: _displayCache, ...trip }, dayIndex, message, history, choices = []) => request('/assistant', { trip, dayIndex, message, history, choices });
