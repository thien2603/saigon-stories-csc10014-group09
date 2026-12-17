"""Source planning projection plus separately identified experimental fixtures."""
import math
from pathlib import Path
import json

from app.features.travel_catalog.service import load_catalog
from .activities import activity_places

PROFILE_PATH = Path(__file__).resolve().parents[4] / 'data' / 'hcm-planning.v1.json'


def planning_catalog(include_demo=None):
    source = load_catalog(include_demo=include_demo)
    profile = json.loads(PROFILE_PATH.read_text(encoding='utf-8'))
    original = {p['id']: p for p in source['places']}
    if source.get('sourceCatalogVersion', source['version']) != profile['catalogVersion']:
        raise ValueError('Planning profiles require review after catalog version changes.')
    result = {}
    for entry in profile['places']:
        place = original[entry['id']]
        weekly = place.get('weekly') or entry.get('weekly', {str(day): entry.get('daily', []) for day in range(7)})
        for ranges in weekly.values():
            if any(not (0 <= start < end <= 1440) for start, end in ranges):
                raise ValueError('Invalid opening window in planning catalog.')
        coordinate_known = all(isinstance(place.get(k), (int, float)) and math.isfinite(place[k]) for k in ('lat', 'lng'))
        duration_known = isinstance(place.get('minutes'), (int, float)) and 0 < place['minutes'] <= 480
        reasons = [entry['pending']] if entry.get('pending') and not place.get('weekly') else []
        if not coordinate_known:
            reasons.append('Chưa có tọa độ phù hợp.')
        if not duration_known:
            reasons.append('Chưa có thời lượng tham quan.')
        if not any(weekly.values()) and not reasons:
            reasons.append('Chưa có giờ mở cửa có cấu trúc.')
        maximum = place.get('cost', {}).get('max') if place.get('cost') else None
        price = maximum if maximum is not None else place.get('price')
        if price is not None and (not math.isfinite(price) or price < 0):
            raise ValueError('Invalid source price.')
        result[place['id']] = {**place, 'weekly': weekly, 'lastEntry': entry.get('lastEntry'), 'planningPrice': price,
                               'planningPriceIsSimulated': 'price' in place.get('simulatedFields', []),
                               'planningEligible': not reasons, 'planningReasons': reasons}
    for place in source['places']:
        if place['id'] not in result and 'weekly' in place:
            reasons = [place['planningPending']] if place.get('planningPending') else []
            if not all(isinstance(place.get(k), (int, float)) and math.isfinite(place[k]) for k in ('lat','lng')):
                reasons.append('Chưa có tọa độ phù hợp.')
            weekly = place['weekly']
            if any(not (0 <= start < end <= 1440) for ranges in weekly.values() for start, end in ranges):
                raise ValueError('Invalid opening window in planning catalog.')
            if not any(weekly.values()):
                reasons.append('Chưa có giờ mở cửa có cấu trúc.')
            if place['activity']['kind'] == 'meal' and not place.get('mealTypes'):
                reasons.append('Chưa có thông tin bữa phục vụ.')
            result[place['id']] = {**place, 'lastEntry': None, 'planningPrice': place['price'],
                                   'planningPriceIsSimulated': 'price' in place.get('simulatedFields', []) or (place.get('cost') or {}).get('isSimulated', False),
                                   'planningEligible': not reasons, 'planningReasons': reasons}
    if source.get('demoRestaurantVersion'):
        profile = {**profile, 'version': profile['version'] + '+' + source['demoRestaurantVersion'],
                   'notice': profile['notice'] + ' Có quán demo với menu, giá, giờ hoặc vị trí giả lập.'}
    if source.get('demoTourismVersion'):
        profile = {**profile, 'version': profile['version'] + '+' + source['demoTourismVersion'],
                   'notice': profile['notice'] + ' Điểm tham quan bổ sung có giờ/chi phí do ứng dụng đặt để thử lịch; cần xác minh với cơ sở.'}
    if source.get('demoResortRestaurantVersion'):
        profile = {**profile, 'version': profile['version'] + '+' + source['demoResortRestaurantVersion'],
                   'notice': profile['notice'] + ' Nhà hàng trong khu có dự trù vào khu khi chưa có điểm tham quan cha cùng ngày; chưa xác nhận giá/chính sách.'}
    if source.get('demoNeighborhoodRestaurantVersion'):
        profile = {**profile, 'version': profile['version'] + '+' + source['demoNeighborhoodRestaurantVersion'],
                   'notice': profile['notice'] + ' Quán quanh Văn Thánh có lịch tuần/ngân sách dự kiến, chỉ Phở Nhà có listing bữa sáng; cần hỏi quán.'}
    if source.get('demoOutlyingRestaurantVersion'):
        profile = {**profile, 'version': profile['version'] + '+' + source['demoOutlyingRestaurantVersion'],
                   'notice': profile['notice'] + ' Hai quán Cần Giờ ngoài phạm vi 3km quanh Vàm Sát; Ngọc Đoan chưa có thông tin bữa phục vụ để xếp lịch.'}
    if source.get('recreationVersion'):
        profile = {**profile, 'version': profile['version'] + '+' + source['recreationVersion']}
    if source.get('planningFillVersion'):
        profile['version'] += '+' + source['planningFillVersion']
        profile['notice'] = profile['notice'].replace('Ngọc Đoan chưa có thông tin bữa phục vụ để xếp lịch.', 'Ngọc Đoan có dự toán bữa sáng.')
    return source, profile, activity_places(result)


def quality_report(include_demo=None):
    source, profile, places = planning_catalog(include_demo=include_demo)
    return {
        'catalogVersion': source['version'], 'planningVersion': profile['version'],
        'sourceSnapshotAt': profile['sourceSnapshotAt'], 'notice': profile['notice'],
        'activityVersion': source.get('activityVersion'),
        'lodgingOrigins': sum(bool(p.get('isStay')) and p.get('lat') is not None and p.get('lng') is not None for p in source['places']),
        'total': len(places), 'eligible': sum(p['planningEligible'] for p in places.values()),
        'demoRestaurants': sum(bool(p.get('isDemo')) and p['activity']['kind'] == 'meal' for p in places.values()),
        'demoTourism': sum(p.get('demoKind') == 'tourism' for p in places.values()),
        'withKnownPrice': sum(p['planningEligible'] and p['planningPrice'] is not None for p in places.values()),
        'items': [{'id': p['id'], 'name': p['name'], 'eligible': p['planningEligible'],
                   'simulatedFields': p.get('simulatedFields', []), 'priceKnown': p['planningPrice'] is not None, 'reasons': p['planningReasons'],
                   'hoursSourceStatus': p.get('hoursStatus'), 'sources': p['sources'],
                   'activity': p.get('activity'), 'isDemo': bool(p.get('isDemo')),
                   'checkedAt': p['checkedAt']} for p in places.values()],
    }
