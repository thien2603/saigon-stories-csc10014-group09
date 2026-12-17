"""Bounded OSRM table + route adapter. No straight-line or speed fallback."""
import asyncio
import math
import os
import time
import logging
from functools import lru_cache

import httpx

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.http_client import create_http_client
from app.core.routing_throttle import wait_for_routing_slot

logger = logging.getLogger(__name__)


class TravelRouting:
    def __init__(self, max_table_points=None):
        self._lock = asyncio.Lock()
        self._cache = {}
        self.max_table_points = int(max_table_points if max_table_points is not None else os.getenv('APP_TRAVEL_TABLE_MAX_POINTS', '64'))
        if not 2 <= self.max_table_points <= 64:
            raise ValueError('OSRM table batch size must be between 2 and 64.')

    async def _request(self, mode, service, points, params):
        profile = 'foot' if mode == 'walking' else 'car'
        base = os.getenv(f'APP_TRAVEL_{profile.upper()}_URL', f'{get_settings().routing_url}/routed-{profile}').rstrip('/')
        coords = ';'.join(f'{p["lng"]:.7f},{p["lat"]:.7f}' for p in points)
        key = (base, service, coords, tuple(sorted(params.items())))
        async with self._lock:
            cached = self._cache.get(key)
            if cached and cached[0] > time.monotonic():
                return cached[1]
            for attempt in range(2):
                await wait_for_routing_slot()
                response = None
                try:
                    async with create_http_client() as client:
                        timeout = get_settings().http_timeout_seconds
                        response = await client.get(f'{base}/{service}/v1/driving/{coords}', params=params,
                                                    timeout=httpx.Timeout(timeout, read=max(20, timeout)),
                                                    headers={'User-Agent': 'SaigonStories-LocalDemo/0.2 (OSRM travel planner)'})
                        # TooBig is a capacity response, not a lost connection.
                        # Let the table caller split only when the provider asks.
                        if response.status_code == 400:
                            body = response.json()
                            if service == 'table' and isinstance(body, dict) and body.get('code') == 'TooBig':
                                return body
                            if isinstance(body, dict) and body.get('code') == 'NoSegment':
                                raise AppError('Một vị trí chưa ghép được vào mạng đường trong phạm vi 200m. Hãy kiểm tra tọa độ điểm xuất phát/địa điểm; lịch cũ vẫn được giữ.',
                                               status_code=422, code='travel_routing_point_off_network')
                        response.raise_for_status()
                        data = response.json()
                    if not isinstance(data, dict) or data.get('code') not in ('Ok', 'NoRoute'):
                        raise ValueError('Invalid routing response')
                    break
                except (httpx.HTTPError, ValueError, TypeError) as exc:
                    status = response.status_code if response is not None else None
                    transient = isinstance(exc, httpx.TransportError) or status in (429, 502, 503, 504)
                    logger.warning('OSRM request failed: mode=%s service=%s points=%d attempt=%d reason=%s status=%s',
                                   mode, service, len(points), attempt + 1, type(exc).__name__, status)
                    if transient and attempt == 0:
                        retry_after = response.headers.get('Retry-After', '') if response is not None else ''
                        delay = min(5, max(1.2, int(retry_after))) if retry_after.isdigit() else 1.2
                        await asyncio.sleep(delay)
                        continue
                    if isinstance(exc, httpx.TimeoutException):
                        message, code = 'Dịch vụ định tuyến phản hồi quá chậm sau khi thử lại. Hãy thử lại sau; lịch cũ vẫn được giữ.', 'travel_routing_timeout'
                    elif status == 429:
                        message, code = 'Dịch vụ định tuyến đang giới hạn số yêu cầu. Hãy chờ một lúc rồi thử lại; lịch cũ vẫn được giữ.', 'travel_routing_rate_limited'
                    else:
                        message, code = 'Chưa kết nối được dịch vụ định tuyến sau khi thử lại. Hãy kiểm tra mạng hoặc thử lại sau; lịch cũ vẫn được giữ.', 'travel_routing_unavailable'
                    raise AppError(message, status_code=503, code=code) from exc
            if len(self._cache) >= 64:
                self._cache.pop(next(iter(self._cache)))
            self._cache[key] = (time.monotonic() + 900, data)
            return data

    @staticmethod
    def measurement(value):
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0

    async def matrix(self, points, mode):
        if not 2 <= len(points) <= 128:
            raise ValueError('Routing matrix limited to 128 coordinates across batches.')
        return await self._matrix(points, mode, self.max_table_points)

    async def _matrix(self, points, mode, limit):
        if len(points) > limit:
            # Each square table supplies both directed cross-blocks. Split only
            # for a configured/provider capacity, not for the number of stops in a trip.
            result = [[None] * len(points) for _ in points]
            chunk_size = max(1, limit // 2)
            chunks = [list(range(i, min(i + chunk_size, len(points)))) for i in range(0, len(points), chunk_size)]
            for a, left in enumerate(chunks):
                for right in chunks[a:]:
                    indices = left if left is right else left + right
                    if len(indices) == 1:
                        result[indices[0]][indices[0]] = {'meters': 0, 'seconds': 0, 'mode': mode}
                        continue
                    table = await self._matrix([points[i] for i in indices], mode, limit)
                    for x, i in enumerate(indices):
                        for y, j in enumerate(indices):
                            result[i][j] = table[x][y]
            return result
        data = await self._request(mode, 'table', points, {'annotations': 'distance,duration', 'radiuses': ';'.join(['200'] * len(points))})
        if data.get('code') == 'TooBig':
            if len(points) <= 2:
                raise AppError('Dịch vụ định tuyến không chấp nhận bảng đường đi tối thiểu; lịch cũ vẫn được giữ.',
                               status_code=503, code='travel_routing_table_capacity')
            return await self._matrix(points, mode, max(2, min(limit // 2, len(points) - 1)))
        distances, durations = data.get('distances'), data.get('durations')
        size = len(points)
        if not all(isinstance(table, list) and len(table) == size and all(isinstance(row, list) and len(row) == size for row in table) for table in (distances, durations)):
            raise AppError('Dịch vụ định tuyến chưa cung cấp ma trận khoảng cách/thời gian hợp lệ.', status_code=503, code='invalid_travel_matrix')
        fallback = {tuple(cell) for cell in data.get('fallback_speed_cells', [])}
        result = []
        for i in range(size):
            row = []
            for j in range(size):
                d, t = distances[i][j], durations[i][j]
                if (i, j) in fallback or d is None or t is None:
                    row.append(None)
                elif not self.measurement(d) or not self.measurement(t):
                    raise AppError('Ma trận định tuyến có giá trị không hợp lệ.', status_code=503, code='invalid_travel_matrix')
                else:
                    row.append({'meters': d, 'seconds': t, 'mode': mode})
            result.append(row)
        return result

    async def route(self, start, end, mode):
        if start['lat'] == end['lat'] and start['lng'] == end['lng']:
            return {'meters': 0, 'seconds': 0, 'mode': mode, 'geometry': [[start['lng'], start['lat']], [end['lng'], end['lat']]]}
        data = await self._request(mode, 'route', [start, end], {'overview': 'simplified', 'geometries': 'geojson', 'radiuses': '200;200'})
        routes = data.get('routes') or []
        if not isinstance(routes, list) or routes and not isinstance(routes[0], dict):
            raise AppError('Dữ liệu đường đi thực tế không hợp lệ.', status_code=503, code='invalid_travel_geometry')
        if not routes:
            return None
        route = routes[0]
        geometry = route.get('geometry', {})
        coordinates = geometry.get('coordinates', [])
        if not (self.measurement(route.get('distance')) and self.measurement(route.get('duration')) and geometry.get('type') == 'LineString'
                and len(coordinates) >= 2 and all(isinstance(p, list) and len(p) >= 2 and all(isinstance(v, (float, int)) and math.isfinite(v) for v in p[:2]) and -180 <= p[0] <= 180 and -90 <= p[1] <= 90 for p in coordinates)):
            raise AppError('Dữ liệu đường đi thực tế không hợp lệ.', status_code=503, code='invalid_travel_geometry')
        return {'meters': route['distance'], 'seconds': route['duration'], 'mode': mode, 'geometry': coordinates}


@lru_cache
def get_travel_routing():
    return TravelRouting()
