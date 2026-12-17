"""Build an explicit planning fixture from the three reviewed, real venues.

Offline and reproducible. Never rewrites the original research or source catalog.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REVIEW = ROOT / 'data/research/hcm-tourism-additions.2026-12-14.reviewed.json'
EXTRA_REVIEW = ROOT / 'data/research/hcm-discovery-additions.2026-12-14.reviewed.json'
OUTPUT = ROOT / 'data/hcm-tourism.demo.v1.json'
DATE = '2026-12-14'
DAYS = ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
PROFILES = {
    'khu-di-tich-lich-su-dia-dao-cu-chi': {
        'category': 'Văn hóa', 'region': {'id': 'cu-chi', 'name': 'Củ Chi'},
        'experience': 'Lịch sử', 'price': 100000, 'hours': ['07:00-17:00'],
    },
    'khu-du-lich-sinh-thai-vam-sat': {
        'category': 'Ngoài trời', 'region': {'id': 'can-gio', 'name': 'Cần Giờ'},
        'experience': 'Thiên nhiên',
    },
    'khu-du-lich-van-thanh': {
        'category': 'Ngoài trời', 'region': {'id': 'binh-thanh', 'name': 'Bình Thạnh'},
        'experience': 'Thiên nhiên', 'price': 50000, 'hours': ['08:00-21:00'],
    },
    'trung-tam-trien-lam-quy-hoach-tphcm': {
        'category': 'Văn hóa', 'region': {'id': 'river', 'name': 'Ven sông'},
        'experience': 'Văn hóa', 'price': 0, 'useInputWeekly': True,
    },
    'cong-vien-sang-tao-creative-park': {
        'category': 'Ngoài trời', 'region': {'id': 'river', 'name': 'Ven sông'},
        'experience': 'Thiên nhiên', 'price': 0, 'hours': ['06:00-22:00'],
    },
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def clock(value):
    h, m = map(int, value.split(':'))
    assert 0 <= h <= 24 and 0 <= m < 60 and (h != 24 or m == 0)
    return h * 60 + m


def build():
    research = read(REVIEW)
    research['places'] += read(EXTRA_REVIEW)['places']
    places = []
    for record in research['places']:
        if record['verification']['disposition'] != 'new_candidate':
            continue
        config = PROFILES[record['id']]
        location = record['location']
        simulated = ['duration', 'internalBreaks']
        original = {'duration': record['duration']}
        if 'hours' in config:
            weekly = {day: config['hours'][:] for day in DAYS}
            simulated.append('openingHours.weekly')
            original['openingHours'] = record['openingHours']
        else:
            weekly = record['openingHours']['weekly']
            if config.get('useInputWeekly'):
                simulated.append('openingHours.weekly')
                original['openingHours'] = record['openingHours']
        if 'price' in config:
            price = config['price']
            simulated.append('admission')
            original['admission'] = record['admission']
        else:
            price = record['admission']['adultPriceMax']
        assert isinstance(price, int) and price >= 0
        ranges = {}
        for index, day in enumerate(DAYS):
            ranges[str(index)] = []
            for slot in weekly[day]:
                start, end = map(clock, slot.split('-'))
                assert start < end
                ranges[str(index)].append([start, end])
        duration = record['duration']
        lo, suggested, hi = (duration[k] for k in ('minMinutes', 'suggestedMinutes', 'maxMinutes'))
        classification = 'full_day' if suggested >= 360 else 'half_day' if suggested >= 180 else 'short'
        sources = [s for s in record['sources'] if s.get('provenance') != 'user_supplied_claim_unverified']
        note = ('Giờ hoặc chi phí còn thiếu được ứng dụng đặt để thử xếp lịch; không phải báo giá/lịch phục vụ được cơ sở xác nhận. '
                'Thời lượng và khoảng nghỉ là gợi ý biên tập. Kiểm tra với cơ sở trước khi đi.')
        if record['id'] == 'khu-du-lich-sinh-thai-vam-sat':
            note += ' Giá đường bộ 60.000đ theo trang không ghi ngày hiệu lực; trang có Combo 1 giá 55.000đ khác phạm vi, cần xác nhận. Chưa gồm dịch vụ riêng và đi lại/phà.'
        if record.get('availability'):
            note += ' Chỉ dùng lịch triển lãm trong khoảng 23/11/2026–22/12/2026; chưa xác nhận chương trình/giờ mở cửa sau ngày này.'
        places.append({
            'id': record['id'], 'datasetId': f'demo-tourism-{len(places)+1:03d}',
            'name': record['name'], 'aliases': [], 'category': config['category'],
            'area': config['region']['name'], 'address': record['address'],
            'description': record['description'], 'tags': record['experienceTypes'],
            'photoSpot': True, 'isStay': False, 'minutes': suggested,
            'durationStatus': 'editorial_suggestion', 'lat': location['lat'], 'lng': location['lng'],
            'locationStatus': 'reference', 'isSimulatedLocation': False,
            'coordinateSource': {'provider': 'OpenStreetMap', 'url': location['sourceUrl'],
                                 'checkedAt': DATE, 'entranceVerified': False},
            'hours': record['openingHours']['text'] if config.get('useInputWeekly') else '; '.join(weekly['mon']) + ' · T2–CN',
            'hoursStatus': 'simulated' if 'hours' in config or config.get('useInputWeekly') else 'operator_website_reference',
            'weekly': ranges, 'price': price,
            'cost': {'min': price, 'max': price, 'currency': 'VND', 'unit': 'adult_ticket',
                     'isSimulated': 'price' in config,
                     'status': 'simulated' if 'price' in config else 'operator_undated_reference_with_conflict',
                     'label': 'Dự toán để thử lịch, chưa gồm dịch vụ riêng' if 'price' in config else 'Vé đường bộ tham khảo; cần xác nhận giá/gói',
                     'sourceUrl': None if 'price' in config else record['admission']['sourceUrl']},
            'image': None, 'images': [], 'rating': None, 'reviewCount': 0, 'reviewSources': [],
            'sources': sources, 'checkedAt': DATE, 'notes': note, 'color': '#7b9d8a',
            'isDemo': True, 'demoKind': 'tourism',
            'demo': {'enabled': True, 'simulatedFields': simulated, 'originalFields': original},
            'verification': {'planningReady': False, 'demoPlanningReady': True},
            'mapLabel': record['name'] + ' · thông tin tham khảo',
            **({'availability': record['availability']} if record.get('availability') else {}),
            'activity': {'kind': 'visit', 'region': config['region'],
                         'experienceTypes': record['experienceTypes'], 'primaryExperience': config['experience'],
                         'duration': {'minMinutes': lo, 'suggestedMinutes': suggested, 'maxMinutes': hi,
                                      'classification': classification, 'status': 'editorial_suggestion'},
                         'breakPolicy': {'mealMinutes': 60 if hi >= 360 else 0, 'restMinutes': 20,
                                         'status': 'editorial_suggestion', 'priceIncluded': False},
                         'note': note},
        })
    assert set(PROFILES) == {p['id'] for p in places}
    return {'version': 'tourism-demo-1.1.0',
            'sourceCatalogVersion': read(ROOT / 'data/hcm-places.v1.json')['version'],
            'sourceActivityVersion': read(ROOT / 'data/hcm-activities.v1.json')['version'],
            'generatedAt': DATE, 'sourceFiles': [REVIEW.name, EXTRA_REVIEW.name],
            'notice': '5 điểm tham quan bổ sung có giờ/chi phí dự kiến khi thiếu nguồn; triển lãm chỉ xếp trong 23/11–22/12/2026. Xem thông tin tham khảo tại từng điểm.',
            'excluded': [{'id': p['id'], 'reason': p['verification']['disposition']}
                         for p in research['places'] if p['id'] not in PROFILES],
            'places': places}


if __name__ == '__main__':
    data = build()
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f"Built {len(data['places'])} tourism planning references; {len(data['excluded'])} excluded.")
