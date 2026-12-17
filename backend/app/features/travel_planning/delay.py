"""Replan the remaining visits without collecting location history."""
import asyncio
from copy import deepcopy

from .activities import activity_places
from .catalog import planning_catalog
from .optimization import shortest_day
from .schemas import TripRecord


def rejected(message):
    return {'trip': None, 'status': 'no_plan_found', 'issues': [message]}


async def replan_delay(planner, request):
    raw = request.trip.model_dump(mode='json', exclude={'planning'})
    i = request.dayIndex
    if i >= len(raw['days']) or raw['status'] == 'completed':
        return rejected('Hãy chọn một ngày chưa kết thúc.')
    day = raw['days'][i]
    active = [s for s in day['stops'] if s['status'] != 'skipped']
    cursor = next((j for j, s in enumerate(active) if s['status'] == 'pending'), len(active))
    if any(s['status'] != 'pending' for s in active[cursor:]):
        return rejected('Hãy cập nhật các điểm đã đi theo thứ tự trước khi báo trễ.')
    if cursor == len(active) or len(active) > 8:
        return rejected('Cần còn điểm chưa đi và tối đa 8 điểm trong ngày.')
    owner, key = (active[cursor-1], 'delayAfter') if cursor else (day, 'startDelay')
    owner[key] = owner.get(key, 0) + request.minutes
    if owner[key] > 720:
        return rejected('Tổng thời gian trễ tại một điểm vượt 12 giờ.')
    if day.get('transit'):
        # Never move a manually supplied service to an unrelated pair of stops.
        result = await planner.validate(TripRecord(**raw))
        if result.get('trip'):
            result['trip']['planning']['delay'] = {'minutes':request.minutes,'dayIndex':i,'skipped':None}
        return result
    source, profile, places = planning_catalog()
    places = activity_places(places, raw['activityPreferences'])
    ids = list(dict.fromkeys(s['placeId'] for d in raw['days'] for s in d['stops'] if s['status'] != 'skipped'))
    if len(ids) > 20 or any(not places.get(k, {}).get('planningEligible') for k in ids):
        return rejected('Hãy kiểm tra lại địa điểm và giới hạn 20 điểm trong chuyến.')
    points, index, matrices = await planner.prepare(raw, ids, places)
    pinned = {j: s['placeId'] for j, s in enumerate(active) if j < cursor or s['locked'] or s['placeId'] in raw['requiredPlaceIds']}
    removable = [s for j, s in enumerate(active) if j not in pinned and not s.get('mealType') and not s.get('period')]
    skipped = [s for s in day['stops'] if s['status'] == 'skipped']
    for drop in [None, *(reversed(removable) if request.allowSkip else [])]:
        remaining = [s for s in active if s is not drop]
        if len(remaining) <= cursor: continue
        solution = await asyncio.to_thread(shortest_day, raw, i, remaining, places, index, matrices, True, pinned)
        if not solution: continue
        candidate = deepcopy(raw)
        candidate['days'][i].update(stops=solution['stops'] + skipped + ([drop | {'status':'skipped'}] if drop else []),
                                    returnMode=solution['returnMode'])
        result = await planner.finalize(candidate, places, points, index, matrices, source, profile)
        if result.get('trip'):
            result['trip']['planning']['delay'] = {'minutes': request.minutes, 'dayIndex': i,
                'skipped': places[drop['placeId']]['name'] if drop else None}
            return result
    return rejected('Không thể xếp phần còn lại kịp giờ trong giới hạn. Hãy kiểm tra khung bữa ăn, giờ đóng cửa và giờ về hoặc cho phép bỏ một điểm chưa khóa.')
