"""Build explicit demo fixtures and a shared overlay without rewriting source data."""

from __future__ import annotations

import copy
import csv
import io
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RESEARCH = ROOT / "data" / "research"
DATE = "2026-12-13"
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
WINDOWS = {"breakfast": (360, 600), "lunch": (660, 840), "dinner": (1020, 1290)}
DURATIONS = {"breakfast": 40, "lunch": 60, "dinner": 75}
COORDINATES = {
    "suoi-tien-food-station-120-xa-lo-ha-noi": (-0.0012, -0.0006),
    "nha-hang-long-phung-suoi-tien-120-xa-lo-ha-noi": (0.0007, -0.0008),
}

# These menus and budgets are authored examples, not claims about the businesses.
# ID: (main dish, second dish, example dish price, budget lower bound).
PROFILES = {
    "nha-hang-viet-pho-le-quy-don": ("Cơm phần cá kho", "Mì xào hải sản", 95000, 110000),
    "nha-hang-khoai-le-quy-don": ("Bún cá Nha Trang", "Cơm gà miền Trung", 70000, 90000),
    "nam-gio-chieu-ky-dong": ("Cơm chiên hải sản", "Mì xào bò", 95000, 140000),
    "quan-an-hue-o-xuan-nguyen-huu-cau": ("Bún bò Huế", "Bánh canh Nam Phổ", 55000, 60000),
    "a-giao-kitchen-tan-dinh": ("Cơm gà", "Mì thịt xá xíu", 55000, 65000),
    "cuc-gach-quan-dang-tat": ("Cơm cá kho tộ", "Cơm đậu hũ sốt cà", 90000, 120000),
    "the-gangs-da-kao": ("Cơm chiên bò", "Mì xào hải sản", 110000, 150000),
    "bun-rieu-ganh-cho-ben-thanh-le-thanh-ton": ("Bún riêu (cua, huyết, đậu hũ)", "Bún riêu đặc biệt", 55000, 65000),
    "tiem-an-cat-tuong-thu-khoa-huan": ("Cơm gà quay", "Mì hoành thánh", 65000, 75000),
    "goc-hue-nguyen-thai-binh": ("Bún bò Huế", "Cơm hến", 55000, 65000),
    "bep-me-in-nguyen-thai-binh": ("Cơm sườn nướng", "Cơm gà lá chanh", 85000, 110000),
    "quan-an-thap-cham-banh-can-hung-vuong": ("Bánh căn trứng", "Bánh căn tôm mực", 45000, 55000),
    "sup-cua-bong-bong-ca-co-lan-luong-nhu-hoc": ("Súp cua", "Súp cua bong bóng cá", 45000, 55000),
    "banh-cuon-nong-an-nhien-hoang-dieu-2": ("Bánh cuốn thịt", "Bánh cuốn trứng", 35000, 45000),
    "nha-hang-sepia-khong-tu": ("Cơm gà nướng", "Mì hải sản", 95000, 130000),
    "co-chang-quan-linh-trung": ("Cơm gà", "Mì xào bò", 55000, 65000),
    "bo-kho-co-mai-nguyen-thi-minh-khai": ("Hủ tiếu mềm bò kho", "Mì tươi bò kho", 59000, 70000),
    "banh-canh-he-bun-ca-phu-yen-18a-nguyen-thi-minh-khai": ("Bánh canh hẹ đặc biệt", "Bún cá chả cá", 50000, 60000),
    "bun-bo-hue-31-mac-dinh-chi": ("Bún bò Huế", "Bún bò giò heo", 55000, 65000),
    "an-nam-quan-nguyen-binh-khiem": ("Cơm gà miền Trung", "Bánh tráng cuốn thịt heo", 90000, 120000),
    "com-ga-hai-nam-95-97-au-co": ("Cơm Gà Xối Mỡ", "Cơm gà Hải Nam", 60000, 70000),
    "lang-nuong-nam-bo-49-hoa-binh": ("Cơm chiên hải sản", "Mì xào bò", 95000, 130000),
    "com-tam-khuong-cs3-67-hoa-binh": ("Cơm tấm sườn bì chả", "Cơm tấm gà nướng", 45000, 55000),
    "hanh-dung-com-chay-man-111-113-au-co": ("Cơm phần chay", "Cơm cá kho", 55000, 65000),
    "bun-bo-hue-ngoc-dung-504-506-hoang-huu-nam": ("Bún bò Huế", "Bún bò giò heo", 65000, 75000),
    "suoi-tien-food-station-120-xa-lo-ha-noi": ("Cơm gà", "Bún bò", 70000, 90000),
    "nha-hang-long-phung-suoi-tien-120-xa-lo-ha-noi": ("Cơm phần cá kho", "Cơm gà nướng", 85000, 110000),
}


def read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def minutes(value: str) -> int:
    hour, minute = map(int, value.split(":"))
    if not (0 <= hour <= 24 and 0 <= minute < 60 and (hour < 24 or minute == 0)):
        raise ValueError(f"Invalid time: {value}")
    return hour * 60 + minute


def clock(value: int) -> str:
    return f"{value // 60:02d}:{value % 60:02d}"


def interval(value: str) -> tuple[int, int]:
    start, end = map(minutes, value.split("-"))
    if start >= end:
        raise ValueError(f"Invalid opening interval: {value}")
    return start, end


def replace(record: dict, field: str, value: object) -> None:
    """Record provenance for each field that receives a synthetic value."""
    meta = record["demo"]
    if field not in meta["simulatedFields"]:
        meta["simulatedFields"].append(field)
        meta["originalFields"][field] = copy.deepcopy(record.get(field))
    record[field] = value


def build() -> dict:
    source_name = "hcm-restaurants.2026-12-13.selected.v4.json"
    batch_name = "hcm-restaurants-dam-sen-suoi-tien.2026-12-13.reviewed.json"
    source = read(RESEARCH / source_name)
    batch = read(RESEARCH / batch_name)
    original = {r["id"]: r for b in batch["batches"] for r in b["restaurants"]}
    anchor = next(p for p in read(ROOT / "data/hcm-places.v1.json")["places"] if p["id"] == "suoi-tien")
    result = copy.deepcopy(source)
    result["restaurants"] += [copy.deepcopy(original[rid]) for rid in COORDINATES]
    assert {r["id"] for r in result["restaurants"]} == set(PROFILES), "Review new/missing profiles explicitly."

    for record in result["restaurants"]:
        rid = record["id"]
        record["demo"] = {"enabled": True, "badge": "Dữ liệu demo — có thông tin giả lập", "simulatedFields": [], "originalFields": {}}
        if rid in COORDINATES:
            offset = COORDINATES[rid]
            location = {"lat": round(anchor["lat"] + offset[0], 7), "lng": round(anchor["lng"] + offset[1], 7),
                        "sourceUrl": None, "entranceVerified": False, "isSimulated": True, "status": "simulated",
                        "label": "Tọa độ giả lập — chỉ dùng demo"}
            replace(record, "location", location)
            replace(record, "geocoding", {"status": "simulated", "provider": "synthetic_demo_fixture", "matchConfidence": None})
            p1, p2 = map(math.radians, [anchor["lat"], location["lat"]])
            dl = math.radians(location["lng"] - anchor["lng"])
            distance = round(12742 * math.asin(math.sqrt(math.sin((p2-p1)/2)**2 + math.cos(p1)*math.cos(p2)*math.sin(dl/2)**2)), 3)
            replace(record, "distanceToAnchorKm", distance)
            replace(record, "distanceBasis", "simulated_great_circle")
            replace(record, "distanceAnchorId", "suoi-tien")
            replace(record, "distancesToAnchors", [{"anchorId": "suoi-tien", "km": distance, "basis": "simulated_great_circle", "isSimulated": True}])

        weekly = record.get("openingHours", {}).get("weekly", {})
        conflict = "conflict" in (record.get("verification") or {}).get("hoursStatus", "")
        if conflict or set(weekly) != set(DAYS) or not all(weekly.values()):
            # Explicit fixtures resolve missing/conflicting schedules only in this demo.
            if rid == "bun-bo-hue-ngoc-dung-504-506-hoang-huu-nam":
                slots = ["06:00-14:00", "16:00-21:00"]
            elif rid == "suoi-tien-food-station-120-xa-lo-ha-noi":
                slots = ["08:00-22:00"]
            elif record["mealTypes"] == ["lunch", "dinner"]:
                slots = ["10:00-22:00"]
            else:
                slots = ["06:30-14:00", "16:00-21:30"]
            replace(record, "openingHours", {"text": "Mon-Sun: " + ", ".join(slots) + " (giả lập)",
                    "weekly": {day: slots[:] for day in DAYS}, "sourceUrl": None, "isSimulated": True})

        main, second, dish_price, lower_budget = PROFILES[rid]
        items = copy.deepcopy(record.get("menuItems", []))
        for item in items:
            if item.get("price") is None:
                item.update({"price": dish_price, "currency": "VND", "unit": item.get("unit") or "phần",
                             "nameSourceUrl": item.get("sourceUrl"), "sourceUrl": None,
                             "priceIsSimulated": True, "priceStatus": "simulated", "priceLabel": "Giá giả lập"})
        for name, price, kind in [(main, dish_price, "main"), (second, dish_price + 10000, "main"), ("Trà đá (demo)", 5000, "drink")]:
            if not any(item["name"] == name for item in items):
                items.append({"name": name, "price": price, "currency": "VND", "unit": "ly" if kind == "drink" else "phần",
                              "kind": kind, "mealTypes": record["mealTypes"][:], "sourceUrl": None,
                              "isSimulated": True, "priceIsSimulated": True, "label": "Món/giá giả lập"})
        replace(record, "menuItems", items)

        service = {}
        for day in DAYS:
            service[day] = {}
            for meal in record["mealTypes"]:
                window = WINDOWS[meal]
                overlaps = []
                for slot in record["openingHours"]["weekly"][day]:
                    start, end = interval(slot)
                    lo, hi = max(start, window[0]), min(end, window[1])
                    if hi - lo >= DURATIONS[meal]:
                        overlaps.append(f"{clock(lo)}-{clock(hi)}")
                service[day][meal] = overlaps
        replace(record, "mealService", {"weekly": service, "isSimulated": True,
                "notice": "Khung giờ bữa ăn giả lập, nằm trong giờ mở cửa dùng cho demo."})
        replace(record, "visitDuration", {"unit": "minute", "byMeal": {meal: {"min": max(20, DURATIONS[meal]-15),
                "recommended": DURATIONS[meal], "max": DURATIONS[meal]+15} for meal in record["mealTypes"]},
                "isSimulated": True, "sourceUrl": None})
        budgets = {}
        for meal in record["mealTypes"]:
            multiplier = {"breakfast": 0.8, "lunch": 1, "dinner": 1.2}[meal]
            low = round(lower_budget * multiplier / 5000) * 5000
            budgets[meal] = {"min": low, "max": low + 40000, "currency": "VND", "unit": "person_per_meal", "isSimulated": True}
        replace(record, "budgetByMeal", budgets)
        replace(record, "priceRangePerPerson", {"min": min(b["min"] for b in budgets.values()), "max": max(b["max"] for b in budgets.values()),
                "currency": "VND", "unit": "person_per_meal", "isSimulated": True, "sourceUrl": None,
                "notice": "Ngân sách giả lập cho một bữa; không phải báo giá của quán."})

        access = copy.deepcopy(record.get("access") or {})
        changed = not access or any(access.get(key) is None for key in ["insideAttraction", "requiresAdmission"])
        for key in ["insideAttraction", "requiresAdmission"]:
            if access.get(key) is None:
                access[key] = False
        if changed:
            access.update({"status": "simulated", "isSimulated": True, "sourceUrl": None,
                           "note": "Giả định demo: quán có lối vào ngoài khu soát vé, không cần vé tham quan."})
            replace(record, "access", access)
        replace(record, "entryConditions", {"entranceFeePerPerson": 50000 if access["requiresAdmission"] else 0,
                "currency": "VND", "reservationRequired": False, "reservationRecommended": lower_budget >= 110000,
                "isSimulated": True, "sourceUrl": None, "notice": "Giả định dùng thử; không xác nhận chính sách quán."})
        replace(record, "dietaryOptions", {"vegetarianAvailable": rid in ["hanh-dung-com-chay-man-111-113-au-co", "cuc-gach-quan-dang-tat"],
                "isSimulated": True, "notice": "Chỉ thử bộ lọc ăn chay; không xác nhận khả năng đáp ứng hoặc an toàn dị ứng."})
        record["allergenInfo"] = {"status": "unknown", "notice": "Chưa xác minh thành phần hoặc khả năng nhiễm chéo."}
        record["mapLabel"] = record["name"] + (" · tọa độ giả lập" if rid in COORDINATES else " · dữ liệu demo")
        record["verification"] = copy.deepcopy(record.get("verification") or {})
        record["verification"].update({"planningReady": False, "demoPlanningReady": True,
                                       "notice": "Có đủ trường để thử xếp lịch bằng fixture; không phải xác minh quán thật hoặc đã tích hợp planner."})
        record["demo"]["ready"] = True
        record["demo"]["researchMissingFields"] = copy.deepcopy(record.get("missingFields", []))

    result.update({"version": "0.5.0-demo.1", "status": "demo_only_contains_simulated_data", "catalogImported": False, "demoOverlayIntegrated": True,
        "sourceFiles": [source_name, batch_name], "generatedAt": DATE,
        "simulation": {"enabled": True, "restaurantIds": [r["id"] for r in result["restaurants"]],
                       "coordinateRestaurantIds": list(COORDINATES), "generatedAt": DATE,
                       "method": "authored_fixture_values_and_fixed_coordinate_offsets", "label": "Dữ liệu giả lập — chỉ dùng demo"},
        "notice": "27 hồ sơ dùng thử có món/giá, ngân sách, khung bữa ăn, thời lượng và điều kiện giả lập. Giữ 25 tọa độ tham khảo; 2 tọa độ giả lập. Đã nối bản demo vào web/backend/planner qua overlay riêng, không thay catalog nguồn.",
        "quality": {"total": 27, "withSourceReferenceCoordinates": 25, "withSimulatedCoordinates": 2,
                    "withDemoMenus": 27, "withDemoWeeklyHours": 27, "withDemoBudgets": 27, "withDemoDurations": 27,
                    "demoPlanningReady": 27, "notice": "Độ đầy đủ fixture, không phải độ tin cậy thực tế."}})
    result["excludedRestaurants"] = [r for r in result["excludedRestaurants"] if r["id"] not in COORDINATES]
    return result


def validate(data: dict) -> None:
    assert len(data["restaurants"]) == len({r["id"] for r in data["restaurants"]}) == 27
    for record in data["restaurants"]:
        assert record["location"]["lat"] is not None and record["location"]["lng"] is not None
        assert record["demo"]["enabled"] and record["demo"]["simulatedFields"]
        assert record["verification"]["planningReady"] is False
        assert len(record["menuItems"]) >= 2 and all(m["price"] > 0 for m in record["menuItems"])
        assert isinstance(record["access"]["requiresAdmission"], bool)
        for day in DAYS:
            opening = [interval(slot) for slot in record["openingHours"]["weekly"][day]]
            assert opening and all(a[1] <= b[0] for a, b in zip(opening, opening[1:]))
            for meal in record["mealTypes"]:
                slots = record["mealService"]["weekly"][day][meal]
                assert slots, f"No feasible demo {meal} on {day}: {record['id']}"
                duration = record["visitDuration"]["byMeal"][meal]["recommended"]
                budget = record["budgetByMeal"][meal]
                assert 0 < budget["min"] <= budget["max"]
                for slot in slots:
                    start, end = interval(slot)
                    assert end-start >= duration
                    assert any(a <= start < end <= b for a, b in opening)
    assert sum(r["location"].get("isSimulated", False) for r in data["restaurants"]) == 2


def catalog_projection(data: dict) -> dict:
    """Shared web/API overlay; source catalog and research snapshots remain separate."""
    source = read(ROOT / "data/hcm-places.v1.json")
    activities = read(ROOT / "data/hcm-activities.v1.json")
    profiles = {p['id']: p['activity'] for p in activities['places']}
    anchors = [p for p in source['places'] if p.get('lat') is not None and not p['isStay']]
    places = []
    for i, r in enumerate(data['restaurants'], 1):
        location = r['location']
        nearest = min(anchors, key=lambda p: (p['lat'] - location['lat'])**2 + (p['lng'] - location['lng'])**2)
        region = profiles[nearest['id']].get('region')
        budgets = r['priceRangePerPerson'] or {'min': None, 'max': None, 'currency': 'VND', 'unit': 'person_per_meal'}
        duration = r['visitDuration']['byMeal']
        duration_values = list(duration.values()) or [{'min': 25, 'max': 60}]
        is_simulated = bool(location.get('isSimulated'))
        places.append({
            'id': r['id'], 'datasetId': f'demo-restaurant-{i:03}', 'name': r['name'], 'category': 'Ẩm thực',
            'area': nearest['area'], 'address': r['address'],
            'description': 'Món dùng thử: ' + ', '.join(m['name'] for m in r['menuItems'][:4]) + '. Menu, giá và khung bữa ăn có dữ liệu giả lập.',
            'tags': list(dict.fromkeys([*r['cuisineTags'], *[m['name'] for m in r['menuItems']], 'Quán ăn demo'])),
            'aliases': [], 'photoSpot': False, 'isStay': False, 'image': None, 'images': [],
            'rating': None, 'reviewCount': 0, 'reviewSources': [], 'lat': location['lat'], 'lng': location['lng'],
            'locationStatus': 'simulated' if is_simulated else 'reference', 'isSimulatedLocation': is_simulated,
            'coordinateSource': {'provider': 'Demo fixture' if is_simulated else 'Published listing',
                                 'url': location.get('sourceUrl'), 'entranceVerified': False},
            'hours': r['openingHours']['text'], 'hoursStatus': 'simulated' if r['openingHours'].get('isSimulated') else 'reference_claim',
            'price': budgets['max'], 'cost': {**budgets, 'label': 'Ngân sách giả lập/người/bữa', 'status': 'simulated'},
            'minutes': 60, 'durationStatus': 'simulated', 'checkedAt': DATE,
            'sources': copy.deepcopy(r['sources']), 'notes': 'Dữ liệu dùng thử; không phải báo giá, menu hoặc dịch vụ được xác nhận của quán.',
            'isDemo': True, 'demo': {'enabled': True, 'badge': r['demo']['badge'], 'simulatedFields': r['demo']['simulatedFields']},
            'mapLabel': r['mapLabel'],
            'activity': {'kind': 'meal', 'experienceTypes': ['Ăn uống'], 'primaryExperience': 'Ăn uống', 'region': region,
                         'duration': {'minMinutes': min(v['min'] for v in duration_values), 'suggestedMinutes': 60,
                                      'maxMinutes': max(60, max(v['max'] for v in duration_values)),
                                      'classification': 'short', 'status': 'editorial_suggestion'},
                         'breakPolicy': {'mealMinutes': 0, 'restMinutes': 0, 'status': 'editorial_suggestion', 'priceIncluded': False},
                         'note': 'Thời lượng ăn giả lập, không xác nhận dịch vụ thực tế.'},
            'restaurant': {k: copy.deepcopy(r[k]) for k in ['menuItems', 'mealTypes', 'mealService', 'budgetByMeal', 'visitDuration',
                                                           'access', 'entryConditions', 'dietaryOptions', 'allergenInfo']},
            'weekly': {str(n): [list(interval(slot)) for slot in r['openingHours']['weekly'][day]] for n, day in enumerate(DAYS)},
            'mealWeekly': {meal: {str(n): [list(interval(slot)) for slot in r['mealService']['weekly'][day][meal]]
                                  for n, day in enumerate(DAYS)} for meal in r['mealTypes']},
            'mealTypes': r['mealTypes'], 'mealBudgets': r['budgetByMeal'], 'mealDurations': duration,
        })
    return {'version': data['version'], 'sourceCatalogVersion': source['version'], 'sourceActivityVersion': activities['version'],
            'notice': data['notice'], 'places': places}


def main() -> None:
    data = build()
    validate(data)
    output = RESEARCH / "hcm-restaurants.2026-12-13.demo.json"
    output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (ROOT / 'data/hcm-restaurants.demo.v1.json').write_text(json.dumps(catalog_projection(data), ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    columns = ["id", "name", "lat", "lng", "coordinateIsSimulated", "mealTypes", "minBudgetVND", "maxBudgetVND", "durationMinutesByMeal", "dataStatus"]
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, fieldnames=columns)
    writer.writeheader()
    for r in data["restaurants"]:
        writer.writerow({"id": r["id"], "name": r["name"], "lat": r["location"]["lat"], "lng": r["location"]["lng"],
                         "coordinateIsSimulated": bool(r["location"].get("isSimulated")), "mealTypes": ", ".join(r["mealTypes"]),
                         "minBudgetVND": r["priceRangePerPerson"]["min"], "maxBudgetVND": r["priceRangePerPerson"]["max"],
                         "durationMinutesByMeal": json.dumps({m: d["recommended"] for m, d in r["visitDuration"]["byMeal"].items()}),
                         "dataStatus": "DEMO - contains simulated data"})
    output.with_suffix(".csv").write_text(buffer.getvalue(), encoding="utf-8-sig", newline="")
    print("PASS: Built 27 demo records and shared overlay; menus, budgets, access, durations and 7-day meal windows validated. Source snapshots unchanged.")


if __name__ == "__main__":
    main()
