"""Editorial regions and explainable, bounded discovery scoring."""
from collections import Counter

REGIONS = {
    'Trung tâm': ('central', 'Trung tâm'), 'Ven sông': ('river', 'Ven sông'),
    'Pasteur – Võ Văn Tần': ('west-central', 'Pasteur – Võ Văn Tần'),
    'Đa Kao – Tân Định': ('dakao', 'Đa Kao – Tân Định'),
    'Phía Đông': ('east', 'Phía Đông'), 'Đầm Sen': ('dam-sen', 'Đầm Sen'),
    'Phía Nam': ('south', 'Phía Nam'), 'Chợ Lớn': ('cho-lon', 'Chợ Lớn'),
    'Bình Thạnh': ('binh-thanh', 'Bình Thạnh'), 'Phú Nhuận': ('phu-nhuan', 'Phú Nhuận'),
    'Tân Bình – Tân Hòa': ('tan-binh', 'Tân Bình – Tân Hòa'),
    'Hồ Thị Kỷ – Bàn Cờ': ('ho-thi-ky', 'Hồ Thị Kỷ – Bàn Cờ'),
    'Vĩnh Khánh – Xóm Chiếu': ('vinh-khanh', 'Vĩnh Khánh – Xóm Chiếu'),
}


def experience_type(place):
    if (place.get('activity') or {}).get('primaryExperience'): return place['activity']['primaryExperience']
    tags = place.get('tags', [])
    category = place.get('category')
    if place.get('activityKind') == 'meal': return 'Ăn uống'
    if 'Bảo tàng' in tags: return 'Bảo tàng'
    if category == 'Văn hóa': return 'Tôn giáo' if 'Tôn giáo' in tags else 'Kiến trúc và lịch sử'
    if category == 'Ngoài trời': return 'Công viên' if 'Cây xanh' in tags or 'Gia đình' in tags else 'Đi dạo và ngắm cảnh'
    return {'Vui chơi': 'Vui chơi', 'Trải nghiệm': 'Trải nghiệm', 'Cà phê': 'Nghỉ và cà phê'}.get(category, category or 'Tham quan')


def discovery_info(stops, places):
    selected = [places[s['placeId']] for s in stops if s.get('status') != 'skipped']
    main = [p for p in selected if p.get('activityKind', 'visit') in ('visit', 'experience', 'rest')]
    weights = Counter()
    for p in main:
        region = p.get('region') or (dict(zip(('id', 'name'), REGIONS[p['area']])) if p.get('area') in REGIONS else None)
        if region: weights[(region['id'], region['name'])] += p['minutes']
    region = sorted(weights, key=lambda r: (-weights[r], r))[0] if weights else None
    types = Counter(experience_type(p) for p in main)
    return {'region': {'id': region[0], 'name': region[1]} if region else None,
            'experienceTypes': sorted(types), 'diversityScore': len(types),
            'repeatedTypes': sum(max(0, n - 1) for n in types.values()), 'mainVisits': len(main),
            'fullDay': any(p.get('durationClass') == 'full_day' for p in main)}


def region_issues(days, trip):
    if trip.get('regionPolicy') != 'distinct': return []
    regions = [d.get('discovery', {}).get('region') for d in days]
    ids = [r['id'] for r in regions if r]
    if len(ids) != len(days) or len(set(ids)) != len(ids):
        return ['Chế độ khác khu vực bắt buộc cần mỗi ngày có một khu khám phá chính khác nhau. Không tự chuyển sang chế độ ưu tiên.']
    return []
