import asyncio
import math
import time

import httpx

from app.core.config import get_settings
from app.core.http_client import create_http_client
from app.core.routing_throttle import wait_for_routing_slot
from app.features.restaurant_discovery.live_schemas import RouteResult


class RoutingProvider:
    def __init__(self):
        self._cache = {}
        self._lock = asyncio.Lock()
        self._last_call = 0

    async def route(self, origin, destination, mode):
        key = (origin.lat, origin.lng, destination.lat, destination.lng, mode)
        async with self._lock:
            cached = self._cache.get(key)
            if cached and cached[0] > time.monotonic():
                return cached[1]
            profile = {"driving": "car", "walking": "foot", "cycling": "bike"}[mode]
            url = f"{get_settings().routing_url}/routed-{profile}/route/v1/driving/{origin.lng},{origin.lat};{destination.lng},{destination.lat}"
            try:
                await wait_for_routing_slot()
                async with create_http_client() as client:
                    response = await client.get(url, params={"overview": "false", "radiuses": "200;200"})
                    response.raise_for_status()
                    data = response.json()
                routes = data.get("routes", [])
                if data.get("code") == "NoRoute" or not routes:
                    return RouteResult(route_status="no_route", route_mode=mode, message="Chưa tìm được đường đi phù hợp cho phương tiện này.")
                route = routes[0]
                duration, distance = route["duration"], route["distance"]
                if not all(isinstance(value, (int, float)) and math.isfinite(value) and value >= 0 for value in (duration, distance)):
                    raise ValueError("Invalid route measurements")
                result = RouteResult(
                    route_status="ok", route_mode=mode,
                    travel_minutes=round(duration / 60, 1), route_distance_km=round(distance / 1000, 2),
                    message="Ước tính theo mạng đường OSM, chưa tính giao thông trực tiếp.",
                )
                if len(self._cache) >= 128:
                    self._cache.pop(next(iter(self._cache)))
                self._cache[key] = (time.monotonic() + 300, result)
                return result
            except (httpx.HTTPError, ValueError, KeyError, TypeError):
                return RouteResult(route_status="error", route_mode=mode, message="Dịch vụ định tuyến chưa phản hồi. Bạn có thể thử lại.")
