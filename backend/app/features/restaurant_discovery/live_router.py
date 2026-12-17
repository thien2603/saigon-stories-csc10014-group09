from functools import lru_cache

from fastapi import APIRouter, Depends

from app.core.config import get_settings
from app.features.restaurant_discovery.live_schemas import (
    LiveSearchCriteria, LiveSearchResponse, RestaurantProfile, ReviewInput, RouteInput, RouteResult,
)
from app.features.restaurant_discovery.live_service import LiveRestaurantService
from app.features.restaurant_discovery.osm_provider import OsmRestaurantProvider
from app.features.restaurant_discovery.repository import RestaurantRepository
from app.features.restaurant_discovery.routing import RoutingProvider


router = APIRouter()


@lru_cache
def get_repository():
    return RestaurantRepository(get_settings().restaurant_db_path)


@lru_cache
def get_osm_provider():
    return OsmRestaurantProvider()


@lru_cache
def get_routing_provider():
    return RoutingProvider()


@router.post("/discover", response_model=LiveSearchResponse)
async def discover_restaurants(
    criteria: LiveSearchCriteria,
    repository=Depends(get_repository),
    provider=Depends(get_osm_provider),
):
    return await LiveRestaurantService(provider, repository).search(criteria)


@router.get("/{restaurant_id}/profile")
def restaurant_profile(restaurant_id: str, repository=Depends(get_repository)):
    return {
        "restaurant": repository.restaurant(restaurant_id),
        "profile": repository.profile(restaurant_id),
        "reviews": repository.reviews(restaurant_id),
    }


@router.put("/{restaurant_id}/profile", response_model=RestaurantProfile)
def update_restaurant_profile(restaurant_id: str, profile: RestaurantProfile, repository=Depends(get_repository)):
    return repository.save_profile(restaurant_id, profile)


@router.post("/{restaurant_id}/reviews", status_code=201)
def add_restaurant_review(restaurant_id: str, review: ReviewInput, repository=Depends(get_repository)):
    repository.add_review(restaurant_id, review)
    rating, count = repository.ratings()[restaurant_id]
    return {"rating": rating, "reviewCount": count, "ratingSource": "Đánh giá trong ứng dụng"}


@router.post("/{restaurant_id}/route", response_model=RouteResult)
async def restaurant_route(
    restaurant_id: str, request: RouteInput,
    repository=Depends(get_repository), routing=Depends(get_routing_provider),
):
    destination = repository.restaurant(restaurant_id).location
    return await routing.route(request.origin, destination, request.mode)
