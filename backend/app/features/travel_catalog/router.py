from fastapi import APIRouter, HTTPException, Query
from typing import Literal
from .service import load_catalog

router = APIRouter(prefix="/places", tags=["travel-catalog"])


@router.get("")
def places(q: str = Query(default="", max_length=200), category: str | None = None,
           meal: Literal['breakfast', 'lunch', 'dinner'] | None = None,
           max_budget: float | None = Query(default=None, ge=0, le=100_000_000), vegetarian: bool = False):
    catalog = load_catalog()
    items = catalog["places"]
    if q:
        import unicodedata
        def normalize(value):
            return "".join(c for c in unicodedata.normalize("NFD", value.casefold().replace("đ", "d")) if not unicodedata.combining(c))
        tokens = normalize(q).split()
        items = [p for p in items if all(token in normalize(" ".join([p["name"], *p.get("aliases", []), p["description"], p["category"], *p["tags"]])) for token in tokens)]
    if category:
        items = [p for p in items if p["category"] == category or category == "Chụp ảnh" and p["photoSpot"]]
    if meal:
        items = [p for p in items if meal in p.get('restaurant', {}).get('mealTypes', [])]
    if max_budget is not None:
        def upper_price(p):
            return p.get('restaurant', {}).get('budgetByMeal', {}).get(meal, {}).get('max', p.get('price'))
        items = [p for p in items if p['category'] == 'Ẩm thực' and upper_price(p) is not None and upper_price(p) <= max_budget]
    if vegetarian:
        items = [p for p in items if p.get('restaurant', {}).get('dietaryOptions', {}).get('vegetarianAvailable')]
    return {"version": catalog["version"], "attribution": catalog["attribution"], "items": items, "total": len(items),
            "demoNotice": catalog.get('demoNotice')}


@router.get("/{place_id}")
def place_detail(place_id: str):
    for place in load_catalog()["places"]:
        if place["id"] == place_id or place["datasetId"] == place_id:
            return place
    raise HTTPException(status_code=404, detail="Không tìm thấy địa điểm.")
