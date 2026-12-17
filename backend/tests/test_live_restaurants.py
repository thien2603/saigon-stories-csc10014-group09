import asyncio
from datetime import datetime, timezone
from contextlib import asynccontextmanager

import httpx
import mapbox_vector_tile
import pytest
from fastapi.testclient import TestClient

from app.core.errors import AppError
from app.features.restaurant_discovery.live_router import get_osm_provider, get_repository
from app.features.restaurant_discovery import routing
from app.features.restaurant_discovery.live_schemas import (
    LiveRestaurant, LiveSearchCriteria, Point, RestaurantProfile, ReviewInput,
)
from app.features.restaurant_discovery.live_service import LiveRestaurantService
from app.features.restaurant_discovery.repository import RestaurantRepository
from app.features.restaurant_discovery.osm_provider import decode_restaurants
from app.main import create_app


class Source:
    async def search(self, criteria):
        return [LiveRestaurant(
            id="test-restaurant", name="Quán Hoa Sen", category="Nhà hàng",
            location=Point(lat=10.7732, lng=106.6981),
            maps_url="https://www.google.com/maps/search/?api=1&query=Quan",
        )]


@pytest.fixture
def repository(tmp_path):
    return RestaurantRepository(str(tmp_path / "restaurants.sqlite3"))


def criteria(**changes):
    return LiveSearchCriteria.model_validate({
        "searchCenter": {"lat": 10.7731, "lng": 106.698},
        "searchArea": {"mode": "circle", "radiusKm": 1},
        **changes,
    })


def test_real_dish_search_uses_supplied_menu_and_keeps_verification_visible(repository):
    service = LiveRestaurantService(Source(), repository)
    initial = asyncio.run(service.search(criteria(query="bun bo")))
    assert initial.total == 0
    repository.save_profile("test-restaurant", RestaurantProfile.model_validate({
        "menu": [{"name": "Bún bò Huế", "price": 45000}],
        "sourceName": "Menu được cung cấp trong bài kiểm thử",
        "pricePerPerson": 55000, "openingHours": "24/7",
    }))
    repository.add_review("test-restaurant", ReviewInput(request_id="test-review-0001", rating=5, text="Test"))
    result = asyncio.run(service.search(criteria(
        query="BUN BO", budgetPerPerson=60000, minRating=4, openNow=True,
    )))
    assert result.total == 1
    assert not result.items
    candidate = result.pending[0]
    assert candidate.query_match == "menu"
    assert candidate.rating == 5
    assert candidate.review_count == 1
    assert candidate.opening_status == "open"
    assert candidate.travel_minutes is None
    assert any("xác minh" in reason for reason in candidate.pending_reasons)


def test_known_closed_or_expensive_restaurants_fail_filters(repository):
    service = LiveRestaurantService(Source(), repository)
    asyncio.run(service.search(criteria()))
    repository.save_profile("test-restaurant", RestaurantProfile(
        opening_hours="off", price_per_person=120000,
    ))
    assert asyncio.run(service.search(criteria(openNow=True))).total == 0
    assert asyncio.run(service.search(criteria(budgetPerPerson=50000))).total == 0


def test_missing_data_stays_pending_and_route_origin_is_independent(repository):
    result = asyncio.run(LiveRestaurantService(Source(), repository).search(criteria(
        minRating=4, budgetPerPerson=50000, openNow=True,
        routeOrigin={"lat": 10.78, "lng": 106.70},
    )))
    item = result.pending[0]
    assert item.rating is None and item.price_per_person is None
    assert len(item.pending_reasons) == 3
    assert item.origin_distance_km > item.distance_km
    assert asyncio.run(LiveRestaurantService(Source(), repository).search(criteria(
        searchArea={"mode": "bbox", "bounds": {"south": 10.78, "north": 10.79, "west": 106.70, "east": 106.71}},
    ))).total == 0


def test_profiles_are_persistent_and_conflicts_do_not_overwrite(repository):
    asyncio.run(LiveRestaurantService(Source(), repository).search(criteria()))
    saved = repository.save_profile("test-restaurant", RestaurantProfile(source_name="Nguồn đầu tiên"))
    assert saved.revision == 1
    with pytest.raises(AppError) as conflict:
        repository.save_profile("test-restaurant", RestaurantProfile(source_name="Nguồn ghi đè"))
    assert conflict.value.status_code == 409
    reopened = RestaurantRepository(repository.path)
    assert reopened.profile("test-restaurant").source_name == "Nguồn đầu tiên"


def test_review_retry_is_idempotent_and_edited_retry_is_rejected(repository):
    asyncio.run(LiveRestaurantService(Source(), repository).search(criteria()))
    review = ReviewInput(request_id="test-review-0001", rating=4)
    repository.add_review("test-restaurant", review)
    repository.add_review("test-restaurant", review)
    assert repository.ratings()["test-restaurant"] == (4, 1)
    with pytest.raises(AppError):
        repository.add_review("test-restaurant", review.model_copy(update={"rating": 1}))


def test_live_api_validates_inputs_and_saves_menu_through_normal_entry_points(repository):
    app = create_app()
    app.dependency_overrides[get_repository] = lambda: repository
    app.dependency_overrides[get_osm_provider] = lambda: Source()
    with TestClient(app) as client:
        response = client.post("/api/v1/restaurants/discover", json=criteria().model_dump(mode="json", by_alias=True))
        assert response.status_code == 200
        assert response.json()["items"][0]["id"] == "test-restaurant"
        profile = client.get("/api/v1/restaurants/test-restaurant/profile").json()
        assert profile["profile"]["revision"] == 0
        saved = client.put("/api/v1/restaurants/test-restaurant/profile", json={"menu": [{"name": "Bún bò", "price": 45000}]})
        assert saved.status_code == 200
        assert saved.json()["revision"] == 1
        assert client.put("/api/v1/restaurants/test-restaurant/profile", json={"openingHours": "invalid hours"}).status_code == 422
        assert client.post("/api/v1/restaurants/discover", json={"searchCenter": {"lat": 99, "lng": 106}}).status_code == 422
        assert client.post("/api/v1/restaurants/unknown/route", json={"origin": {"lat": 10.77, "lng": 106.69}}).status_code == 404


def test_opening_hours_use_vietnam_time_and_overnight_schedule(repository):
    service = LiveRestaurantService(Source(), repository)
    asyncio.run(service.search(criteria()))
    repository.save_profile("test-restaurant", RestaurantProfile(opening_hours="Mo-Su 22:00-02:00"))
    at_midnight_vietnam = datetime(2026, 11, 12, 17, 30, tzinfo=timezone.utc)
    result = asyncio.run(service.search(criteria(openNow=True), now=at_midnight_vietnam))
    assert result.pending[0].opening_status == "open"
    afternoon_vietnam = datetime(2026, 11, 12, 8, 0, tzinfo=timezone.utc)
    assert asyncio.run(service.search(criteria(openNow=True), now=afternoon_vietnam)).total == 0


@pytest.mark.parametrize("payload, expected", [
    ({"code": "Ok", "routes": [{"duration": 125, "distance": 1800}]}, "ok"),
    ({"code": "NoRoute", "routes": []}, "no_route"),
    ({"code": "Ok", "routes": [{"duration": -1, "distance": 1800}]}, "error"),
])
def test_route_returns_provider_measurements_or_explicit_failure(monkeypatch, payload, expected):
    def handle(request):
        assert "/routed-foot/" in str(request.url)
        return httpx.Response(200, json=payload)

    @asynccontextmanager
    async def http_client():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            yield client

    monkeypatch.setattr(routing, "create_http_client", http_client)
    result = asyncio.run(routing.RoutingProvider().route(
        Point(lat=10.7731, lng=106.698), Point(lat=10.775, lng=106.699), "walking",
    ))
    assert result.route_status == expected
    if expected == "ok":
        assert result.travel_minutes == 2.1
        assert result.route_distance_km == 1.8
    else:
        assert result.travel_minutes is None
        assert result.route_distance_km is None


def test_vector_decode_preserves_coordinates_and_only_returns_named_food_places():
    tile = mapbox_vector_tile.encode({
        "name": "poi",
        "features": [
            {"geometry": {"type": "Point", "coordinates": [2048, 2048]}, "properties": {"name": "Quán Test", "class": "restaurant"}},
            {"geometry": {"type": "Point", "coordinates": [2048, 2048]}, "properties": {"name": "Trường học", "class": "school"}},
        ],
    }, default_options={"y_coord_down": True})
    decoded = decode_restaurants(tile, (8192, 8192, 14))
    assert len(decoded) == 1
    assert decoded[0].name == "Quán Test"
    assert decoded[0].location.lng == pytest.approx(0.010986328125)
    assert decoded[0].location.lat == pytest.approx(-0.010986328057, abs=1e-9)
