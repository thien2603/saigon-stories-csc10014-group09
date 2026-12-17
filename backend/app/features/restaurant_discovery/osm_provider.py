import asyncio
import hashlib
import math
import time
from urllib.parse import urlencode

import httpx
import mapbox_vector_tile

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.http_client import create_http_client
from app.features.restaurant_discovery.live_schemas import LiveRestaurant, Point


CATEGORIES = {
    "restaurant": "Nhà hàng", "fast_food": "Đồ ăn nhanh",
    "cafe": "Cà phê", "food_court": "Khu ăn uống",
}


def distance_km(first: Point, second: Point) -> float:
    lat1, lat2 = math.radians(first.lat), math.radians(second.lat)
    delta_lat = lat2 - lat1
    delta_lng = math.radians(second.lng - first.lng)
    term = math.sin(delta_lat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(delta_lng / 2) ** 2
    return 6371.0088 * 2 * math.asin(math.sqrt(min(1, term)))


def inside_area(point, criteria):
    area = criteria.search_area
    if area.mode == "circle":
        return distance_km(point, criteria.search_center) <= area.radius_km
    bounds = area.bounds
    return bounds.south <= point.lat <= bounds.north and bounds.west <= point.lng <= bounds.east


def tiles_for_search(criteria, zoom=14):
    count = 2 ** zoom
    area = criteria.search_area
    if area.mode == "bbox":
        bounds = area.bounds
        south, west, north, east = bounds.south, bounds.west, bounds.north, bounds.east
        if distance_km(Point(lat=south, lng=west), Point(lat=north, lng=east)) > 25:
            raise AppError("Vùng bản đồ quá rộng. Hãy phóng to rồi tìm lại.")
    else:
        center = criteria.search_center
        delta = area.radius_km / 110
        longitude_delta = delta / math.cos(math.radians(abs(center.lat) + delta))
        south, north = center.lat - delta, center.lat + delta
        west, east = center.lng - longitude_delta, center.lng + longitude_delta
        if west < -180 or east > 180:
            raise AppError("Vùng tìm đi qua kinh tuyến 180°. Hãy chọn tâm khác.")

    def tile_x(lng):
        return min(count - 1, max(0, int((lng + 180) / 360 * count)))

    def tile_y(lat):
        return min(count - 1, max(0, int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * count)))

    left, right, top, bottom = tile_x(west), tile_x(east), tile_y(north), tile_y(south)
    if (right - left + 1) * (bottom - top + 1) > 36:
        raise AppError("Vùng tìm quá rộng để tải chi tiết. Hãy giảm bán kính hoặc phóng to.")
    return [(x, y, zoom) for x in range(left, right + 1) for y in range(top, bottom + 1)]


def decode_restaurants(data, tile):
    x, y, zoom = tile
    layer = mapbox_vector_tile.decode(data, default_options={"y_coord_down": True}).get("poi", {})
    extent = layer.get("extent", 4096)
    count = 2 ** zoom
    restaurants = []
    for feature in layer.get("features", []):
        tags = feature["properties"]
        category = CATEGORIES.get(tags.get("subclass")) or CATEGORIES.get(tags.get("class"))
        name = str(tags.get("name", "")).strip()
        if not category or not name or feature["geometry"]["type"] != "Point":
            continue
        pixel_x, pixel_y = feature["geometry"]["coordinates"]
        lng = (x + pixel_x / extent) / count * 360 - 180
        lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + pixel_y / extent) / count))))
        if not -85 <= lat <= 85 or not -180 <= lng <= 180:
            continue
        identity = hashlib.sha256(f"{name}|{lat:.5f}|{lng:.5f}".encode()).hexdigest()[:24]
        maps_url = "https://www.google.com/maps/search/?" + urlencode({"api": "1", "query": f"{name} gần {lat},{lng}"})
        restaurants.append(LiveRestaurant(
            id=f"osm-{identity}", name=name, category=category,
            location=Point(lat=lat, lng=lng), maps_url=maps_url,
        ))
    return restaurants


class OsmRestaurantProvider:
    def __init__(self):
        self._cache = {}
        self._template = None
        self._template_until = 0
        self._lock = asyncio.Lock()

    async def search(self, criteria):
        tiles = tiles_for_search(criteria)
        async with self._lock:
            try:
                async with create_http_client() as client:
                    if self._template_until < time.monotonic():
                        response = await client.get(get_settings().osm_tilejson_url)
                        response.raise_for_status()
                        self._template = response.json()["tiles"][0]
                        self._template_until = time.monotonic() + 3600

                    async def load(tile):
                        cached = self._cache.get(tile)
                        if cached and cached[0] > time.monotonic():
                            return cached[1]
                        x, y, zoom = tile
                        url = self._template.replace("{z}", str(zoom)).replace("{x}", str(x)).replace("{y}", str(y))
                        response = await client.get(url)
                        if response.status_code in (204, 404):
                            return []
                        response.raise_for_status()
                        items = decode_restaurants(response.content, tile)
                        if len(self._cache) >= 128:
                            self._cache.pop(next(iter(self._cache)))
                        self._cache[tile] = (time.monotonic() + 600, items)
                        return items

                    results = {}
                    for start in range(0, len(tiles), 6):
                        batches = await asyncio.gather(*(load(tile) for tile in tiles[start:start + 6]))
                        for items in batches:
                            for item in items:
                                results[item.id] = item.model_copy(deep=True)
                    return list(results.values())
            except (httpx.HTTPError, KeyError, ValueError, TypeError) as error:
                raise AppError("Chưa tải được quán từ OpenStreetMap. Hãy thử lại.", status_code=502, code="provider_error") from error
