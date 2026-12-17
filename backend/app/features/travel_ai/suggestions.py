"""Validated alternatives and scoped edits. Model output is never saved directly."""
import copy
import hashlib
import json
from datetime import datetime, timedelta

from app.core.errors import AppError
from app.features.travel_planning.catalog import planning_catalog
from app.features.travel_planning.activities import activity_places
from app.features.travel_planning.grouping import geographic_km
from app.features.travel_planning.policies import experience_type
from app.features.travel_planning.schemas import TripRecord, TripInput
from .schemas import Decision


def fingerprint(trip):
    value = trip.model_dump(mode='json', exclude={'planning'})
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def mutable(stop, trip):
    return stop['status'] == 'pending' and not stop.get('locked') and stop['placeId'] not in trip['requiredPlaceIds']


def delta(before, after, day_index, names):
    old = before['days'][day_index]['stops']
    new = after['days'][day_index]['stops']
    a, b = {s['placeId'] for s in old if s['status'] != 'skipped'}, {s['placeId'] for s in new if s['status'] != 'skipped'}
    changes = {'removed': [names[i] for i in sorted(a-b)], 'added': [names[i] for i in sorted(b-a)], 'kept': [names[i] for i in sorted(a & b)]}
    left = before.get('planning', {}).get('summary', {}).get('days', [])
    right = after['planning']['summary']['days'][day_index]
    previous = left[day_index] if day_index < len(left) else None
    metrics = {'beforeKm': previous['km'] if previous else None, 'afterKm': right['km'],
               'deltaKm': right['km']-previous['km'] if previous else None,
               'beforeMinutes': previous.get('totalMinutes') if previous else None, 'afterMinutes': right.get('totalMinutes'),
               'deltaMinutes': right.get('totalMinutes', 0)-previous.get('totalMinutes', 0) if previous else None,
               'beforeKnownCost': previous['cost'] if previous else None, 'afterKnownCost': right['cost'],
               'deltaKnownCost': right['cost']-previous['cost'] if previous else None,
               'unknownCosts': right['unknownCosts']}
    return changes, metrics


async def execute(ai, request, decision, places):
    raw = request.trip.model_dump(mode='json')
    raw.pop('planning', None)
    day_index = decision.dayIndex if decision.dayIndex is not None else request.dayIndex
    if not 0 <= day_index < len(raw['days']): raise AppError('Ngày cần sửa không tồn tại.')
    day = raw['days'][day_index]
    if decision.action == 'set_activity':
        target = next((s for s in day['stops'] if s['placeId'] == decision.placeId), None)
        if target is None or target['status'] != 'pending': raise AppError('Chỉ sửa thời lượng của điểm chưa đi trong ngày được chọn.')
        if raw['status'] not in ('planned', 'draft'): raise AppError('Đổi thời lượng cần chuyến chưa bắt đầu; chưa tính lại từ giờ/GPS hiện tại.')
        prefs = next((p for p in raw['activityPreferences'] if p['placeId'] == decision.placeId), None)
        if prefs is None:
            prefs = {'placeId': decision.placeId, 'durationMinutes': None, 'timeWindow': None, 'includeInternalBreaks': True}
            raw['activityPreferences'].append(prefs)
        if decision.durationMinutes is not None: prefs['durationMinutes'] = decision.durationMinutes
        if decision.timeWindow is not None: prefs['timeWindow'] = decision.timeWindow.model_dump()
        if decision.clearTimeWindow: prefs['timeWindow'] = None
        if decision.durationMinutes is None and decision.timeWindow is None and not decision.clearTimeWindow:
            raise AppError('Hãy nêu thời lượng hoặc khung giờ muốn thay đổi.')
        if decision.placeId not in raw['requiredPlaceIds']: raw['requiredPlaceIds'].append(decision.placeId)
        effective = activity_places(places, raw['activityPreferences'])
        if effective[decision.placeId]['durationClass'] == 'full_day':
            remove = [s for s in day['stops'] if s['placeId'] != decision.placeId and s['status'] != 'skipped'
                      and effective[s['placeId']].get('activityKind', 'visit') in ('visit', 'experience')]
            if any(not mutable(s, raw) for s in remove): raise AppError('Còn điểm tham quan bắt buộc/đã khóa trong ngày. Chưa bỏ các điểm này để dành cả ngày.')
            day['stops'] = [s for s in day['stops'] if s not in remove]
        return await ai.planner.validate(TripRecord(**raw))
    if decision.action == 'rebuild_day':
        if raw['status'] not in ('planned', 'draft') or any(s['status'] in ('arrived','done') for d in raw['days'] for s in d['stops']):
            raise AppError('Chỉ xây lại ngày của chuyến chưa bắt đầu.')
        existing = {s['placeId'] for s in day['stops']}
        if not set(decision.preservePlaceIds) <= existing: raise AppError('Điểm cần giữ phải thuộc ngày đang sửa.')
        other = {s['placeId'] for i,d in enumerate(raw['days']) if i != day_index for s in d['stops'] if s['status'] != 'skipped'}
        preserve = {s['placeId'] for s in day['stops'] if s['status'] != 'skipped' and (not mutable(s, raw) or s.get('mealType') or places[s['placeId']].get('activityKind') == 'meal')} | set(decision.preservePlaceIds)
        allowed = {i for i,p in places.items() if (i not in other or p.get('activityKind') == 'meal') and
                   (i in preserve or (not decision.categories or p['category'] in decision.categories or p.get('activityKind') == 'meal')) and
                   (i in preserve or not decision.experienceTypes or experience_type(p) in decision.experienceTypes or p.get('activityKind') == 'meal') and
                   (i in preserve or not decision.regionId or (p.get('region') or {}).get('id') == decision.regionId or p.get('activityKind') == 'meal')}
        if decision.placeId:
            if decision.placeId in other: raise AppError('Điểm chính đã được xếp ngày khác; chưa tự chuyển điểm giữa ngày.')
            preserve.add(decision.placeId); allowed.add(decision.placeId)
        if decision.regionId and any(places[i].get('activityKind', 'visit') in ('visit','experience')
                                     and (places[i].get('region') or {}).get('id') != decision.regionId for i in preserve):
            raise AppError('Chưa chuyển được sang khu yêu cầu khi vẫn giữ điểm tham quan bắt buộc/đã khóa ở khu khác. Lịch cũ được giữ.')
        prefs = [p for p in raw['activityPreferences'] if p['placeId'] in preserve]
        if decision.placeId and decision.durationMinutes is not None:
            prefs = [p for p in prefs if p['placeId'] != decision.placeId] + [{'placeId':decision.placeId,'durationMinutes':decision.durationMinutes}]
        keys = TripInput.model_fields.keys()
        one = {k:v for k,v in raw.items() if k in keys} | {'dayCount':1, 'startDate': (datetime.fromisoformat(raw['startDate']).date()+timedelta(days=day_index)).isoformat(),
                   'requiredPlaceIds': sorted(preserve), 'activityPreferences': prefs, 'regionPolicy':'none'}
        kept = copy.deepcopy(day)
        for s in kept['stops']:
            if s['placeId'] in decision.preservePlaceIds: s['locked'] = True
        result = await ai.planner.generate(TripInput(**one), candidate_ids=allowed, existing_day=kept)
        if not result.get('trip'): return result
        actual_region = (result['trip']['planning']['summary']['days'][0]['discovery']['region'] or {}).get('id')
        if decision.regionId and actual_region != decision.regionId:
            raise AppError('Chưa chuyển được sang khu yêu cầu khi vẫn giữ các điểm bắt buộc/đã khóa. Lịch cũ được giữ.')
        next_day = result['trip']['days'][0]
        original_lock = {s['id']: s.get('locked', False) for s in day['stops']}
        for s in next_day['stops']:
            if s['id'] in original_lock: s['locked'] = original_lock[s['id']]
        raw['days'][day_index] = next_day
        old_ids = existing
        raw['activityPreferences'] = [p for p in raw['activityPreferences'] if p['placeId'] not in old_ids] + result['trip']['activityPreferences']
        raw['requiredPlaceIds'] = list(dict.fromkeys([i for i in raw['requiredPlaceIds'] if i not in old_ids] + result['trip']['requiredPlaceIds']))
        return await ai.planner.validate(TripRecord(**raw))
    if decision.placeId in decision.preservePlaceIds:
        raise AppError('Điểm cần đổi cũng được yêu cầu giữ lại; hãy làm rõ lựa chọn.')
    ai.apply_decision(raw, day, decision)
    return await ai.planner.validate(TripRecord(**raw))


async def enhanced_chat(ai, request, decision, catalog, response):
    _, _, places = planning_catalog()
    places = activity_places(places, request.trip.model_dump(mode='json')['activityPreferences'])
    selected_index = decision.optionIndex if decision.action == 'select_option' else None
    if decision.action == 'select_option':
        choice = next((c for c in request.choices if c.index == decision.optionIndex), None)
        if choice is None or choice.fingerprint != fingerprint(request.trip):
            response['issues'] = ['Phương án không còn hiệu lực hoặc lịch đã thay đổi. Hãy yêu cầu phương án mới.']; return response
        decision = choice.decision
        if decision.action not in ('replace_stop','set_activity','rebuild_day'):
            response['issues'] = ['Phương án chọn chưa hợp lệ.']; return response
    day_index = decision.dayIndex if decision.dayIndex is not None else request.dayIndex
    if not 0 <= day_index < len(request.trip.days):
        response['issues'] = ['Ngày cần sửa không tồn tại.']; return response
    attempts = [decision]
    if decision.action == 'suggest_replacement':
        target = next((s for s in request.trip.days[day_index].stops if s.placeId == decision.placeId), None)
        if target is None:
            response['issues'] = ['Chưa xác định được điểm cần đổi. Hãy nêu rõ tên địa điểm và ngày.']; return response
        used = {s.placeId for d in request.trip.days for s in d.stops}
        candidates = [p for p in places.values() if p['id'] not in used and p['planningEligible']
                      and (p['planningPrice'] is not None or request.trip.allowUnknownPrices
                           or p['category']=='Cà phê' and request.trip.expenses and request.trip.expenses.coffeePerPerson)
                      and (not decision.categories or p['category'] in decision.categories)
                      and (not decision.experienceTypes or experience_type(p) in decision.experienceTypes)
                      and (not decision.regionId or (p.get('region') or {}).get('id') == decision.regionId)]
        candidates.sort(key=lambda p: (geographic_km(p, places[target.placeId]), p['id']))
        attempts = [decision.model_copy(update={'action':'replace_stop','replacementId':p['id'],'dayIndex':day_index}) for p in candidates[:6]]
    baseline = request.trip.model_dump(mode='json')
    try:
        checked = await ai.planner.validate(request.trip)
        if checked.get('trip'): baseline = checked['trip']
        else: baseline.pop('planning', None)
    except AppError:
        baseline.pop('planning', None)
    options, failures = [], []
    names = {p['id']:p['name'] for p in catalog['places']}
    for intent in attempts:
        try:
            result = await execute(ai, request, intent, places)
            if not result.get('trip'):
                failures.extend(result.get('issues', [])); continue
            proposal = result['trip']
            changes, metrics = delta(baseline, proposal, day_index, names)
            text = '; '.join([*(('Bỏ: ' + ', '.join(changes['removed']),) if changes['removed'] else ()),
                              *(('Thêm: ' + ', '.join(changes['added']),) if changes['added'] else ())]) or 'Điều chỉnh thời lượng/khung giờ theo yêu cầu'
            options.append({'index':len(options)+1,'dayIndex':day_index,'description':text,'changes':changes,'metrics':metrics,'proposal':proposal,
                            'choice':{'index':len(options)+1,'fingerprint':fingerprint(request.trip),'decision':intent.model_dump(mode='json')}})
            if len(options) >= 3: break
        except (AppError, ValueError) as exc:
            failures.append(exc.message if isinstance(exc, AppError) else 'Phương án chưa phù hợp cấu trúc hoặc dữ liệu hoạt động.')
    options.sort(key=lambda o: (o['metrics']['afterKm'], o['metrics']['afterMinutes'] or 0))
    for i,o in enumerate(options,1): o['index'] = o['choice']['index'] = i
    if selected_index and len(options) == 1:
        options[0]['index'] = options[0]['choice']['index'] = selected_index
    response['options'] = options
    if not options:
        response['reply'] = 'Chưa có phương án hợp lệ; lịch hiện tại được giữ.'
        response['issues'] = list(dict.fromkeys(failures))[:3] or ['Không có địa điểm đủ dữ liệu theo loại/khu vực và giới hạn đã chọn.']; return response
    response['reply'] = f'Có {len(options)} phương án đã kiểm tra. Chọn một phương án để xem lịch và tuyến trước khi áp dụng.'
    if selected_index:
        response['reply'] = f'Đã kiểm tra lại phương án {selected_index}. Bạn xem trước rồi mới áp dụng.'
    if len(options) == 1:
        response['proposal'] = options[0]['proposal']; response['description'] = options[0]['description']
    selected_ids = {i for o in options for d in o['proposal']['days'] for s in d['stops'] for i in [s['placeId']]}
    response['sources'] = [{'placeId':p['id'],'name':p['name'],'hours':p.get('hours'),'price':p.get('price'),'checkedAt':p['checkedAt'],'url':p['sources'][0]['url']}
                           for p in catalog['places'] if p['id'] in selected_ids]
    return response
