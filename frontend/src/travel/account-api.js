let csrfToken = null;

export class AccountError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method, credentials: 'include', signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json', 'X-Saigon-Client': 'web', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new AccountError('Chưa kết nối được máy chủ. Hãy kiểm tra backend ở cổng 8000 rồi thử lại.'); }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.error?.message || (Array.isArray(data?.detail) ? data.detail.map((item) => item.msg).join(' ') : null);
    throw new AccountError(message || 'Không thể hoàn thành yêu cầu. Hãy thử lại.', response.status);
  }
  if (data?.csrfToken) csrfToken = data.csrfToken;
  return data;
}

export async function getSession() {
  try { return await request('/auth/me'); }
  catch (error) { if (error.status === 401) { csrfToken = null; return null; } throw error; }
}
export const register = (body) => request('/auth/register', { method: 'POST', body });
export const login = (body) => request('/auth/login', { method: 'POST', body });
export const getLibrary = () => request('/me/library');
export const saveLibrary = (revision, data) => request('/me/library', { method: 'PUT', body: { revision, data } });
export async function logout() { await request('/auth/logout', { method: 'POST' }); csrfToken = null; }
