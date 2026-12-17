"""Road-radius daily subsets + joint day assignment; all routes are revalidated."""
import asyncio
import copy
from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

from app.core.errors import AppError
from app.features.travel_catalog.service import load_catalog
from .catalog import planning_catalog
from .schemas import TripInput, TripRecord, MAX_PLANNING_DAYS
from .grouping import assign_days, cluster_info, spatial_subsets
from .grouping_distance import geographic_km
from .footprints import overlap_report
from .optimization import shortest_day
from .schedule import visit_slot, available_on
from .activities import activity_places, day_activity_issues, internal_blocks
from .policies import discovery_info, region_issues, experience_type
from .quality import trip_quality
from .rhythm import reservations, travel_departure, stop_place, visit_with_breaks, rhythm_issues, complete_day

TZ = ZoneInfo('Asia/Ho_Chi_Minh')


def snapshot(trip):
    """Display cache identity excludes arrival/done progress, but includes route edits."""
    value = {k: trip[k] for k in ('startDate', 'dayCount', 'dailyKm', 'totalKm', 'budget', 'travelers', 'startTime', 'endTime', 'modes')} | {
        'origin': {k: trip['origin'][k] for k in ('lat', 'lng')},
        'destination': {k: (trip.get('destination') or trip['origin'])[k] for k in ('lat', 'lng')},
        'days': [{'limitKm': d.get('limitKm') or trip['dailyKm'], 'stops': [
            {'id': s['id'], 'placeId': s['placeId'], 'mode': s['mode'], 'skipped': s.get('status') == 'skipped'} for s in d['stops']],
            **({'returnMode': d['returnMode']} if d.get('returnMode') is not None else {})} for d in trip['days']],
    }
    if trip.get('expenses'):
        value['expenses'] = trip['expenses']
    if trip.get('interests'):
        value['interests'] = trip['interests']
    if trip.get('clusterRadiusKm') is not None:
        value['clusterRadiusKm'] = trip['clusterRadiusKm']
    if trip.get('activityPreferences'):
        value['activityPreferences'] = [{'placeId': p['placeId'], 'durationMinutes': p.get('durationMinutes'),
                                        'timeWindow': p.get('timeWindow'), 'includeInternalBreaks': p.get('includeInternalBreaks', True)}
                                       for p in trip['activityPreferences']]
    for key, default in (('regionPolicy', 'prefer'), ('experienceMode', 'diverse'), ('pace', 'active'), ('dayRhythm', None)):
        if trip.get(key, default) != default: value[key] = trip[key]
    for d, original in zip(value['days'], trip['days']):
        if original.get('transit'): d['transit'] = original['transit']
        if original.get('startDelay'): d['startDelay'] = original['startDelay']
        for s, original_stop in zip(d['stops'], original['stops']):
            if original_stop.get('delayAfter'): s['delayAfter'] = original_stop['delayAfter']
            for key in ('mealType', 'period'):
                if original_stop.get(key) is not None: s[key] = original_stop[key]
    return value


def assert_catalog_ids(trip):
    ids = {p['id'] for p in load_catalog()['places']}
    unknown = ({s.placeId for d in trip.days for s in d.stops} | {p.placeId for p in trip.activityPreferences}) - ids
    if unknown:
        raise ValueError('ID địa điểm không có trong danh mục: ' + ', '.join(sorted(unknown)))
    canonical = {p['id']: p for p in load_catalog()['places']}
    if any(s.mealType and canonical[s.placeId]['activity']['kind'] != 'meal' for d in trip.days for s in d.stops):
        raise ValueError('Chỉ địa điểm ăn uống mới được gắn bữa ăn.')


def time_label(seconds):
    minutes = int(seconds // 60)
    return f'{minutes // 60:02d}:{minutes % 60:02d}'


def transit_edge(leg):
    return {'mode':leg['mode'], 'meters':leg['km']*1000, 'seconds':leg['minutes']*60,
            'fare':leg['fare'], 'waitSeconds':0, 'userTransit':True, 'geometry':[]}


def shortlist(candidates, request, origin):
    # Keep the combinatorial step bounded as the catalog grows. Meals are
    # shortlisted separately by complete_day, around the actual daily visits.
    mandatory = set(request.requiredPlaceIds)
    meals = {k for k, p in candidates.items() if p.get('activityKind') == 'meal'}
    main = [k for k in candidates if k not in meals and k not in mandatory]
    limit = 16 if request.dayRhythm else 20
    if len(main) + len(mandatory) <= limit:
        return candidates
    anchors = [candidates[k] for k in mandatory if k in candidates] or [origin]
    chosen = set(mandatory)
    types, areas = set(), {}
    covered = set()

    def interests(p):
        return {x for x in request.interests if x == p['category'] or x == 'Chụp ảnh' and p.get('photoSpot')}

    def key(k):
        p = candidates[k]
        region = (p.get('region') or {}).get('id') or p.get('area')
        matches = interests(p)
        distance = min(geographic_km(a,p) for a in anchors)
        return (not bool(matches - covered), distance > request.clusterRadiusKm if mandatory and request.dayCount == 1 else False,
                areas.get(region,0) >= 3, not bool(matches), experience_type(p) in types, distance, k)

    while main and len(chosen) < limit:
        k = min(main, key=key)
        main.remove(k)
        chosen.add(k)
        p = candidates[k]
        types.add(experience_type(p))
        covered.update(interests(p))
        area = (p.get('region') or {}).get('id') or p.get('area')
        areas[area] = areas.get(area,0)+1
    return {k:p for k,p in candidates.items() if k in chosen or k in meals}


def fixed_costs(trip):
    expenses = trip.get('expenses') or {}
    return max(0, trip['dayCount'] - 1) * expenses.get('roomPerNight', 0) + expenses.get('reserve', 0)


class Planner:
    def __init__(self, routing):
        self.routing = routing

    async def prepare(self, request, ids, places):
        points = [request['origin'], *[places[i] for i in ids], request.get('destination') or request['origin']]
        index = {place_id: i + 1 for i, place_id in enumerate(ids)}
        matrices = {mode: await self.routing.matrix(points, mode) for mode in request['modes']}
        return points, index, matrices

    @staticmethod
    def edge(matrices, a, b, fixed_mode=None, max_meters=None):
        choices = [table[a][b] for mode, table in matrices.items() if (fixed_mode is None or mode == fixed_mode) and table[a][b] is not None and (max_meters is None or table[a][b]['meters'] <= max_meters + 1e-6)]
        if not choices:
            return None
        # Prefer short walks; longer legs choose the smallest time incl. a labelled taxi wait.
        short_walk = next((e for e in choices if e['mode'] == 'walking' and e['meters'] <= 800), None)
        edge = dict(short_walk or min(choices, key=lambda e: e['seconds'] + (300 if e['mode'] == 'driving' else 0)))
        edge['waitSeconds'] = 300 if edge['mode'] == 'driving' and edge['meters'] > 0 else 0
        return edge

    def evaluate(self, trip, places, index, matrices, overrides=None, cluster_cache=None):
        result, violations, total_m, total_cost, missing = [], [], 0.0, 0.0, 0
        for day_index, day in enumerate(trip['days']):
            date = datetime.fromisoformat(trip['startDate']).date() + timedelta(days=day_index)
            start = datetime.combine(date, datetime.strptime(trip['startTime'], '%H:%M').time(), TZ)
            clock = start.hour * 3600 + start.minute * 60 + day.get('startDelay', 0)*60
            end = sum(int(v) * m for v, m in zip(trip['endTime'].split(':'), (3600, 60)))
            meters, seconds, cost, unknown = 0.0, 0.0, 0.0, 0
            known_cost, estimated_cost = 0.0, 0.0
            stops, legs = [], []
            prev = 0
            active = [s for s in day['stops'] if s.get('status') != 'skipped']
            transfers = {(leg['start'], leg['end']):leg for leg in day.get('transit', [])}
            itinerary = ['@origin', *[s['placeId'] for s in active], '@end']
            if transfers and (not active or len(transfers) != len(day['transit']) or not transfers.keys() <= set(zip(itinerary, itinerary[1:]))):
                violations.append(f'Ngày {day_index + 1}: thứ tự điểm đã thay đổi. Hãy cập nhật hoặc xóa chặng buýt/metro cũ.')
            reserved = reservations(trip, active)
            violations.extend(f'Ngày {day_index + 1}: {issue}' for issue in day_activity_issues(active, places))
            violations.extend(f'Ngày {day_index + 1}: {issue}' for issue in rhythm_issues(active, places, trip))
            radius = trip.get('clusterRadiusKm')
            members = [s['placeId'] for s in active]
            cluster = (cluster_cache or {}).get(frozenset(members)) if cluster_cache is not None else cluster_info(members, places, index, matrices, radius)
            if active and radius is not None and cluster is None:
                violations.append(f'Ngày {day_index + 1}: các điểm không thuộc cùng nhóm bán kính {radius} km theo đường đi; cần chuyển điểm xa sang ngày khác.')
            for position, stop in enumerate(active):
                place = stop_place(places[stop['placeId']], stop, trip, active)
                if place is None:
                    violations.append(f'Ngày {day_index + 1}: điểm ăn không phù hợp khung bữa yêu cầu.')
                    break
                if not available_on(place, date):
                    violations.append(f'Ngày {day_index + 1}: {place["name"]} ngoài khoảng ngày tham quan đã có dữ liệu; chưa xác nhận lịch sau đợt triển lãm.')
                    break
                destination = index[place['id']]
                edge = (overrides or {}).get((day_index, position)) if overrides is not None else self.edge(matrices, prev, destination, stop.get('mode'))
                leg = transfers.get((itinerary[position], itinerary[position+1]))
                if leg:
                    edge = transit_edge(leg)
                if edge is None:
                    violations.append(f'Ngày {day_index + 1}: không có đường tới {place["name"]}.')
                    break
                edge = dict(edge)
                if radius is not None and position > 0 and edge['meters'] > radius * 2000 + 1e-6:
                    violations.append(f'Ngày {day_index + 1}: chặng giữa các điểm quá xa nhóm bán kính {radius} km.')
                    break
                wait_seconds = edge.get('waitSeconds', 300 if edge['mode'] == 'driving' and edge['meters'] > 0 else 0)
                clock = travel_departure(clock, edge['seconds'] + wait_seconds, reserved) + edge['seconds'] + wait_seconds
                meters += edge['meters']; seconds += edge['seconds'] + wait_seconds
                arrival = visit_with_breaks(clock, place, date.weekday(), visit_slot)
                if arrival is None:
                    violations.append(f'Ngày {day_index + 1}: không đủ khung giờ tham quan {place["name"]}.')
                    break
                opening_wait = arrival - clock
                clock = arrival + place['minutes'] * 60
                nested = ([b | {'contained': True, 'status': 'user_schedule', 'priceIncluded': False}
                           for b in reserved if arrival <= b['startSeconds'] and b['endSeconds'] <= clock]
                          if trip.get('dayRhythm') else internal_blocks(arrival, place))
                blocks = [{**b, 'start': time_label(b['startSeconds']), 'end': time_label(b['endSeconds'])} for b in nested]
                legs.append(edge | {'waitSeconds': wait_seconds})
                stops.append({'id': stop['id'], 'placeId': place['id'], 'mode': edge['mode'],
                              'distance': edge['meters'] / 1000, 'travelMinutes': (edge['seconds'] + wait_seconds) / 60,
                              'arrival': time_label(arrival), 'departure': time_label(clock), 'waitMinutes': opening_wait / 60,
                              'durationMinutes': place['minutes'], 'durationClass': place.get('durationClass', 'short'),
                              'activityKind': place.get('activityKind', 'visit'), 'internalBlocks': blocks})
                stops[-1].update({'costPerPerson': place['planningPrice'], 'priceBasis': 'simulated' if place.get('planningPriceIsSimulated') else 'user_estimate' if place.get('priceEstimated') else 'source_snapshot' if place['planningPrice'] is not None else 'unknown',
                                  'isDemo': bool(place.get('isDemo') or place.get('simulatedFields')), 'isSimulatedLocation': bool(place.get('isSimulatedLocation'))})
                stops[-1].update({k: stop[k] for k in ('mealType', 'period') if stop.get(k) is not None})
                if place['planningPrice'] is None:
                    unknown += 1
                else:
                    cost += place['planningPrice'] * trip['travelers']
                    if place.get('priceEstimated') or place.get('planningPriceIsSimulated'): estimated_cost += place['planningPrice'] * trip['travelers']
                    else: known_cost += place['planningPrice'] * trip['travelers']
                clock += stop.get('delayAfter', 0)*60
                prev = destination
            return_edge = None
            if active and len(stops) == len(active):
                return_edge = (overrides or {}).get((day_index, len(active))) if overrides is not None else self.edge(matrices, prev, len(index) + 1, day.get('returnMode'))
                if leg := transfers.get((itinerary[-2], '@end')):
                    return_edge = transit_edge(leg)
                if return_edge is None:
                    violations.append(f'Ngày {day_index + 1}: không có đường tới điểm kết thúc.')
                else:
                    return_edge = dict(return_edge)
                    return_edge['waitSeconds'] = return_edge.get('waitSeconds', 300 if return_edge['mode'] == 'driving' and return_edge['meters'] > 0 else 0)
                    meters += return_edge['meters']; seconds += return_edge['seconds'] + return_edge['waitSeconds']
                    clock = travel_departure(clock, return_edge['seconds'] + return_edge['waitSeconds'], reserved) + return_edge['seconds'] + return_edge['waitSeconds']
                    legs.append(return_edge)
            return_arrival = clock
            clock = max(clock, max((b['endSeconds'] for b in reserved), default=clock))
            for b in reserved:
                if b['kind'] != 'rest':
                    if b.get('estimatedCostPerPerson') is None: unknown += 1
                    else:
                        cost += b['estimatedCostPerPerson'] * trip['travelers']
                        estimated_cost += b['estimatedCostPerPerson'] * trip['travelers']
            if meters > (day.get('limitKm') or trip['dailyKm']) * 1000 + 1e-6:
                violations.append(f'Ngày {day_index + 1}: vượt giới hạn km trong ngày.')
            if clock > end + 1e-6:
                violations.append(f'Ngày {day_index + 1}: về sau giờ kết thúc.')
            if unknown and not trip.get('allowUnknownPrices'):
                violations.append(f'Ngày {day_index + 1}: có điểm chưa biết giá; chưa được cho phép trong yêu cầu.')
            expenses = trip.get('expenses') or {}
            taxi = round(sum(e['meters'] for e in legs if e['mode'] == 'driving') * expenses.get('taxiPerKm', 0) / 1000)
            fare = sum(e.get('fare', 0) for e in legs) * trip['travelers']
            cost += taxi + fare
            estimated_cost += taxi + fare
            total_m += meters; total_cost += cost; missing += unknown
            outside = [b for b in reserved if not any(s['arrival'] <= time_label(b['startSeconds']) and time_label(b['endSeconds']) <= s['departure'] for s in stops)]
            outside_minutes = sum(b['durationMinutes'] for b in outside)
            elapsed = (clock - start.hour * 3600 - start.minute * 60) / 60
            result.append({'stops': stops, 'legs': legs, 'cluster': cluster, 'km': meters / 1000, 'travel': seconds / 60,
                           'discovery': discovery_info(active, places),
                           'scheduleBlocks': [{**b, 'start': time_label(b['startSeconds']), 'end': time_label(b['endSeconds']), 'contained': b not in outside} for b in reserved],
                           'outsideBreakMinutes': outside_minutes, 'returnArrival': time_label(return_arrival),
                           'activityMinutes': sum(s['durationMinutes'] for s in stops),
                           'internalBreakMinutes': sum(b['durationMinutes'] for s in stops for b in s['internalBlocks']),
                           'waitingMinutes': max(0, elapsed - seconds / 60 - sum(s['durationMinutes'] for s in stops) - outside_minutes),
                           'totalMinutes': elapsed,
                           'cost': cost, 'unknownCosts': unknown, 'end': time_label(clock), 'timeExceeded': clock > end,
                           'transitCost': fare, 'taxiCost': taxi, 'knownCost': known_cost, 'estimatedCost': estimated_cost,
                           'returnKm': (return_edge or {}).get('meters', 0) / 1000,
                           'returnMinutes': ((return_edge or {}).get('seconds', 0) + (return_edge or {}).get('waitSeconds', 0)) / 60})
        if total_m > trip['totalKm'] * 1000 + 1e-6:
            violations.append('Tổng chuyến vượt giới hạn km.')
        violations.extend(region_issues(result, trip))
        if sum(len(d['stops']) for d in result) > 20:
            violations.append('Chuyến có quá 20 điểm định tuyến; hãy giảm số điểm hoặc bữa ăn ngoài.')
        fixed = fixed_costs(trip)
        total_cost += fixed
        if total_cost > trip['budget'] + 1e-6:
            violations.append('Tổng chi phí đã tính vượt ngân sách.')
        selected = {s['placeId'] for d in trip['days'] for s in d['stops'] if s.get('status') != 'skipped'}
        for place_id in trip.get('requiredPlaceIds', []):
            if place_id not in selected:
                violations.append(f'Chưa xếp được điểm bắt buộc: {place_id}.')
        return {'days': result, 'clusterOverlap': overlap_report(result, trip.get('regionPolicy', 'prefer') != 'none'), 'km': total_m / 1000, 'cost': total_cost, 'fixedCost': fixed, 'unknownCosts': missing,
                'violations': violations, 'stops': sum(len(d['stops']) for d in result)}

    async def finalize(self, trip, places, points, index, matrices, source, profile):
        # Matrix values are provisional: re-evaluate using the actual final route for every leg.
        estimated = self.evaluate(trip, places, index, matrices)
        if estimated['violations']:
            return {'status': 'no_plan_found', 'trip': None, 'issues': estimated['violations']}
        overrides = {}
        for day_index, day in enumerate(estimated['days']):
            destinations = [index[s['placeId']] for s in day['stops']] + ([len(index) + 1] if day['stops'] else [])
            previous = 0
            for position, (destination, edge) in enumerate(zip(destinations, day['legs'])):
                if not edge.get('userTransit'):
                    overrides[day_index, position] = await self.routing.route(points[previous], points[destination], edge['mode'])
                previous = destination
        final = self.evaluate(trip, places, index, matrices, overrides)
        if final['violations']:
            return {'status': 'no_plan_found', 'trip': None, 'issues': ['Tuyến cuối khác số liệu ma trận; chưa tìm được lịch đạt giới hạn.', *final['violations']]}
        warnings = [profile['notice'], 'Thời gian tuyến chưa tính giao thông trực tiếp; mỗi chặng taxi cộng 5 phút chờ giả định.',
                    'Ngân sách gồm giá điểm/bữa từ nguồn và dự toán bữa do bạn nhập; chưa gồm taxi, lưu trú và phát sinh.' if trip.get('dayRhythm') else
                    'Ngân sách kiểm tra giá tham quan đã biết cho cả nhóm; chưa gồm taxi, lưu trú, ăn uống/phát sinh.']
        if trip.get('expenses'):
            warnings[-1] = 'Taxi tính theo km đường ô tô, lưu trú theo số đêm và dự phòng theo mức cả nhóm đã nhập. Mức 0 là chưa dự trù.'
        if any(s['internalBlocks'] for day in final['days'] for s in day['stops']):
            warnings.append('Ăn/nghỉ nội bộ là khoảng gợi ý nằm trong thời lượng hoạt động, không cộng thêm thời gian hay km. Chưa xác minh cơ sở phục vụ và giá ăn; không có nghĩa là vé bao gồm bữa ăn.')
        if final['unknownCosts']:
            warnings.append('Có điểm chưa có giá. Chưa thể xác nhận tổng ngân sách.')
        if any(s.get('isDemo') for day in final['days'] for s in day['stops']):
            warnings.append('Lịch có dữ liệu dùng thử: menu, giá, giờ hoặc vị trí có thể là giả lập. Xem phạm vi nguồn tại từng điểm; tuyến tính tới ghim tham khảo, chưa xác nhận cổng vào hoặc dịch vụ thực tế.')
        if any(day.get('transit') for day in trip['days']):
            warnings.append('Buýt/metro dùng tổng thời gian, km và giá vé bạn nhập. Không có định vị tàu xe hoặc xác nhận giờ chạy. Vùng khám phá vẫn kiểm tra theo ma trận đường bộ.')
        if 'double-decker-bus' in index and any(s['placeId'] == 'double-decker-bus' for d in final['days'] for s in d['stops']):
            warnings.append('Xe buýt 2 tầng ban ngày tại Bưu điện Thành phố. Dự trù 15 phút làm thủ tục và 60 phút tham quan. Xác nhận chuyến với nhà xe. Km chỉ gồm đường tới và rời bến.')
        overlapping = [f"{p['dayA']}–{p['dayB']} ({p['ratio']:.0%})" for p in final['clusterOverlap']['pairs'] if p['ratio'] > .25 + 1e-9]
        if overlapping and final['clusterOverlap']['policy'] != 'none':
            warnings.append('Vùng khám phá còn giao nhau trên mức ưu tiên 25%: ngày ' + ', '.join(overlapping) + '. Đây là ưu tiên mềm; giữ giờ ăn, nhịp tham quan và các điểm bắt buộc. Có thể cần thêm địa điểm ở vùng khác.')
        regions = [(d['discovery']['region'] or {}).get('id') for d in final['days']]
        if trip.get('regionPolicy', 'prefer') == 'prefer' and len({r for r in regions if r}) < len(regions):
            warnings.append('Chưa có đủ khu vực khác nhau trong điều kiện hiện tại; một số ngày cùng khu vực. Có thể chọn chế độ bắt buộc khác khu vực.')
        if trip.get('dayRhythm'):
            warnings.append('Bữa tự sắp xếp/tại chỗ chưa xác nhận dịch vụ hoặc đặt bàn. Chi phí nhập tay là dự toán của bạn.')
            for i, day in enumerate(final['days'],1):
                missing = [b['label'].split(' · ')[0] for b in day['scheduleBlocks'] if b.get('needsArrangement')]
                if missing:
                    warnings.append(f'Ngày {i}: chưa xếp được quán phù hợp dữ liệu/giờ/bán kính/ngân sách cho {", ".join(missing)}. Đã giữ giờ ăn; bạn cần tự sắp xếp bữa này.')
        empty_days = [str(i + 1) for i, d in enumerate(final['days']) if not d['stops']]
        if empty_days:
            warnings.append('Chưa xếp được hoạt động cho ngày ' + ', '.join(empty_days) + '.')
        selected = [places[s['placeId']] for d in trip['days'] for s in d['stops'] if s.get('status') != 'skipped']
        missing_interests = [interest for interest in trip['interests'] if not any(p['category'] == interest or interest == 'Chụp ảnh' and p.get('photoSpot') for p in selected)]
        if missing_interests:
            warnings.append('Chưa xếp được nhóm sở thích ' + ', '.join(missing_interests) + ' trong tập dữ liệu và giới hạn hiện có.')
        final['quality'] = trip_quality(trip, final, index, matrices, missing_interests)
        planning = {'status': 'tentative', 'computedAt': datetime.now(TZ).isoformat(), 'catalogVersion': source['version'],
                    'planningVersion': profile['version'], 'activityVersion': source.get('activityVersion'),
                    'source': 'OSRM / OpenStreetMap', 'algorithm': 'road-radius-held-karp-compact-clusters-v5',
                    'snapshot': snapshot(trip), 'summary': final, 'warnings': warnings}
        trip['planning'] = planning
        return {'status': 'tentative', 'trip': trip, 'issues': [], 'warnings': warnings}

    async def generate(self, request: TripInput, candidate_ids=None, existing_day=None, compare=False):
        source, profile, all_places = planning_catalog()
        all_places = activity_places(all_places, request.model_dump(mode='json')['activityPreferences'])
        estimated_meals = request.dayRhythm and any(m.estimatedCostPerPerson is not None and m.venue in ('nearby','auto') for m in request.dayRhythm.meals)
        routed_meals = request.dayRhythm and any(m.venue in ('nearby', 'auto') for m in request.dayRhythm.meals)
        candidates = {k: p for k, p in all_places.items() if p['planningEligible'] and (candidate_ids is None or k in candidate_ids)
                      and (not p.get('scheduleProfile') or p['category'] in request.interests or k in request.requiredPlaceIds or candidate_ids is not None)
                      and any(available_on(p, request.startDate + timedelta(days=i)) for i in range(request.dayCount))
                      and (routed_meals or p.get('activityKind') != 'meal' or k in request.requiredPlaceIds or candidate_ids is not None or 'Ẩm thực' in request.interests and not request.dayRhythm and not p.get('isDemo'))
                      and (p['planningPrice'] is not None or request.allowUnknownPrices
                           or p['category'] == 'Cà phê' and request.expenses and request.expenses.coffeePerPerson or estimated_meals and p.get('activityKind') == 'meal')}
        # Necessary start->point->end lower bound, not a substitute road metric.
        # OSRM snaps each endpoint within 200m: allow up to 800m across the two
        # legs so this filter cannot reject a route merely because of snapping.
        daily_limit = max(request.dailyKm, (existing_day or {}).get('limitKm') or 0)
        cap = min(daily_limit, request.totalKm) + .8
        destination = request.destination.model_dump() if request.destination else request.origin.model_dump()
        origin = request.origin.model_dump()
        candidates = {k: p for k, p in candidates.items()
                      if geographic_km(origin, p) + geographic_km(p, destination) <= cap + 1e-6}
        unavailable = [p for p in request.requiredPlaceIds if p not in candidates]
        if unavailable:
            return {'status': 'no_plan_found', 'trip': None, 'issues': ['Điểm bắt buộc thiếu dữ liệu giờ/giá/tọa độ, ngoài khoảng ngày tham quan, ngoài tập lập lịch hoặc không thể đi/về trong giới hạn km: ' + ', '.join(unavailable)]}
        if not candidates:
            return {'status': 'no_plan_found', 'trip': None, 'issues': ['Chưa có địa điểm đủ dữ liệu theo yêu cầu.']}
        raw = request.model_dump(mode='json')
        trip = raw | {'id': f'trip-{uuid4()}', 'status': 'planned', 'days': [{'id': f'day-{i+1}', 'stops': []} for i in range(request.dayCount)]}
        if existing_day: trip['days'][0] = copy.deepcopy(existing_day)
        if not existing_day and candidate_ids is None and source.get('planningFillVersion'):
            candidates = shortlist(candidates, request, origin)
        if compare: trip['_compare'] = True
        ids = list(candidates)
        points, index, matrices = await self.prepare(raw, ids, candidates)
        days = await asyncio.to_thread(self.optimize_days, trip, candidates, index, matrices, set(request.requiredPlaceIds),
                                       {s['placeId']: s for s in existing_day['stops']} if existing_day else None, bool(existing_day))
        if days is None:
            return self.grouping_failure(request.clusterRadiusKm, [candidates[i]['name'] for i in request.requiredPlaceIds])
        if compare:
            trip.pop('_compare')
            options, issues = [], []
            for label, choice in days:
                result = await self.finalize(trip | {'days': choice}, candidates, points, index, matrices, source, profile)
                if result.get('trip'):
                    options.append({'label': label, 'trip': result['trip']})
                else:
                    issues.extend(result.get('issues', []))
            return {'options': options, 'issues': issues}
        trip['days'] = days
        return await self.finalize(trip, candidates, points, index, matrices, source, profile)

    @staticmethod
    def grouping_failure(radius, required=()):
        return {'status': 'no_plan_found', 'trip': None, 'issues': [
            f'Chưa tìm được cách chia nhóm bán kính {radius} km theo đường đi trong số ngày, giờ, km và ngân sách đã chọn. '
            'Không tự bỏ điểm bắt buộc hoặc nới bán kính. Hãy tăng số ngày, chọn bán kính 4 km hoặc điều chỉnh giới hạn.'
            + (' Điểm cần giữ: ' + ', '.join(required) + '.' if required else '')
            + ' Hoạt động nửa/cả ngày không tự rút ngắn; kiểm tra khung giờ hoạt động, giờ mở cửa, thời lượng và chặng về.'
            + ' Chế độ khác khu vực bắt buộc cần đủ khu cho mọi ngày. Bữa tìm quán cần đủ giờ/giá/tọa độ; có thể chọn bữa tự sắp xếp khi thiếu dữ liệu.'
        ]}

    def optimize_days(self, trip, places, index, matrices, required_ids, existing=None, fill_missing_meals=False):
        ids = list(places)
        bits = {place_id: 1 << i for i, place_id in enumerate(ids)}
        required_mask = sum(bits[i] for i in required_ids)
        interest_masks = tuple(
            sum(bits[i] for i in ids if places[i]['category'] == interest or interest == 'Chụp ảnh' and places[i].get('photoSpot'))
            for interest in dict.fromkeys(trip['interests'])
        )
        interest_mask = 0
        for category_mask in interest_masks:
            interest_mask |= category_mask
        rhythm = trip.get('dayRhythm')
        existing_meal_ids = {s['placeId'] for d in trip['days'] for s in d['stops'] if s.get('mealType')} if existing and rhythm else set()
        main_ids = ([i for i in ids if i not in existing_meal_ids] if existing and rhythm else ids) if existing or not rhythm else [i for i in ids if places[i].get('activityKind') != 'meal' or i in required_ids]
        max_main = 4 if existing else {'relaxed': 2, 'balanced': 3, 'active': 4}.get(trip.get('pace'), 4)
        subsets = spatial_subsets(main_ids, places, index, matrices, trip.get('clusterRadiusKm'), max_main)
        original = existing or {}
        stop_records = {i: copy.deepcopy(original.get(i) or {'id': str(uuid4()), 'placeId': i, 'status': 'pending',
                                                           'locked': i in trip.get('requiredPlaceIds', [])}) for i in ids}
        fixed = {d: {position: s for position, s in enumerate(day['stops']) if existing and s.get('locked')}
                 for d, day in enumerate(trip['days'])}
        all_fixed = {s['placeId'] for stops in fixed.values() for s in stops.values()}
        options = []
        for day_index, day in enumerate(trip['days']):
            fixed_here = {s['placeId'] for s in fixed[day_index].values()}
            elsewhere = (all_fixed - fixed_here) - existing_meal_ids
            fixed_here -= existing_meal_ids
            day_options = [] if fixed_here or rhythm else [{'mask': 0, 'km': 0, 'cost': 0, 'stops': []}]
            single = trip | {'expenses': dict(trip['expenses'], reserve=0) if trip.get('expenses') else None, 'dayCount': 1, 'requiredPlaceIds': [], 'regionPolicy': 'none', 'days': [],
                             'startDate': (datetime.fromisoformat(trip['startDate']).date() + timedelta(days=day_index)).isoformat()}
            for subset, _ in subsets:
                members = set(subset)
                if not existing and len(trip['days']) == 1 and any(i not in members and places[i].get('activityKind') != 'meal' for i in required_ids):
                    continue
                if len(subset) > 1 and any(places[i].get('durationClass') == 'full_day' for i in subset) and sum(places[i].get('activityKind') in ('experience', 'visit') for i in subset) > 1:
                    continue
                if existing and (not fixed_here <= members or members & elsewhere):
                    continue
                base = [stop_records[i] for i in subset]
                if existing and rhythm:
                    base += [copy.deepcopy(s) for s in day['stops'] if s.get('mealType') and s.get('status') != 'skipped']
                for selected in complete_day(single, base, places, bool(existing), fill_missing_meals):
                    if rhythm and not existing:
                        for s in selected:
                            if s.get('mealType'): s['id'] = f'{s["id"]}-day-{day_index}'
                    selected_ids = [s['placeId'] for s in selected]
                    cluster = cluster_info(selected_ids, places, index, matrices, trip.get('clusterRadiusKm'))
                    if trip.get('clusterRadiusKm') is not None and cluster is None:
                        continue
                    single['days'] = [day | {'stops': selected}]
                    solution = shortest_day(single, 0, selected, places, index, matrices, keep_modes=bool(existing),
                                            fixed_positions={p: stop['placeId'] for p, stop in fixed[day_index].items()})
                    if solution is None: continue
                    single['days'] = [day | {'stops': solution['stops'], 'returnMode': solution['returnMode']}]
                    summary = self.evaluate(single, places, index, matrices, cluster_cache={frozenset(selected_ids):cluster})
                    if not summary['violations']:
                        day_options.append({'mask': sum(bits[i] for i in selected_ids), 'km': summary['km'], 'cost': summary['cost'],
                                            'stops': solution['stops'], 'returnMode': solution['returnMode'],
                                            'repeatMask': sum(bits[s['placeId']] for s in selected if s.get('mealType')),
                                            'routedMeals': sum(bool(s.get('mealType')) for s in selected),
                                            'cluster': summary['days'][0]['cluster'],
                                            'discovery': summary['days'][0]['discovery']})
            options.append(day_options)
        return assign_days(options, required_mask, interest_mask, trip['days'], trip['totalKm'], trip['budget'] - fixed_costs(trip),
                           policy=trip, interest_masks=interest_masks)

    async def regroup(self, request: TripRecord, radius):
        if any(day.transit for day in request.days):
            raise AppError('Gỡ các chặng buýt/metro trước khi gom lại điểm.',status_code=422,code='manual_transit')
        if request.dayCount > MAX_PLANNING_DAYS:
            raise AppError(f'Gom nhóm hiện hỗ trợ chuyến 1–{MAX_PLANNING_DAYS} ngày.', status_code=422, code='regroup_day_limit')
        if request.status not in ('planned', 'draft') or any(s.status in ('arrived', 'done') for d in request.days for s in d.stops):
            raise AppError('Chỉ gom lại chuyến chưa bắt đầu. Các điểm đã đến/hoàn thành được giữ nguyên; chưa tự chia lại lịch đang đi.', status_code=409, code='regroup_started_trip')
        source, profile, places = planning_catalog()
        places = activity_places(places, request.model_dump(mode='json')['activityPreferences'])
        raw = request.model_dump(mode='json')
        raw['clusterRadiusKm'] = radius
        raw.pop('planning', None)
        active = {s['placeId']: s for d in raw['days'] for s in d['stops'] if s['status'] != 'skipped'}
        invalid = [i for i in active if i not in places or not places[i]['planningEligible']
                   or stop_place(places[i], active[i], raw) is None
                   or stop_place(places[i], active[i], raw)['planningPrice'] is None and not request.allowUnknownPrices]
        if invalid or not active:
            return {'status': 'no_plan_found', 'trip': None, 'issues': ['Chưa thể gom nhóm: điểm thiếu giờ/giá/tọa độ hoặc lịch trống: ' + ', '.join(invalid)]}
        if len(active) > (16 if raw.get('dayRhythm') else 12):
            raise AppError('Gom nhóm hỗ trợ tối đa 16 địa điểm riêng khi có bữa ăn, hoặc 12 khi chỉ tham quan.', status_code=422, code='regroup_stop_limit')
        candidates = {i: places[i] for i in active}
        skipped = [[s for s in day['stops'] if s['status'] == 'skipped'] for day in raw['days']]
        for day in raw['days']:
            day['stops'] = [s for s in day['stops'] if s['status'] != 'skipped']
        points, index, matrices = await self.prepare(raw, list(candidates), candidates)
        days = await asyncio.to_thread(self.optimize_days, raw, candidates, index, matrices, set(active), existing=active)
        if days is None:
            return self.grouping_failure(radius, [places[i]['name'] for i in active])
        raw['days'] = [day | {'stops': day['stops'] + skipped[i]} for i, day in enumerate(days)]
        return await self.finalize(raw, places, points, index, matrices, source, profile)

    async def optimize(self, request: TripRecord, day_index=None, keep_modes=True):
        if any(day.transit for day in request.days):
            raise AppError('Gỡ các chặng buýt/metro trước khi tối ưu lại thứ tự.',status_code=422,code='manual_transit')
        if request.status not in ('planned', 'draft') or any(stop.status in ('arrived', 'done') for day in request.days for stop in day.stops):
            raise AppError('Chỉ tối ưu chuyến chưa bắt đầu; các điểm đã đi được giữ nguyên.', status_code=409, code='optimization_started_trip')
        if day_index is not None and day_index >= len(request.days):
            raise AppError('Ngày cần tối ưu không tồn tại.', status_code=422, code='optimization_invalid_day')
        source, profile, places = planning_catalog()
        places = activity_places(places, request.model_dump(mode='json')['activityPreferences'])
        raw = request.model_dump(mode='json')
        raw.pop('planning', None)
        ids = list(dict.fromkeys(stop.placeId for day in request.days for stop in day.stops if stop.status != 'skipped'))
        invalid = [i for i in ids if i not in places or not places[i]['planningEligible']]
        if invalid or not ids:
            return {'status': 'no_plan_found', 'trip': None, 'issues': ['Chưa tối ưu được: thiếu điểm hoặc dữ liệu giờ/tọa độ: ' + ', '.join(invalid)]}
        if len(ids) > 20:
            raise AppError('Tối ưu hỗ trợ tối đa 20 điểm trong cả chuyến.', status_code=422, code='optimization_trip_limit')
        targets = list(range(len(raw['days']))) if day_index is None else [day_index]
        if any(len([s for s in raw['days'][d]['stops'] if s['status'] != 'skipped']) > 8 for d in targets):
            raise AppError('Tối ưu chính xác hỗ trợ tối đa 8 điểm trong một ngày.', status_code=422, code='optimization_stop_limit')
        points, index, matrices = await self.prepare(raw, ids, places)
        candidate = copy.deepcopy(raw)
        expansions = 0
        for d in targets:
            active = [s for s in raw['days'][d]['stops'] if s['status'] != 'skipped']
            if active and raw.get('clusterRadiusKm') is not None and cluster_info([s['placeId'] for s in active], places, index, matrices, raw['clusterRadiusKm']) is None:
                return {'status': 'no_plan_found', 'trip': None, 'issues': [f'Ngày {d+1} có điểm ngoài bán kính nhóm. Hãy dùng “Gom điểm theo ngày” trước.']}
            solution = await asyncio.to_thread(shortest_day, raw, d, active, places, index, matrices, keep_modes)
            if solution is None:
                return {'status': 'no_plan_found', 'trip': None, 'issues': [f'Chưa tìm được thứ tự cho ngày {d+1} thỏa giờ, điểm khóa và giới hạn km. Không bỏ điểm hoặc thay đổi ngày.']}
            candidate['days'][d]['stops'] = solution['stops'] + [s for s in raw['days'][d]['stops'] if s['status'] == 'skipped']
            candidate['days'][d]['returnMode'] = solution['returnMode']
            expansions += solution['expansions']
        # Fresh measurements for BOTH versions, not a client-supplied cached total.
        baseline = await self.finalize(copy.deepcopy(raw), places, points, index, matrices, source, profile)
        proposed = await self.finalize(candidate, places, points, index, matrices, source, profile)
        previous_trip = baseline.get('trip')
        chosen = proposed
        reason = 'optimized'
        if previous_trip and (not proposed.get('trip') or proposed['trip']['planning']['summary']['km'] > previous_trip['planning']['summary']['km'] + 1e-9):
            chosen, reason = baseline, 'kept_original_after_route_check'
        if not chosen.get('trip'):
            return chosen
        trip = chosen['trip']
        before_km = previous_trip['planning']['summary']['km'] if previous_trip else None
        after_km = trip['planning']['summary']['km']
        trip['planning']['optimization'] = {
            'algorithm': 'held-karp-pareto-time-windows', 'objective': 'distance',
            'scope': 'fixed-membership-per-day', 'matrixOptimal': reason == 'optimized',
            'keepModes': keep_modes, 'dayIndex': day_index, 'reason': reason, 'expansions': expansions,
            'beforeKm': before_km, 'afterKm': after_km,
            'beforeScore': (previous_trip['planning']['summary']['quality'] or {}).get('total') if previous_trip else None,
            'savedKm': max(0, before_km - after_km) if before_km is not None else None,
            'beforePlaceIds': [[s['placeId'] for s in day['stops'] if s['status'] != 'skipped'] for day in raw['days']],
            'notice': 'Ngắn nhất trên ma trận tuyến được cung cấp cho các điểm và ngày đã chọn. Tuyến OSRM ưu tiên nhanh; chưa bảo đảm đường ngắn nhất trên toàn mạng đường.',
        }
        return chosen

    async def validate(self, request: TripRecord):
        source, profile, places = planning_catalog()
        places = activity_places(places, request.model_dump(mode='json')['activityPreferences'])
        raw = request.model_dump(mode='json')
        ids = list(dict.fromkeys(s.placeId for d in request.days for s in d.stops if s.status != 'skipped'))
        invalid = [i for i in ids if i not in places or not places[i]['planningEligible']]
        if invalid or not ids:
            return {'status': 'no_plan_found', 'trip': None, 'issues': ['Chưa thể kiểm tra lịch: thiếu điểm hoặc thiếu dữ liệu giờ/tọa độ: ' + ', '.join(invalid)]}
        if len(ids) > 20:
            raise AppError('Mỗi lần kiểm tra hỗ trợ tối đa 20 địa điểm.', status_code=422, code='too_many_stops')
        points, index, matrices = await self.prepare(raw, ids, places)
        return await self.finalize(raw, places, points, index, matrices, source, profile)
