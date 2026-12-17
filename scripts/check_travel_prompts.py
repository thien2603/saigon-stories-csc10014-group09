"""Check the prompt flow against a running travel API with Qwen and OSRM."""
import argparse
import json
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


def call(api, path, payload=None):
    encoded = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
    request = Request(api + path, data=encoded, headers={
        'Content-Type': 'application/json', 'X-Saigon-Client': 'web', 'Origin': 'http://127.0.0.1:5173',
    })
    try:
        with urlopen(request, timeout=240) as response:
            return response.status, json.load(response)
    except HTTPError as response:
        return response.code, json.load(response)


def cases(day):
    for days, cap, budget in ((2, 40, 1500000), (3, 60, 2000000), (4, 85, 2600000)):
        prompt = (f'TP.HCM {days} ngày từ {day}, 2 người. Mỗi ngày một khu khác nhau. '
                  f'Tối đa 25 km/ngày, {cap} km/chuyến. Ngân sách {budget} đồng cả nhóm. Chỉ tham quan.')
        yield prompt, {'dayCount': days, 'dailyKm': 25, 'totalKm': cap, 'budget': budget,
                       'regionPolicy': 'distinct', 'pace': 'relaxed', 'clusterRadiusKm': 4}
    yield (f'TP.HCM 5 ngày từ {day}, 2 người. Mỗi ngày một khu khác nhau. '
           'Tối đa 25 km/ngày, 100 km/chuyến. Ngân sách 3000000 đồng cả nhóm. Chỉ tham quan.'), None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--api', default='http://127.0.0.1:8000/api/v1/travel')
    parser.add_argument('--date', default=datetime.now(ZoneInfo('Asia/Ho_Chi_Minh')).date().isoformat())
    parser.add_argument('--output', type=Path)
    parser.add_argument('--skip-chat', action='store_true', help='Check only the create-trip prompts.')
    args = parser.parse_args()
    _, status = call(args.api, '/ai/status')
    current = dict(name='Chuyến Sài Gòn của tôi', startDate=args.date, dayCount=2, dailyKm=20, totalKm=45,
                   budget=1500000, travelers=2, startTime='08:30', endTime='20:00', modes=['walking', 'driving'],
                   interests=['Văn hóa', 'Ẩm thực'], clusterRadiusKm=3, pace='balanced', regionPolicy='prefer',
                   experienceMode='diverse', allowUnknownPrices=False, requiredPlaceIds=[])
    origin = {'name': 'Điểm lưu trú ở trung tâm', 'lat': 10.7758, 'lng': 106.7004}
    results = []
    first_trip = None
    for prompt, expected in cases(args.date):
        code, parsed = call(args.api, '/ai/interpret', {'message': prompt, 'current': current})
        patch = parsed.get('fields', {})
        item = {'prompt': prompt, 'interpretStatus': code, 'interpretationSource': parsed.get('interpretationSource'),
                'fields': patch, 'questions': parsed.get('questions', []), 'pass': False}
        if code != 200:
            item['error'] = parsed.get('error', {}).get('message', 'Không đọc được yêu cầu')
        elif expected is None:
            item['pass'] = bool(item['questions']) and 'dayCount' not in patch
        elif not item['questions'] and parsed.get('skipRhythm') and all(patch.get(k) == v for k, v in expected.items()):
            request = {**current, **patch, 'origin': parsed.get('origin') or origin, 'dayRhythm': None}
            plan_code, response = call(args.api, '/plans', request)
            item['routingStatus'] = plan_code
            trip = response.get('trip')
            if trip:
                summary = trip['planning']['summary']
                rows = summary['days']
                regions = [(row['discovery']['region'] or {}).get('name') for row in rows]
                item.update(regions=regions, dailyKm=[round(row['km'], 3) for row in rows],
                            totalKm=round(summary['km'], 3), cost=summary['cost'], violations=summary['violations'])
                item['pass'] = (len(regions) == len(set(regions)) == expected['dayCount'] and all(regions)
                                and not summary['violations'] and summary['km'] <= expected['totalKm'] + 1e-6
                                and all(row['km'] <= expected['dailyKm'] + 1e-6 for row in rows)
                                and summary['cost'] <= expected['budget'])
                if item['pass'] and first_trip is None:
                    first_trip = trip
            else:
                item['issues'] = response.get('issues') or [response.get('error', {}).get('message', 'Chưa tìm được lịch')]
        else:
            item['error'] = 'Qwen chưa trả đúng dữ kiện cần kiểm tra hoặc cần hỏi lại.'
        results.append(item)
        print(json.dumps(item, ensure_ascii=False), flush=True)
    if first_trip and status.get('configured') and not args.skip_chat:
        text = 'Đổi chặng đến một điểm chưa đi ở ngày 1 sang taxi để đi bộ ít hơn. Giữ các địa điểm và khu của từng ngày.'
        code, answer = call(args.api, '/ai/assistant', {'message': text, 'dayIndex': 0, 'trip': first_trip})
        proposal = answer.get('proposal')
        before = [[s['placeId'] for s in d['stops']] for d in first_trip['days']]
        after = [[s['placeId'] for s in d['stops']] for d in proposal['days']] if proposal else None
        changes = [(i, s['placeId'], s['mode'], t['mode'])
                   for i, (d, e) in enumerate(zip(first_trip['days'], proposal['days']))
                   for s, t in zip(d['stops'], e['stops']) if s['mode'] != t['mode']] if proposal else []
        same_returns = proposal and all(d.get('returnMode') == e.get('returnMode')
                                        for d, e in zip(first_trip['days'], proposal['days']))
        same_areas = proposal and [d['discovery']['region'] for d in proposal['planning']['summary']['days']] == [
            d['discovery']['region'] for d in first_trip['planning']['summary']['days']]
        item = {'prompt': text, 'aiStatus': code, 'proposal': bool(proposal), 'modeChanges': changes,
                'issues': answer.get('issues') or ([answer['error']['message']] if answer.get('error') else []),
                'pass': bool(code == 200 and (
                    (not proposal and answer.get('needsDestination') and not answer.get('issues'))
                    or (proposal and before == after and same_returns and same_areas and len(changes) == 1
                        and changes[0][0] == 0 and changes[0][2:] == ('walking', 'driving')
                        and not proposal['planning']['summary']['violations'])))}
        results.append(item)
        print(json.dumps(item, ensure_ascii=False), flush=True)
    if args.output:
        args.output.write_text(json.dumps({'model': status['model'], 'date': args.date, 'cases': results}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return 0 if all(item['pass'] for item in results) else 1


if __name__ == '__main__':
    raise SystemExit(main())
