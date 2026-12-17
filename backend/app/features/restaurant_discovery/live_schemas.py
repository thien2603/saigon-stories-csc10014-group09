from datetime import datetime
from typing import Literal

from opening_hours import OpeningHours, ParserError
from pydantic import Field, HttpUrl, field_validator, model_validator

from app.features.restaurant_discovery.schemas import ApiModel, SortBy


class Point(ApiModel):
    lat: float = Field(ge=-85, le=85)
    lng: float = Field(ge=-180, le=180)


class Bounds(ApiModel):
    south: float = Field(ge=-85, le=85)
    west: float = Field(ge=-180, le=180)
    north: float = Field(ge=-85, le=85)
    east: float = Field(ge=-180, le=180)

    @model_validator(mode="after")
    def ordered(self):
        if self.south >= self.north or self.west >= self.east:
            raise ValueError("Khung bản đồ không hợp lệ.")
        return self


class SearchArea(ApiModel):
    mode: Literal["circle", "bbox"] = "circle"
    radius_km: float = Field(default=1, ge=0.2, le=5)
    bounds: Bounds | None = None

    @model_validator(mode="after")
    def requires_bounds(self):
        if self.mode == "bbox" and self.bounds is None:
            raise ValueError("Cần khung bản đồ để tìm theo vùng.")
        return self


class LiveSearchCriteria(ApiModel):
    query: str = Field(default="", max_length=100)
    search_center: Point
    search_area: SearchArea
    route_origin: Point | None = None
    budget_per_person: int | None = Field(default=None, ge=0, le=10_000_000)
    min_rating: float = Field(default=0, ge=0, le=5)
    open_now: bool = False
    sort_by: SortBy = SortBy.DISTANCE


class MenuDish(ApiModel):
    name: str = Field(min_length=1, max_length=120)
    price: int | None = Field(default=None, ge=0, le=10_000_000)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Tên món không được để trống.")
        return value


class RestaurantProfile(ApiModel):
    revision: int = Field(default=0, ge=0)
    menu: list[MenuDish] = Field(default_factory=list, max_length=200)
    price_per_person: int | None = Field(default=None, ge=0, le=10_000_000)
    opening_hours: str | None = Field(default=None, max_length=500)
    source_name: str = Field(default="Người dùng cung cấp", min_length=1, max_length=120)
    source_url: HttpUrl | None = None
    updated_at: datetime | None = None

    @field_validator("opening_hours")
    @classmethod
    def valid_hours(cls, value):
        if not value or not value.strip():
            return None
        try:
            OpeningHours(value)
        except (ParserError, ValueError, RuntimeError) as error:
            raise ValueError("Lịch mở cửa không hợp lệ. Ví dụ Mo-Su 06:00-21:00 hoặc 24/7.") from error
        return value.strip()


class ReviewInput(ApiModel):
    request_id: str = Field(min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9-]+$")
    rating: int = Field(ge=1, le=5)
    text: str = Field(default="", max_length=1000)


class LiveRestaurant(ApiModel):
    id: str
    provider: str = "osm"
    name: str
    category: str
    address: str = ""
    location: Point
    maps_url: str
    dishes: list[str] = Field(default_factory=list)
    menu: list[MenuDish] = Field(default_factory=list)
    menu_verified: bool = False
    menu_source: str | None = None
    profile_revision: int = 0
    profile_updated_at: datetime | None = None
    price_per_person: int | None = None
    rating: float | None = None
    review_count: int = 0
    rating_source: str = "Đánh giá trong ứng dụng"
    opening_hours: str | None = None
    opening_status: Literal["open", "closed", "unknown"] = "unknown"
    distance_km: float | None = None
    origin_distance_km: float | None = None
    travel_minutes: float | None = None
    route_distance_km: float | None = None
    route_status: str = "unavailable"
    pending_reasons: list[str] = Field(default_factory=list)
    query_match: str | None = None


class LiveSearchResponse(ApiModel):
    items: list[LiveRestaurant]
    pending: list[LiveRestaurant]
    total: int
    warnings: list[str] = Field(default_factory=list)


class RouteInput(ApiModel):
    origin: Point
    mode: Literal["driving", "walking", "cycling"] = "driving"


class RouteResult(ApiModel):
    route_status: Literal["ok", "no_route", "error"]
    travel_minutes: float | None = None
    route_distance_km: float | None = None
    route_mode: str
    route_provider: str = "OSRM / OpenStreetMap"
    message: str
