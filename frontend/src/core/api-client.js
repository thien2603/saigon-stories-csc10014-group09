import { APP_CONFIG } from './config.js';

export async function requestJson(url, options = {}) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? APP_CONFIG.requestTimeoutMs,
  );

  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
    });

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      const message = data?.error?.message ?? (Array.isArray(data?.detail) ? data.detail.map((item) => item.msg).join(' ') : null);
      throw new Error(message || `Yêu cầu thất bại với mã ${response.status}.`);
    }

    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      if (options.signal?.aborted) throw error;
      throw new Error('Yêu cầu dữ liệu đã quá thời gian chờ.');
    }
    if (error instanceof TypeError) throw new Error('Chưa kết nối được backend. Hãy kiểm tra server API đang chạy ở cổng 8000.');
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function getJson(url, options = {}) {
  return requestJson(url, options);
}
