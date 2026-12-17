"""Rebuild editorial activity profiles offline, without changing source facts."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from app.features.travel_planning.policies import REGIONS, experience_type

DATA = Path(__file__).resolve().parents[1] / 'data'
LONG = {
    'saigon-zoo': (180, 240, 480),
    'suoi-tien': (360, 420, 540),
    'dam-sen-water': (180, 240, 480),
    'vietopia': (180, 240, 480),
    'dam-sen-cultural': (360, 420, 540),
}


def build():
    catalog = json.loads((DATA / 'hcm-places.v1.json').read_text(encoding='utf-8-sig'))
    rows = []
    for p in catalog['places']:
        kind = ('stay' if p['isStay'] else 'experience' if p.get('experience') else
                'rest' if p['category'] == 'Cà phê' else
                'meal' if p['category'] == 'Ẩm thực' and 'Chợ' not in p['tags'] else 'visit')
        types = list(dict.fromkeys([p['category'], *p['tags']]))[:8]
        duration = None
        if p['minutes'] is not None:
            suggested = int(p['minutes'])
            low, suggested, high = LONG.get(p['id'], (max(15, suggested // 2), suggested, min(180, max(suggested, suggested * 2))))
            duration = {'minMinutes': low, 'suggestedMinutes': suggested, 'maxMinutes': high,
                        'classification': 'full_day' if suggested >= 360 else 'half_day' if suggested >= 180 else 'short',
                        'status': 'editorial_suggestion'}
        policy = {'mealMinutes': 60 if p['id'] in LONG else 0, 'restMinutes': 30 if p['id'] in LONG else 0,
                  'status': 'editorial_suggestion', 'priceIncluded': False}
        region = REGIONS.get(p['area'])
        rows.append({'id': p['id'], 'activity': {'kind': kind, 'experienceTypes': types, 'duration': duration,
                    'region': {'id': region[0], 'name': region[1]} if region else None,
                    'primaryExperience': experience_type(p | {'activityKind': kind}),
                    'breakPolicy': policy, 'note': 'Thời lượng/khoảng nghỉ là gợi ý biên tập để lập lịch, không phải thời lượng bắt buộc hoặc dịch vụ đã đặt. Ăn/nghỉ nội bộ nằm trong tổng thời lượng; chưa xác minh cơ sở phục vụ, quyền ra/vào lại và giá ăn uống.'}})
    output = {'version': '1.1.0', 'catalogVersion': catalog['version'], 'editedAt': '2026-12-10',
              'notice': 'Khu khám phá và nhãn trải nghiệm do biên tập, không phải địa giới hành chính. Không xác minh mới giờ, giá, cổng vào hoặc dịch vụ tại cơ sở. Cả ngày từ 360 phút và nửa ngày từ 180 phút là quy ước lập lịch, không phải giờ mở cửa.', 'places': rows}
    (DATA / 'hcm-activities.v1.json').write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    build()
