from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from opening_hours import OpeningHours, ParserError, State

from app.features.restaurant_discovery.algorithm import normalize_text
from app.features.restaurant_discovery.live_schemas import LiveSearchResponse
from app.features.restaurant_discovery.osm_provider import distance_km, inside_area


class LiveRestaurantService:
    def __init__(self, provider, repository):
        self.provider = provider
        self.repository = repository

    async def search(self, criteria, now=None):
        base = await self.provider.search(criteria)
        self.repository.remember(base)
        by_id = {item.id: item for item in base}
        profiles = self.repository.profiles()
        for restaurant_id in profiles:
            if restaurant_id not in by_id:
                by_id[restaurant_id] = self.repository.restaurant(restaurant_id)
        ratings = self.repository.ratings()
        query = normalize_text(criteria.query)
        items, pending = [], []
        for item in by_id.values():
            if not inside_area(item.location, criteria):
                continue
            profile = profiles.get(item.id)
            if profile:
                item.menu = profile.menu
                item.dishes = [dish.name for dish in profile.menu]
                item.price_per_person = profile.price_per_person
                item.menu_source = profile.source_name
                item.profile_revision = profile.revision
                item.profile_updated_at = profile.updated_at
                item.opening_hours = profile.opening_hours
                if profile.opening_hours:
                    try:
                        hours = OpeningHours(profile.opening_hours, timezone=ZoneInfo("Asia/Ho_Chi_Minh"))
                        local_now = (now or datetime.now(timezone.utc)).astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
                        state, _comment = hours.state(local_now)
                        item.opening_status = "open" if state == State.OPEN else "closed" if state == State.CLOSED else "unknown"
                    except (ParserError, ValueError, RuntimeError, TypeError):
                        item.opening_status = "unknown"
            if item.id in ratings:
                item.rating, item.review_count = ratings[item.id]
            menu_matches = [dish for dish in item.dishes if query in normalize_text(dish)]
            name_match = query in normalize_text(item.name)
            category_match = query in normalize_text(item.category)
            if query and not (menu_matches or name_match or category_match):
                continue
            item.query_match = "menu" if query and menu_matches else "name" if query and name_match else "category"
            if criteria.min_rating and item.rating is not None and item.rating < criteria.min_rating:
                continue
            if criteria.open_now and item.opening_status == "closed":
                continue
            if criteria.budget_per_person is not None and item.price_per_person is not None and item.price_per_person > criteria.budget_per_person:
                continue
            item.distance_km = distance_km(criteria.search_center, item.location)
            item.origin_distance_km = distance_km(criteria.route_origin, item.location) if criteria.route_origin else None
            reasons = []
            if criteria.budget_per_person is not None:
                reasons.append("Chi phí tham khảo do người dùng cung cấp, cần xác minh." if item.price_per_person is not None else "Chưa đủ giá để kiểm tra ngân sách.")
            if criteria.min_rating and item.rating is None:
                reasons.append("Chưa có đánh giá trong ứng dụng để kiểm tra rating.")
            if criteria.open_now and item.opening_status == "unknown":
                reasons.append("Chưa có lịch mở cửa để kiểm tra.")
            if criteria.open_now and item.opening_status == "open":
                reasons.append("Lịch mở cửa do người dùng cung cấp, cần xác minh.")
            if query and item.query_match == "menu":
                reasons.append("Menu do người dùng cung cấp, cần xác minh món với quán.")
            item.pending_reasons = reasons
            (pending if reasons else items).append(item)

        def sort_key(item):
            if criteria.sort_by == "rating":
                return (item.rating is None, -(item.rating or 0), item.distance_km)
            if criteria.sort_by == "recommended":
                return (item.rating is None, -((item.rating or 0) * 2 - item.distance_km * 0.35))
            return (item.distance_km,)

        warnings = []
        if query:
            warnings.append("Tìm trong tên, loại quán và menu đã được bổ sung. Các quán chưa có menu có thể chưa được tìm thấy theo món.")
        return LiveSearchResponse(
            items=sorted(items, key=sort_key), pending=sorted(pending, key=sort_key),
            total=len(items) + len(pending), warnings=warnings,
        )
